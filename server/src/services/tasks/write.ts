import type { Request } from 'express';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  TASK_STATUS_LABELS,
  formatMinutes,
  moscowParts,
  nextOccurrence,
  type ChecklistItemDto,
  type FileDto,
  type RecurrenceInput,
  type TaskBulkInput,
  type TaskBulkResult,
  type TaskStatus,
  type UpdateTaskInput,
} from '@crm/shared';
import type { z } from 'zod';
import type { createTaskSchema } from '@crm/shared';
import { db } from '../../db';
import {
  comments,
  files,
  recurringRules,
  taskChecklistItems,
  taskMembers,
  tasks,
  timeEntries,
  users,
  type AuditChanges,
  type RecurringTemplate,
  type TaskMemberRole,
  type UserRow,
} from '../../db/schema';
import { AppError, badRequest, forbidden, notFound } from '../../lib/errors';
import { cleanRichText, plainTextDoc, type CleanRichText } from '../../lib/richText';
import { audit } from '../audit';
import { getSettings } from '../settings';
import { deleteFile, findFile } from '../files';
import { findProject, projectMemberIds, requireProjectForItem } from '../projects/access';
import { broadcastTask, namesOf, notifyTask } from './events';
import { getParticipantIds, listAttachments, listChecklist, loadTask } from './read';

type CreateTaskData = z.output<typeof createTaskSchema>;

const unique = (ids: string[]) => [...new Set(ids)];

function assertActiveUsers(ids: string[], field: string): void {
  if (ids.length === 0) return;
  const found = db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.status, 'active')))
    .all();
  if (found.length !== unique(ids).length) {
    throw badRequest('Выбран несуществующий или заблокированный пользователь', {
      [field]: 'Проверьте список пользователей',
    });
  }
}

function buildSearchText(title: string, description: CleanRichText | null): string {
  return `${title} ${description?.text ?? ''}`.toLowerCase().slice(0, 20_000);
}

/** Прикрепляет к объекту файлы, загруженные этим пользователем и ещё ничьи. */
export function claimFiles(
  fileIds: string[],
  userId: string,
  owner: { type: string; id: string },
  kind: 'attachment' | 'inline',
): void {
  if (fileIds.length === 0) return;
  db.update(files)
    .set({ ownerType: owner.type, ownerId: owner.id, kind })
    .where(and(inArray(files.id, fileIds), eq(files.uploadedById, userId), isNull(files.ownerType)))
    .run();
}

function replaceMembers(taskId: string, role: TaskMemberRole, ids: string[]): void {
  db.delete(taskMembers)
    .where(and(eq(taskMembers.taskId, taskId), eq(taskMembers.role, role)))
    .run();
  if (ids.length > 0) {
    db.insert(taskMembers)
      .values(ids.map((userId) => ({ taskId, userId, role })))
      .run();
  }
}

function touch(taskId: string): void {
  db.update(tasks).set({ updatedAt: new Date() }).where(eq(tasks.id, taskId)).run();
}

function toRuleColumns(recurrence: RecurrenceInput, now: Date) {
  const today = moscowParts(now);
  const schedule = {
    frequency: recurrence.frequency,
    weekDays: recurrence.weekDays,
    monthDay: recurrence.monthDay,
    yearMonth: recurrence.yearMonth ?? today.month,
    yearDay: recurrence.yearDay ?? today.day,
    time: recurrence.time,
    workDays: getSettings().tasks.workDays,
  };
  return {
    schedule,
    columns: {
      frequency: schedule.frequency,
      weekDays: schedule.weekDays,
      monthDay: schedule.monthDay === 'last' ? 0 : schedule.monthDay,
      yearMonth: schedule.yearMonth,
      yearDay: schedule.yearDay,
      time: schedule.time,
      deadlineOffsetDays: recurrence.deadlineOffsetDays,
      deadlineTime: recurrence.deadlineTime,
      endType: recurrence.endType,
      endDate: recurrence.endDate ? new Date(recurrence.endDate) : null,
      endCount: recurrence.endCount,
    },
  };
}

export { toRuleColumns };

