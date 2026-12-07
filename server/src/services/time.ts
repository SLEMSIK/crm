import type { Request } from 'express';
import { and, desc, eq, isNull } from 'drizzle-orm';
import {
  SOCKET_EVENTS,
  formatMinutes,
  type ActiveTimerDto,
  type TimeEntryDto,
  type TimeEntryUpdateInput,
} from '@crm/shared';
import { db } from '../db';
import { tasks, timeEntries, users, type TimeEntryRow, type UserRow } from '../db/schema';
import { toUserBrief } from '../lib/dto';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { emitToUser } from '../realtime/io';
import { audit } from './audit';
import { broadcastTask } from './tasks/events';
import { getParticipantIds, loadTask } from './tasks/read';

const elapsedMinutes = (start: Date, end: Date) =>
  Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));

function toDto(entry: TimeEntryRow, author: UserRow, user: UserRow): TimeEntryDto {
  const running = entry.end === null;
  return {
    id: entry.id,
    taskId: entry.taskId,
    user: toUserBrief(author),
    start: entry.start.toISOString(),
    end: entry.end?.toISOString() ?? null,
    minutes: running ? Math.floor((Date.now() - entry.start.getTime()) / 60_000) : entry.minutes,
    comment: entry.comment,
    manual: entry.manual,
    canEdit: !running && (entry.userId === user.id || user.role === 'admin'),
  };
}

function notifyTask(taskId: string): void {
  const task = db.select().from(tasks).where(eq(tasks.id, taskId)).get();
  if (!task) return;
  broadcastTask(
    taskId,
    'updated',
    getParticipantIds(taskId, task.creatorId).all,
    task.departmentId,
  );
}

export function listTimeEntries(user: UserRow, taskId: string): TimeEntryDto[] {
  loadTask(user, taskId);
  return db
    .select({ entry: timeEntries, author: users })
    .from(timeEntries)
    .innerJoin(users, eq(timeEntries.userId, users.id))
    .where(eq(timeEntries.taskId, taskId))
    .orderBy(desc(timeEntries.start))
    .all()
    .map(({ entry, author }) => toDto(entry, author, user));
}

function findRunning(userId: string) {
  return db
    .select({ entry: timeEntries, task: tasks })
    .from(timeEntries)
    .innerJoin(tasks, eq(timeEntries.taskId, tasks.id))
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.end)))
    .get();
}

export function getActiveTimer(user: UserRow): ActiveTimerDto | null {
  const running = findRunning(user.id);
  if (!running) return null;
  return {
    entryId: running.entry.id,
    taskId: running.task.id,
    taskTitle: running.task.title,
    start: running.entry.start.toISOString(),
  };
}

/** Останавливает идущий таймер пользователя. Возвращает false, если таймера не было. */
export function stopTimer(user: UserRow, req?: Request): boolean {
  const running = findRunning(user.id);
  if (!running) return false;

  const now = new Date();
  const minutes = elapsedMinutes(running.entry.start, now);
  db.update(timeEntries)
    .set({ end: now, minutes })
    .where(eq(timeEntries.id, running.entry.id))
    .run();

  audit({
    req,
    actorId: user.id,
    action: 'time_add',
    entityType: 'task',
    entityId: running.task.id,
    summary: `Учтено время по таймеру: ${formatMinutes(minutes)} — «${running.task.title}»`,
  });
  emitToUser(user.id, SOCKET_EVENTS.timerChanged, null);
  notifyTask(running.task.id);
  return true;
}

export function startTimer(user: UserRow, taskId: string, req?: Request): ActiveTimerDto {
  const { row, access } = loadTask(user, taskId);
  if (!access.canWork) throw forbidden('Учитывать время могут исполнители задачи');
  if (row.status === 'done') throw badRequest('Задача уже завершена');

  const running = findRunning(user.id);
  if (running?.task.id !== taskId) {
    // У пользователя одновременно один таймер.
    if (running) stopTimer(user, req);
    db.insert(timeEntries).values({ taskId, userId: user.id, start: new Date() }).run();
    emitToUser(user.id, SOCKET_EVENTS.timerChanged, null);
    notifyTask(taskId);
  }

  const active = getActiveTimer(user);
  if (!active) throw notFound('Не удалось запустить таймер');
  return active;
}

