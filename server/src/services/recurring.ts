import type { Request } from 'express';
import { and, eq, inArray, isNull, lte } from 'drizzle-orm';
import {
  nextOccurrence,
  recurrenceDeadline,
  type RecurrenceInput,
  type RecurrenceSchedule,
  type RecurringRuleDto,
} from '@crm/shared';
import { db } from '../db';
import { recurringRules, users, type RecurringRuleRow, type UserRow } from '../db/schema';
import { forbidden, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { audit } from './audit';
import { getSettings } from './settings';
import { toRecurringRuleDto } from './tasks/read';
import { createTask, toRuleColumns } from './tasks/write';

const scheduleOf = (rule: RecurringRuleRow): RecurrenceSchedule => ({
  frequency: rule.frequency,
  weekDays: rule.weekDays,
  monthDay: rule.monthDay === 0 ? 'last' : rule.monthDay,
  yearMonth: rule.yearMonth,
  yearDay: rule.yearDay,
  time: rule.time,
  workDays: getSettings().tasks.workDays,
});

/** Следующий запуск с учётом условий окончания; null — правило отработало. */
function computeNextRun(
  rule: Pick<RecurringRuleRow, 'endType' | 'endDate' | 'endCount'>,
  schedule: RecurrenceSchedule,
  createdCount: number,
  after: Date,
): Date | null {
  if (rule.endType === 'count' && rule.endCount !== null && createdCount >= rule.endCount) {
    return null;
  }
  const next = nextOccurrence(schedule, after);
  if (!next) return null;
  if (rule.endType === 'date' && rule.endDate && next.getTime() > rule.endDate.getTime()) {
    return null;
  }
  return next;
}

function loadRule(id: string): RecurringRuleRow {
  const rule = db
    .select()
    .from(recurringRules)
    .where(and(eq(recurringRules.id, id), isNull(recurringRules.deletedAt)))
    .get();
  if (!rule) throw notFound('Шаблон регулярной задачи не найден');
  return rule;
}

function assertCanManage(user: UserRow, rule: RecurringRuleRow): void {
  if (user.role !== 'admin' && rule.ownerId !== user.id) {
    throw forbidden('Изменять шаблон может его автор или администратор');
  }
}

export function getRecurringRule(user: UserRow, id: string): RecurringRuleDto {
  const rule = loadRule(id);
  const { template } = rule;
  const involved =
    user.role === 'admin' ||
    rule.ownerId === user.id ||
    template.creatorId === user.id ||
    template.assigneeIds.includes(user.id) ||
    template.observerIds.includes(user.id);
  if (!involved) throw notFound('Шаблон регулярной задачи не найден');
  return toRecurringRuleDto(rule, user);
}

/** Правка шаблона влияет только на будущие экземпляры. */
export function updateRecurringRule(
  user: UserRow,
  id: string,
  input: { recurrence?: RecurrenceInput; paused?: boolean },
  req?: Request,
): RecurringRuleDto {
  const rule = loadRule(id);
  assertCanManage(user, rule);

  const now = new Date();
  const columns = input.recurrence ? toRuleColumns(input.recurrence, now).columns : {};
  const merged = { ...rule, ...columns, paused: input.paused ?? rule.paused };
  const nextRunAt = merged.paused
    ? rule.nextRunAt
    : computeNextRun(merged, scheduleOf(merged), rule.createdCount, now);

  db.update(recurringRules)
    .set({ ...columns, paused: merged.paused, nextRunAt })
    .where(eq(recurringRules.id, id))
    .run();

  audit({
    req,
    actorId: user.id,
    action: 'update',
    entityType: 'recurring_rule',
    entityId: id,
    summary:
      input.paused === undefined || input.paused === rule.paused
        ? `Изменено расписание регулярной задачи «${rule.template.title}»`
        : `Регулярная задача «${rule.template.title}» ${input.paused ? 'приостановлена' : 'возобновлена'}`,
  });
  return toRecurringRuleDto(loadRule(id), user);
}

export function deleteRecurringRule(user: UserRow, id: string, req?: Request): void {
  const rule = loadRule(id);
  assertCanManage(user, rule);
  db.update(recurringRules)
    .set({ deletedAt: new Date(), nextRunAt: null })
    .where(eq(recurringRules.id, id))
    .run();
  audit({
    req,
    actorId: user.id,
    action: 'delete',
    entityType: 'recurring_rule',
    entityId: id,
    summary: `Удалён шаблон регулярной задачи «${rule.template.title}»`,
  });
}

function activeIds(ids: string[]): string[] {
  if (ids.length === 0) return [];
  const rows = db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.status, 'active')))
    .all();
  const active = new Set(rows.map((row) => row.id));
  return ids.filter((id) => active.has(id));
}

/**
 * Создаёт экземпляры по правилам, у которых подошло время. Вызывается cron.
 * Защита от дублей: правило «захватывается» атомарным сдвигом nextRunAt,
 * а уникальный индекс (правило, момент) не даст создать экземпляр дважды.
 */
export function runDueRecurringRules(now = new Date()): number {
  const due = db
    .select()
    .from(recurringRules)
    .where(
      and(
        isNull(recurringRules.deletedAt),
        eq(recurringRules.paused, false),
        lte(recurringRules.nextRunAt, now),
      ),
    )
    .all();

  let created = 0;
  for (const rule of due) {
    const occurrenceAt = rule.nextRunAt;
    if (!occurrenceAt) continue;

    try {
      const expired =
        (rule.endType === 'date' &&
          rule.endDate !== null &&
          occurrenceAt.getTime() > rule.endDate.getTime()) ||
        (rule.endType === 'count' && rule.endCount !== null && rule.createdCount >= rule.endCount);
      const createdCount = expired ? rule.createdCount : rule.createdCount + 1;
      // Пропущенные за время простоя запуски не навёрстываются: следующий — от текущего момента.
      const nextRunAt = expired ? null : computeNextRun(rule, scheduleOf(rule), createdCount, now);

      const claimed = db
        .update(recurringRules)
        .set({ nextRunAt, createdCount })
        .where(and(eq(recurringRules.id, rule.id), eq(recurringRules.nextRunAt, occurrenceAt)))
        .returning({ id: recurringRules.id })
        .all();
      if (claimed.length === 0 || expired) continue;

      const owner = db.select().from(users).where(eq(users.id, rule.ownerId)).get();
      if (!owner) continue;

      const { template } = rule;
      const [creatorId = owner.id] = activeIds([template.creatorId]);
      const assigneeIds = activeIds(template.assigneeIds);
      const deadline = recurrenceDeadline(rule, occurrenceAt);

      createTask(
        owner,
        {
          title: template.title,
          description: template.description,
          creatorId,
          assigneeIds: assigneeIds.length > 0 ? assigneeIds : [creatorId],
          observerIds: activeIds(template.observerIds),
          deadline: deadline?.toISOString() ?? null,
          priority: template.priority,
          parentId: template.parentId,
          checklist: template.checklist,
          estimateMinutes: template.estimateMinutes,
          attachmentIds: [],
        },
        { fromRule: { ruleId: rule.id, occurrenceAt } },
      );
      created += 1;
    } catch (error) {
      logger.error({ err: error, ruleId: rule.id }, 'Не удалось создать регулярную задачу');
    }
  }
  return created;
}