// ───── Создание ─────

export interface CreateTaskOptions {
  req?: Request;
  /** Экземпляр регулярной задачи, созданный cron. */
  fromRule?: { ruleId: string; occurrenceAt: Date };
}

export function createTask(actor: UserRow, input: CreateTaskData, options: CreateTaskOptions = {}) {
  const now = new Date();
  const system = Boolean(options.fromRule);
  const description = cleanRichText(input.description);

  const creatorId = input.creatorId ?? actor.id;
  const assigneeIds = unique(input.assigneeIds.length > 0 ? input.assigneeIds : [actor.id]);
  // Упомянутые в описании становятся наблюдателями — иначе они не смогут открыть задачу.
  const observerIds = unique([...input.observerIds, ...(description?.mentionIds ?? [])]).filter(
    (id) => id !== creatorId && !assigneeIds.includes(id),
  );

  assertActiveUsers([creatorId], 'creatorId');
  assertActiveUsers(assigneeIds, 'assigneeIds');
  assertActiveUsers(observerIds, 'observerIds');

  if (input.parentId && !system) {
    const parent = loadTask(actor, input.parentId);
    if (!parent.access.canWork) throw forbidden('Нет прав создавать подзадачи в этой задаче');
  }

  const creator = db.select().from(users).where(eq(users.id, creatorId)).get();
  if (!creator) throw notFound('Постановщик не найден');

  if (input.projectId && !system) requireProjectForItem(actor, input.projectId);

  const taskId = db.transaction((tx) => {
    let ruleId = options.fromRule?.ruleId ?? null;

    if (input.recurrence && !system) {
      const { schedule, columns } = toRuleColumns(input.recurrence, now);
      const template: RecurringTemplate = {
        title: input.title,
        description: description ? { json: description.json, html: description.html } : null,
        creatorId,
        assigneeIds,
        observerIds,
        priority: input.priority,
        checklist: input.checklist,
        estimateMinutes: input.estimateMinutes ?? null,
        parentId: input.parentId ?? null,
      };
      ruleId = tx
        .insert(recurringRules)
        .values({
          ...columns,
          ownerId: actor.id,
          template,
          // Первый экземпляр создаётся сразу, поэтому он уже учтён.
          createdCount: 1,
          nextRunAt: nextOccurrence(schedule, now),
        })
        .returning({ id: recurringRules.id })
        .get().id;
    }

    const task = tx
      .insert(tasks)
      .values({
        title: input.title,
        descriptionJson: description?.json ?? null,
        descriptionHtml: description?.html ?? '',
        searchText: buildSearchText(input.title, description),
        creatorId,
        startDate: input.startDate ? new Date(input.startDate) : null,
        deadline: input.deadline ? new Date(input.deadline) : null,
        priority: input.priority,
        departmentId: creator.departmentId,
        parentId: input.parentId ?? null,
        estimateMinutes: input.estimateMinutes ?? null,
        projectId: input.projectId ?? null,
        recurringRuleId: ruleId,
        occurrenceAt: options.fromRule?.occurrenceAt ?? null,
      })
      .returning({ id: tasks.id })
      .get();

    tx.insert(taskMembers)
      .values([
        ...assigneeIds.map((userId) => ({ taskId: task.id, userId, role: 'assignee' as const })),
        ...observerIds.map((userId) => ({ taskId: task.id, userId, role: 'observer' as const })),
      ])
      .run();

    if (input.checklist.length > 0) {
      tx.insert(taskChecklistItems)
        .values(input.checklist.map((text, position) => ({ taskId: task.id, text, position })))
        .run();
    }
    return task.id;
  });

  const owner = { type: 'task', id: taskId };
  claimFiles(input.attachmentIds, actor.id, owner, 'attachment');
  claimFiles(description?.fileIds ?? [], actor.id, owner, 'inline');

  const task = { id: taskId, title: input.title };
  audit({
    req: options.req,
    actorId: system ? null : actor.id,
    action: 'create',
    entityType: 'task',
    entityId: taskId,
    summary: system
      ? `Создана регулярная задача «${input.title}»`
      : `Создана задача «${input.title}»`,
  });

  const actorId = system ? null : actor.id;
  const mentioned = description?.mentionIds ?? [];
  notifyTask({
    type: 'task_assigned',
    task,
    userIds: assigneeIds,
    title: 'Вам назначена задача',
    actorId,
  });
  notifyTask({
    type: 'task_mention',
    task,
    userIds: mentioned,
    title: 'Вас упомянули в задаче',
    actorId,
  });
  notifyTask({
    type: 'task_observer',
    task,
    userIds: observerIds.filter((id) => !mentioned.includes(id)),
    title: 'Вы — наблюдатель в задаче',
    actorId,
  });
  if (creatorId !== actor.id || system) {
    notifyTask({
      type: 'task_assigned',
      task,
      userIds: [creatorId].filter((id) => !assigneeIds.includes(id)),
      title: 'Вы назначены постановщиком задачи',
      actorId,
    });
  }

  broadcastTask(
    taskId,
    'created',
    [creatorId, ...assigneeIds, ...observerIds],
    creator.departmentId,
  );
  return taskId;
}

