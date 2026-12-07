import cron, { type ScheduledTask } from 'node-cron';
import { and, eq, gt, inArray, isNull, lte, ne } from 'drizzle-orm';
import { TIMEZONE } from '@crm/shared';
import { db } from '../db';
import { taskMembers, tasks } from '../db/schema';
import { logger } from '../lib/logger';
import { purgeReminderLog, runEventReminders } from '../services/calendar/reminders';
import { purgeAuditLogs } from '../services/auditLog';
import { purgeOrphanFiles } from '../services/files';
import { notifyPaymentDeadlines } from '../services/payments/write';
import { runDueRecurringRules } from '../services/recurring';
import { purgeExpiredSessions } from '../services/sessions';
import { broadcastTask, notifyTask } from '../services/tasks/events';

const HOUR_MS = 3_600_000;
/** Старые просрочки не поднимаем: уведомляем только о свежих. */
const OVERDUE_LOOKBACK_MS = 7 * 24 * HOUR_MS;

function assigneesOf(taskIds: string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (taskIds.length === 0) return result;
  const rows = db
    .select()
    .from(taskMembers)
    .where(and(inArray(taskMembers.taskId, taskIds), eq(taskMembers.role, 'assignee')))
    .all();
  for (const row of rows) {
    result.set(row.taskId, [...(result.get(row.taskId) ?? []), row.userId]);
  }
  return result;
}

/** Уведомления «до срока остался час» и «задача просрочена». */
export function notifyDeadlines(now = new Date()): void {
  const open = and(isNull(tasks.deletedAt), ne(tasks.status, 'done'));

  const soon = db
    .select()
    .from(tasks)
    .where(
      and(
        open,
        isNull(tasks.deadlineSoonNotifiedAt),
        gt(tasks.deadline, now),
        lte(tasks.deadline, new Date(now.getTime() + HOUR_MS)),
      ),
    )
    .all();
  const soonAssignees = assigneesOf(soon.map((task) => task.id));
  for (const task of soon) {
    db.update(tasks).set({ deadlineSoonNotifiedAt: now }).where(eq(tasks.id, task.id)).run();
    notifyTask({
      type: 'task_deadline_soon',
      task,
      userIds: soonAssignees.get(task.id) ?? [],
      title: 'До срока задачи остался час',
      actorId: null,
    });
  }

  const overdue = db
    .select()
    .from(tasks)
    .where(
      and(
        open,
        isNull(tasks.overdueNotifiedAt),
        lte(tasks.deadline, now),
        gt(tasks.deadline, new Date(now.getTime() - OVERDUE_LOOKBACK_MS)),
      ),
    )
    .all();
  const overdueAssignees = assigneesOf(overdue.map((task) => task.id));
  for (const task of overdue) {
    const recipients = [...(overdueAssignees.get(task.id) ?? []), task.creatorId];
    db.update(tasks).set({ overdueNotifiedAt: now }).where(eq(tasks.id, task.id)).run();
    notifyTask({
      type: 'task_overdue',
      task,
      userIds: recipients,
      title: 'Задача просрочена',
      actorId: null,
    });
    // Карточка переезжает в колонку «Просрочены» у всех, кто её видит.
    broadcastTask(task.id, 'updated', recipients, task.departmentId);
  }
}

function safely(name: string, job: () => void): () => void {
  return () => {
    try {
      job();
    } catch (error) {
      logger.error({ err: error, job: name }, 'Ошибка фоновой задачи');
    }
  };
}

export function startJobs(): ScheduledTask[] {
  const options = { timezone: TIMEZONE };
  const jobs = [
    cron.schedule(
      '*/5 * * * *',
      safely('recurring', () => void runDueRecurringRules()),
      options,
    ),
    cron.schedule(
      '* * * * *',
      safely('deadlines', () => notifyDeadlines()),
      options,
    ),
    cron.schedule(
      '* * * * *',
      safely('event-reminders', () => void runEventReminders()),
      options,
    ),
    cron.schedule(
      '*/10 * * * *',
      safely('payment-deadlines', () => void notifyPaymentDeadlines()),
      options,
    ),
    cron.schedule('17 * * * *', safely('sessions', purgeExpiredSessions), options),
    cron.schedule(
      '23 3 * * *',
      safely('reminder-log', () => purgeReminderLog()),
      options,
    ),
    cron.schedule(
      '7 4 * * *',
      safely('audit-retention', () => void purgeAuditLogs()),
      options,
    ),
    cron.schedule(
      '41 3 * * *',
      safely('orphan-files', () => void purgeOrphanFiles()),
      options,
    ),
  ];
  // После перезапуска сервера сразу навёрстываем то, что подошло за время простоя.
  safely('recurring', () => void runDueRecurringRules())();
  return jobs;
}