function getEntryDto(user: UserRow, entryId: string): TimeEntryDto {
  const row = db
    .select({ entry: timeEntries, author: users })
    .from(timeEntries)
    .innerJoin(users, eq(timeEntries.userId, users.id))
    .where(eq(timeEntries.id, entryId))
    .get();
  if (!row) throw notFound('Запись времени не найдена');
  return toDto(row.entry, row.author, user);
}

export function addManualEntry(
  user: UserRow,
  taskId: string,
  input: { start: string; minutes: number; comment: string },
  req?: Request,
): TimeEntryDto {
  const { row, access } = loadTask(user, taskId);
  if (!access.canWork) throw forbidden('Учитывать время могут исполнители задачи');

  const start = new Date(input.start);
  if (start.getTime() > Date.now()) {
    throw badRequest('Время начала не может быть в будущем', { start: 'Дата в будущем' });
  }
  const entry = db
    .insert(timeEntries)
    .values({
      taskId,
      userId: user.id,
      start,
      end: new Date(start.getTime() + input.minutes * 60_000),
      minutes: input.minutes,
      comment: input.comment,
      manual: true,
    })
    .returning()
    .get();

  audit({
    req,
    actorId: user.id,
    action: 'time_add',
    entityType: 'task',
    entityId: taskId,
    summary: `Добавлено время вручную: ${formatMinutes(input.minutes)} — «${row.title}»`,
  });
  notifyTask(taskId);
  return getEntryDto(user, entry.id);
}

function loadEditableEntry(user: UserRow, entryId: string) {
  const entry = db.select().from(timeEntries).where(eq(timeEntries.id, entryId)).get();
  if (!entry) throw notFound('Запись времени не найдена');
  const { row } = loadTask(user, entry.taskId);
  if (entry.userId !== user.id && user.role !== 'admin') {
    throw forbidden('Можно изменять только свои записи времени');
  }
  if (entry.end === null) throw badRequest('Сначала остановите таймер');
  return { entry, task: row };
}

export function updateTimeEntry(
  user: UserRow,
  entryId: string,
  input: TimeEntryUpdateInput,
  req?: Request,
): TimeEntryDto {
  const { entry, task } = loadEditableEntry(user, entryId);
  const start = input.start ? new Date(input.start) : entry.start;
  const minutes = input.minutes ?? entry.minutes;
  if (start.getTime() > Date.now()) {
    throw badRequest('Время начала не может быть в будущем', { start: 'Дата в будущем' });
  }

  db.update(timeEntries)
    .set({
      start,
      minutes,
      end: new Date(start.getTime() + minutes * 60_000),
      comment: input.comment ?? entry.comment,
    })
    .where(eq(timeEntries.id, entryId))
    .run();

  audit({
    req,
    actorId: user.id,
    action: 'time_update',
    entityType: 'task',
    entityId: task.id,
    summary: `Изменена запись времени — «${task.title}»`,
    changes:
      minutes !== entry.minutes
        ? { minutes: { from: formatMinutes(entry.minutes), to: formatMinutes(minutes) } }
        : null,
  });
  notifyTask(task.id);
  return getEntryDto(user, entryId);
}

export function deleteTimeEntry(user: UserRow, entryId: string, req?: Request): void {
  const { entry, task } = loadEditableEntry(user, entryId);
  db.delete(timeEntries).where(eq(timeEntries.id, entryId)).run();
  audit({
    req,
    actorId: user.id,
    action: 'time_delete',
    entityType: 'task',
    entityId: task.id,
    summary: `Удалена запись времени: ${formatMinutes(entry.minutes)} — «${task.title}»`,
  });
  notifyTask(task.id);
}