// ───── Изменение ─────

const dateValue = (value: Date | null) => value?.toISOString() ?? null;

function assertNoCycle(taskId: string, parentId: string): void {
  let cursor: string | null = parentId;
  for (let depth = 0; cursor && depth < 50; depth += 1) {
    if (cursor === taskId) throw badRequest('Задача не может быть подзадачей самой себя');
    cursor =
      db.select({ parentId: tasks.parentId }).from(tasks).where(eq(tasks.id, cursor)).get()
        ?.parentId ?? null;
  }
}

export function updateTask(actor: UserRow, taskId: string, input: UpdateTaskInput, req?: Request) {
  const { row, access } = loadTask(actor, taskId);
  if (!access.canEdit) throw forbidden('Редактировать задачу может постановщик или администратор');

  const before = getParticipantIds(taskId, row.creatorId);
  const changes: AuditChanges = {};
  const patch: Partial<typeof tasks.$inferInsert> = {};

  if (input.title !== undefined && input.title !== row.title) {
    changes.title = { from: row.title, to: input.title };
    patch.title = input.title;
  }

  let description: CleanRichText | null | undefined;
  if (input.description !== undefined) {
    description = cleanRichText(input.description);
    if ((description?.html ?? '') !== row.descriptionHtml) {
      changes.description = { from: null, to: 'изменено' };
      patch.descriptionJson = description?.json ?? null;
      patch.descriptionHtml = description?.html ?? '';
    } else {
      description = undefined;
    }
  }
  if (patch.title !== undefined || description !== undefined) {
    const text =
      description !== undefined
        ? description
        : cleanRichText(
            row.descriptionHtml ? { json: row.descriptionJson, html: row.descriptionHtml } : null,
          );
    patch.searchText = buildSearchText(patch.title ?? row.title, text);
  }

  let creatorId = row.creatorId;
  if (input.creatorId !== undefined && input.creatorId !== row.creatorId) {
    assertActiveUsers([input.creatorId], 'creatorId');
    const creator = db.select().from(users).where(eq(users.id, input.creatorId)).get();
    creatorId = input.creatorId;
    patch.creatorId = creatorId;
    patch.departmentId = creator?.departmentId ?? null;
    changes.creator = { from: namesOf([row.creatorId]), to: namesOf([creatorId]) };
  }

  const assigneeIds = input.assigneeIds ? unique(input.assigneeIds) : before.assigneeIds;
  const mentioned = description?.mentionIds ?? [];
  const requestedObservers = input.observerIds ? unique(input.observerIds) : before.observerIds;
  const observerIds = unique([...requestedObservers, ...mentioned]).filter(
    (id) => id !== creatorId && !assigneeIds.includes(id),
  );

  const sameSet = (a: string[], b: string[]) =>
    a.length === b.length && a.every((id) => b.includes(id));
  const assigneesChanged = !sameSet(assigneeIds, before.assigneeIds);
  const observersChanged = !sameSet(observerIds, before.observerIds);
  if (assigneesChanged) {
    assertActiveUsers(assigneeIds, 'assigneeIds');
    changes.assignees = { from: namesOf(before.assigneeIds), to: namesOf(assigneeIds) };
  }
  if (observersChanged) {
    assertActiveUsers(observerIds, 'observerIds');
    changes.observers = { from: namesOf(before.observerIds), to: namesOf(observerIds) };
  }

  if (input.startDate !== undefined) {
    const next = input.startDate ? new Date(input.startDate) : null;
    if (dateValue(next) !== dateValue(row.startDate)) {
      changes.startDate = { from: dateValue(row.startDate), to: dateValue(next) };
      patch.startDate = next;
    }
  }
  if (input.deadline !== undefined) {
    const next = input.deadline ? new Date(input.deadline) : null;
    if (dateValue(next) !== dateValue(row.deadline)) {
      changes.deadline = { from: dateValue(row.deadline), to: dateValue(next) };
      patch.deadline = next;
      // Новый срок — напоминания cron отправятся заново.
      patch.deadlineSoonNotifiedAt = null;
      patch.overdueNotifiedAt = null;
    }
  }
  if (input.priority !== undefined && input.priority !== row.priority) {
    changes.priority = {
      from: getSettings().tasks.priorities[row.priority].label,
      to: getSettings().tasks.priorities[input.priority].label,
    };
    patch.priority = input.priority;
  }
  if (input.estimateMinutes !== undefined && input.estimateMinutes !== row.estimateMinutes) {
    changes.estimate = {
      from: row.estimateMinutes === null ? null : formatMinutes(row.estimateMinutes),
      to: input.estimateMinutes === null ? null : formatMinutes(input.estimateMinutes),
    };
    patch.estimateMinutes = input.estimateMinutes;
  }
  if (input.projectId !== undefined && input.projectId !== row.projectId) {
    const next = input.projectId ? requireProjectForItem(actor, input.projectId) : null;
    const previous = row.projectId ? findProject(row.projectId) : undefined;
    changes.project = { from: previous?.name ?? null, to: next?.name ?? null };
    patch.projectId = input.projectId;
  }
  if (input.parentId !== undefined && input.parentId !== row.parentId) {
    let parentTitle: string | null = null;
    if (input.parentId) {
      assertNoCycle(taskId, input.parentId);
      const parent = loadTask(actor, input.parentId);
      if (!parent.access.canWork) throw forbidden('Нет прав на родительскую задачу');
      parentTitle = parent.row.title;
    }
    const previous = row.parentId
      ? db.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, row.parentId)).get()
      : undefined;
    changes.parent = { from: previous?.title ?? null, to: parentTitle };
    patch.parentId = input.parentId;
  }

  if (Object.keys(changes).length === 0) return;

  db.transaction((tx) => {
    tx.update(tasks)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(tasks.id, taskId))
      .run();
  });
  if (assigneesChanged) replaceMembers(taskId, 'assignee', assigneeIds);
  if (observersChanged || assigneesChanged || patch.creatorId) {
    replaceMembers(taskId, 'observer', observerIds);
  }
  if (description)
    claimFiles(description.fileIds, actor.id, { type: 'task', id: taskId }, 'inline');

  const title = patch.title ?? row.title;
  const task = { id: taskId, title };
  audit({
    req,
    actorId: actor.id,
    action: 'update',
    entityType: 'task',
    entityId: taskId,
    summary: `Изменена задача «${title}»`,
    changes,
  });

  const addedAssignees = assigneeIds.filter((id) => !before.assigneeIds.includes(id));
  const addedObservers = observerIds.filter((id) => !before.observerIds.includes(id));
  notifyTask({
    type: 'task_assigned',
    task,
    userIds: addedAssignees,
    title: 'Вам назначена задача',
    actorId: actor.id,
  });
  notifyTask({
    type: 'task_mention',
    task,
    userIds: mentioned.filter((id) => addedObservers.includes(id)),
    title: 'Вас упомянули в задаче',
    actorId: actor.id,
  });
  notifyTask({
    type: 'task_observer',
    task,
    userIds: addedObservers.filter((id) => !mentioned.includes(id)),
    title: 'Вы — наблюдатель в задаче',
    actorId: actor.id,
  });
  if (patch.creatorId) {
    notifyTask({
      type: 'task_assigned',
      task,
      userIds: [patch.creatorId],
      title: 'Вы назначены постановщиком задачи',
      actorId: actor.id,
    });
  }

  // Бывшие участники тоже получают событие — задача должна исчезнуть из их списков.
  broadcastTask(
    taskId,
    'updated',
    [...before.all, creatorId, ...assigneeIds, ...observerIds],
    patch.departmentId !== undefined ? patch.departmentId : row.departmentId,
  );
  if (patch.departmentId !== undefined && row.departmentId) {
    broadcastTask(taskId, 'updated', [], row.departmentId);
  }
  // Задачу убрали из проекта — у его участников она должна исчезнуть.
  if (patch.projectId !== undefined && row.projectId) {
    broadcastTask(taskId, 'updated', projectMemberIds(row.projectId), null);
  }
}

// ───── Статус ─────

function stopTimers(taskId: string, now: Date): void {
  db.update(timeEntries)
    .set({
      end: now,
      minutes: sql`MAX(1, CAST((${now.getTime()} - ${timeEntries.start}) / 60000 AS INTEGER))`,
    })
    .where(and(eq(timeEntries.taskId, taskId), isNull(timeEntries.end)))
    .run();
}

export function changeTaskStatus(
  actor: UserRow,
  taskId: string,
  input: { status: TaskStatus; comment?: string },
  req?: Request,
): void {
  const { row, access } = loadTask(actor, taskId);
  if (row.status === input.status) return;

  const transition = access.transitions.find((item) => item.to === input.status);
  if (!transition) {
    throw forbidden(
      `Переход «${TASK_STATUS_LABELS[row.status]} → ${TASK_STATUS_LABELS[input.status]}» вам недоступен`,
    );
  }
  const comment = input.comment?.trim();
  if (transition.commentRequired && !comment) {
    throw badRequest('Укажите причину возврата в работу', { comment: 'Комментарий обязателен' });
  }

  const now = new Date();
  db.update(tasks)
    .set({
      status: input.status,
      completedAt: input.status === 'done' ? now : null,
      updatedAt: now,
    })
    .where(eq(tasks.id, taskId))
    .run();
  if (input.status === 'done') stopTimers(taskId, now);

  if (comment) {
    const body = cleanRichText(plainTextDoc(`${transition.label}: ${comment}`));
    db.insert(comments)
      .values({
        entityType: 'task',
        entityId: taskId,
        authorId: actor.id,
        bodyJson: body?.json ?? null,
        bodyHtml: body?.html ?? '',
        bodyText: body?.text ?? '',
      })
      .run();
  }

  audit({
    req,
    actorId: actor.id,
    action: 'status_change',
    entityType: 'task',
    entityId: taskId,
    summary: `${transition.label}: «${row.title}»`,
    changes: {
      status: { from: TASK_STATUS_LABELS[row.status], to: TASK_STATUS_LABELS[input.status] },
      ...(comment ? { comment: { from: null, to: comment } } : {}),
    },
  });

  const participants = getParticipantIds(taskId, row.creatorId);
  const task = { id: taskId, title: row.title };
  const special: string[] = [];
  if (input.status === 'review') {
    special.push(row.creatorId);
    notifyTask({
      type: 'task_review',
      task,
      userIds: [row.creatorId],
      title: 'Задача ждёт вашей проверки',
      actorId: actor.id,
    });
  } else if (row.status === 'review' && input.status === 'in_progress') {
    special.push(...participants.assigneeIds);
    notifyTask({
      type: 'task_returned',
      task,
      userIds: participants.assigneeIds,
      title: 'Задача возвращена в работу',
      body: comment ? `${row.title} — ${comment}` : row.title,
      actorId: actor.id,
    });
  }
  notifyTask({
    type: 'task_status',
    task,
    userIds: participants.all.filter((id) => !special.includes(id)),
    title: `Статус задачи: ${TASK_STATUS_LABELS[input.status]}`,
    actorId: actor.id,
  });

  broadcastTask(taskId, 'updated', participants.all, row.departmentId);
}

export function deleteTask(actor: UserRow, taskId: string, req?: Request): void {
  const { row, access } = loadTask(actor, taskId);
  if (!access.canDelete) throw forbidden('Удалить задачу может постановщик или администратор');

  const now = new Date();
  db.update(tasks).set({ deletedAt: now, updatedAt: now }).where(eq(tasks.id, taskId)).run();
  stopTimers(taskId, now);

  audit({
    req,
    actorId: actor.id,
    action: 'delete',
    entityType: 'task',
    entityId: taskId,
    summary: `Удалена задача «${row.title}»`,
  });
  broadcastTask(taskId, 'deleted', getParticipantIds(taskId, row.creatorId).all, row.departmentId);
}

// ───── Групповые действия ─────

export function bulkUpdateTasks(
  actor: UserRow,
  input: TaskBulkInput,
  req?: Request,
): TaskBulkResult {
  const result: TaskBulkResult = { updated: [], failed: [] };

  for (const id of unique(input.ids)) {
    try {
      const { action } = input;
      if (action.type === 'assignees') {
        updateTask(actor, id, { assigneeIds: action.assigneeIds }, req);
      } else if (action.type === 'deadline') {
        updateTask(actor, id, { deadline: action.deadline }, req);
      } else if (action.type === 'priority') {
        updateTask(actor, id, { priority: action.priority }, req);
      } else {
        completeTask(actor, id, req);
      }
      result.updated.push(id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      result.failed.push({ id, reason: error.message });
    }
  }
  return result;
}

/** «Завершить» из списка: проходит доступные шаги жизненного цикла до «Завершена» или «На проверке». */
function completeTask(actor: UserRow, taskId: string, req?: Request): void {
  for (let step = 0; step < 3; step += 1) {
    const { row, access } = loadTask(actor, taskId);
    if (row.status === 'done') {
      if (step === 0) throw badRequest('Задача уже завершена');
      return;
    }
    const next =
      access.transitions.find((item) => item.action === 'complete' || item.action === 'accept') ??
      access.transitions.find((item) => item.to === 'done') ??
      (row.status === 'new'
        ? access.transitions.find((item) => item.action === 'start')
        : undefined);
    if (!next) {
      if (step === 0) throw forbidden('Вы не можете завершить эту задачу');
      return;
    }
    changeTaskStatus(actor, taskId, { status: next.to }, req);
    if (next.to === 'done' || next.to === 'review') return;
  }
}

// ───── Чек-лист ─────

function loadForWork(actor: UserRow, taskId: string) {
  const loaded = loadTask(actor, taskId);
  if (!loaded.access.canWork) throw forbidden('Недостаточно прав для этого действия');
  return loaded;
}

function afterChecklistChange(
  actor: UserRow,
  taskId: string,
  title: string,
  change: string,
  req?: Request,
): ChecklistItemDto[] {
  const { row } = loadTask(actor, taskId);
  touch(taskId);
  audit({
    req,
    actorId: actor.id,
    action: 'update',
    entityType: 'task',
    entityId: taskId,
    summary: `Чек-лист задачи «${title}»: ${change}`,
  });
  broadcastTask(taskId, 'updated', getParticipantIds(taskId, row.creatorId).all, row.departmentId);
  return listChecklist(taskId);
}

function findChecklistItem(taskId: string, itemId: string) {
  const item = db
    .select()
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.id, itemId), eq(taskChecklistItems.taskId, taskId)))
    .get();
  if (!item) throw notFound('Пункт чек-листа не найден');
  return item;
}

export function addChecklistItem(actor: UserRow, taskId: string, text: string, req?: Request) {
  const { row } = loadForWork(actor, taskId);
  const last =
    db
      .select({ value: sql<number>`COALESCE(MAX(${taskChecklistItems.position}), -1)` })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, taskId))
      .get()?.value ?? -1;
  db.insert(taskChecklistItems)
    .values({ taskId, text, position: last + 1 })
    .run();
  return afterChecklistChange(actor, taskId, row.title, `добавлен пункт «${text}»`, req);
}

export function updateChecklistItem(
  actor: UserRow,
  taskId: string,
  itemId: string,
  input: { text?: string; done?: boolean },
  req?: Request,
) {
  const { row } = loadForWork(actor, taskId);
  const item = findChecklistItem(taskId, itemId);

  const patch: Partial<typeof taskChecklistItems.$inferInsert> = {};
  const notes: string[] = [];
  if (input.text !== undefined && input.text !== item.text) {
    patch.text = input.text;
    notes.push(`пункт «${item.text}» переименован в «${input.text}»`);
  }
  if (input.done !== undefined && input.done !== item.done) {
    patch.done = input.done;
    patch.doneById = input.done ? actor.id : null;
    patch.doneAt = input.done ? new Date() : null;
    notes.push(`пункт «${patch.text ?? item.text}» ${input.done ? 'отмечен' : 'снят'}`);
  }
  if (notes.length === 0) return listChecklist(taskId);

  db.update(taskChecklistItems).set(patch).where(eq(taskChecklistItems.id, itemId)).run();
  return afterChecklistChange(actor, taskId, row.title, notes.join('; '), req);
}

export function removeChecklistItem(actor: UserRow, taskId: string, itemId: string, req?: Request) {
  const { row } = loadForWork(actor, taskId);
  const item = findChecklistItem(taskId, itemId);
  db.delete(taskChecklistItems).where(eq(taskChecklistItems.id, itemId)).run();
  return afterChecklistChange(actor, taskId, row.title, `удалён пункт «${item.text}»`, req);
}

export function reorderChecklist(actor: UserRow, taskId: string, ids: string[]) {
  const { row } = loadForWork(actor, taskId);
  db.transaction((tx) => {
    ids.forEach((id, position) => {
      tx.update(taskChecklistItems)
        .set({ position })
        .where(and(eq(taskChecklistItems.id, id), eq(taskChecklistItems.taskId, taskId)))
        .run();
    });
  });
  // Порядок пунктов — не значимое изменение: без записи в журнал.
  broadcastTask(taskId, 'updated', getParticipantIds(taskId, row.creatorId).all, row.departmentId);
  return listChecklist(taskId);
}

// ───── Вложения ─────

export function attachTaskFile(
  actor: UserRow,
  taskId: string,
  fileId: string,
  req?: Request,
): FileDto[] {
  const { row } = loadForWork(actor, taskId);
  const file = findFile(fileId);
  if (!file || file.uploadedById !== actor.id || file.ownerType) {
    throw notFound('Файл не найден или уже прикреплён');
  }
  claimFiles([fileId], actor.id, { type: 'task', id: taskId }, 'attachment');
  touch(taskId);
  audit({
    req,
    actorId: actor.id,
    action: 'attach',
    entityType: 'task',
    entityId: taskId,
    summary: `К задаче «${row.title}» прикреплён файл «${file.originalName}»`,
  });
  broadcastTask(taskId, 'updated', getParticipantIds(taskId, row.creatorId).all, row.departmentId);
  return listAttachments(taskId);
}

export async function detachTaskFile(
  actor: UserRow,
  taskId: string,
  fileId: string,
  req?: Request,
): Promise<FileDto[]> {
  const { row } = loadForWork(actor, taskId);
  const file = findFile(fileId);
  if (!file || file.ownerType !== 'task' || file.ownerId !== taskId || file.kind !== 'attachment') {
    throw notFound('Вложение не найдено');
  }
  await deleteFile(file);
  touch(taskId);
  audit({
    req,
    actorId: actor.id,
    action: 'detach',
    entityType: 'task',
    entityId: taskId,
    summary: `Из задачи «${row.title}» удалён файл «${file.originalName}»`,
  });
  broadcastTask(taskId, 'updated', getParticipantIds(taskId, row.creatorId).all, row.departmentId);
  return listAttachments(taskId);
}
