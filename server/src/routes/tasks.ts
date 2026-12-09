import { Router, type Request } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import {
  attachFileSchema,
  checklistItemCreateSchema,
  checklistItemUpdateSchema,
  checklistReorderSchema,
  commentCreateSchema,
  commentUpdateSchema,
  reactionSchema,
  createTaskSchema,
  idSchema,
  recurringRuleUpdateSchema,
  taskBulkSchema,
  taskListQuerySchema,
  taskPresetSchema,
  taskStatusChangeSchema,
  timeEntryCreateSchema,
  timeEntryUpdateSchema,
  updateTaskSchema,
  type HistoryEntryDto,
  type TaskPresetDto,
} from '@crm/shared';
import { db } from '../db';
import { auditLogs, taskPresets, users } from '../db/schema';
import { toUserBrief } from '../lib/dto';
import { conflict, notFound, parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import {
  createTaskComment,
  deleteComment,
  findCommentTaskId,
  listTaskComments,
  markAllTasksRead,
  markTaskRead,
  toggleCommentReaction,
  updateComment,
} from '../services/comments';
import { registerFileAccess } from '../services/files';
import { deleteRecurringRule, getRecurringRule, updateRecurringRule } from '../services/recurring';
import {
  getBoardCounts,
  getTaskCounters,
  getTaskDetail,
  listTasks,
  loadTask,
} from '../services/tasks/read';
import {
  addChecklistItem,
  attachTaskFile,
  bulkUpdateTasks,
  changeTaskStatus,
  createTask,
  deleteTask,
  detachTaskFile,
  removeChecklistItem,
  reorderChecklist,
  updateChecklistItem,
  updateTask,
} from '../services/tasks/write';
import {
  addManualEntry,
  deleteTimeEntry,
  getActiveTimer,
  listTimeEntries,
  startTimer,
  stopTimer,
  updateTimeEntry,
} from '../services/time';

const id = (req: Request, name = 'id') => parse(idSchema, req.params[name]);

// Права на файлы задач и комментариев = права на саму задачу.
registerFileAccess('task', (user, taskId, level) => {
  try {
    const { access } = loadTask(user, taskId);
    return level === 'read' ? access.canView : access.canWork;
  } catch {
    return false;
  }
});
registerFileAccess('comment', (user, commentId, level) => {
  const comment = findCommentTaskId(commentId);
  if (!comment) return false;
  try {
    const { access } = loadTask(user, comment.taskId);
    return level === 'read' ? access.canView : comment.authorId === user.id;
  } catch {
    return false;
  }
});

// ───── Задачи ─────

export const tasksRouter = Router();

tasksRouter.get('/', (req, res) => {
  res.json(listTasks(currentUser(req), parse(taskListQuerySchema, req.query)));
});

tasksRouter.get('/counters', (req, res) => {
  res.json(getTaskCounters(currentUser(req), parse(taskListQuerySchema, req.query)));
});

tasksRouter.get('/board-counts', (req, res) => {
  res.json(getBoardCounts(currentUser(req), parse(taskListQuerySchema, req.query)));
});

tasksRouter.post('/read-all', (req, res) => {
  markAllTasksRead(currentUser(req));
  res.status(204).end();
});

tasksRouter.post('/bulk', (req, res) => {
  res.json(bulkUpdateTasks(currentUser(req), parse(taskBulkSchema, req.body), req));
});

tasksRouter.post('/', (req, res) => {
  const user = currentUser(req);
  const taskId = createTask(user, parse(createTaskSchema, req.body), { req });
  res.status(201).json(getTaskDetail(user, taskId));
});

tasksRouter.get('/:id', (req, res) => {
  res.json(getTaskDetail(currentUser(req), id(req)));
});

tasksRouter.patch('/:id', (req, res) => {
  const user = currentUser(req);
  updateTask(user, id(req), parse(updateTaskSchema, req.body), req);
  res.json(getTaskDetail(user, id(req)));
});

tasksRouter.delete('/:id', (req, res) => {
  deleteTask(currentUser(req), id(req), req);
  res.status(204).end();
});

tasksRouter.post('/:id/status', (req, res) => {
  const user = currentUser(req);
  changeTaskStatus(user, id(req), parse(taskStatusChangeSchema, req.body), req);
  res.json(getTaskDetail(user, id(req)));
});

tasksRouter.post('/:id/read', (req, res) => {
  const user = currentUser(req);
  loadTask(user, id(req));
  markTaskRead(user, id(req));
  res.status(204).end();
});

// Чек-лист
tasksRouter.post('/:id/checklist', (req, res) => {
  const { text } = parse(checklistItemCreateSchema, req.body);
  res.status(201).json(addChecklistItem(currentUser(req), id(req), text, req));
});

tasksRouter.put('/:id/checklist/order', (req, res) => {
  const { ids } = parse(checklistReorderSchema, req.body);
  res.json(reorderChecklist(currentUser(req), id(req), ids));
});

tasksRouter.patch('/:id/checklist/:itemId', (req, res) => {
  const input = parse(checklistItemUpdateSchema, req.body);
  res.json(updateChecklistItem(currentUser(req), id(req), id(req, 'itemId'), input, req));
});

tasksRouter.post('/:id/checklist/:itemId/delete', (req, res) => {
  res.json(removeChecklistItem(currentUser(req), id(req), id(req, 'itemId'), req));
});

// Вложения
tasksRouter.post('/:id/attachments', (req, res) => {
  const { fileId } = parse(attachFileSchema, req.body);
  res.status(201).json(attachTaskFile(currentUser(req), id(req), fileId, req));
});

tasksRouter.post('/:id/attachments/:fileId/delete', async (req, res) => {
  res.json(await detachTaskFile(currentUser(req), id(req), id(req, 'fileId'), req));
});

// История изменений (из журнала действий)
tasksRouter.get('/:id/history', (req, res) => {
  loadTask(currentUser(req), id(req));
  const rows = db
    .select({ log: auditLogs, actor: users })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(and(eq(auditLogs.entityType, 'task'), eq(auditLogs.entityId, id(req))))
    .orderBy(desc(auditLogs.createdAt))
    .limit(500)
    .all();

  const body: HistoryEntryDto[] = rows.map(({ log, actor }) => ({
    id: log.id,
    actor: actor ? toUserBrief(actor) : null,
    action: log.action,
    summary: log.summary,
    changes: log.changes ?? null,
    createdAt: log.createdAt.toISOString(),
  }));
  res.json(body);
});

// Комментарии
tasksRouter.get('/:id/comments', (req, res) => {
  res.json(listTaskComments(currentUser(req), id(req)));
});

tasksRouter.post('/:id/comments', (req, res) => {
  const input = parse(commentCreateSchema, req.body);
  res.status(201).json(createTaskComment(currentUser(req), id(req), input, req));
});

// Учёт времени
tasksRouter.get('/:id/time', (req, res) => {
  res.json(listTimeEntries(currentUser(req), id(req)));
});

tasksRouter.post('/:id/time', (req, res) => {
  const input = parse(timeEntryCreateSchema, req.body);
  res.status(201).json(addManualEntry(currentUser(req), id(req), input, req));
});

tasksRouter.post('/:id/timer/start', (req, res) => {
  res.json(startTimer(currentUser(req), id(req), req));
});

// ───── Комментарии по id ─────

export const commentsRouter = Router();

commentsRouter.patch('/:id', (req, res) => {
  const { body } = parse(commentUpdateSchema, req.body);
  res.json(updateComment(currentUser(req), id(req), body, req));
});

commentsRouter.post('/:id/reactions', (req, res) => {
  const { emoji } = parse(reactionSchema, req.body);
  res.json(toggleCommentReaction(currentUser(req), id(req), emoji));
});

commentsRouter.delete('/:id', async (req, res) => {
  await deleteComment(currentUser(req), id(req), req);
  res.status(204).end();
});

// ───── Таймер и записи времени ─────

export const timerRouter = Router();

timerRouter.get('/', (req, res) => {
  res.json(getActiveTimer(currentUser(req)));
});

timerRouter.post('/stop', (req, res) => {
  stopTimer(currentUser(req), req);
  res.status(204).end();
});

export const timeEntriesRouter = Router();

timeEntriesRouter.patch('/:id', (req, res) => {
  const input = parse(timeEntryUpdateSchema, req.body);
  res.json(updateTimeEntry(currentUser(req), id(req), input, req));
});

timeEntriesRouter.delete('/:id', (req, res) => {
  deleteTimeEntry(currentUser(req), id(req), req);
  res.status(204).end();
});

// ───── Шаблоны регулярных задач ─────

export const recurringRouter = Router();

recurringRouter.get('/:id', (req, res) => {
  res.json(getRecurringRule(currentUser(req), id(req)));
});

recurringRouter.patch('/:id', (req, res) => {
  const input = parse(recurringRuleUpdateSchema, req.body);
  res.json(updateRecurringRule(currentUser(req), id(req), input, req));
});

recurringRouter.delete('/:id', (req, res) => {
  deleteRecurringRule(currentUser(req), id(req), req);
  res.status(204).end();
});

// ───── Сохранённые фильтры ─────

export const presetsRouter = Router();
const MAX_PRESETS = 30;

const toPresetDto = (row: typeof taskPresets.$inferSelect): TaskPresetDto => ({
  id: row.id,
  name: row.name,
  filters: row.filters,
});

presetsRouter.get('/', (req, res) => {
  const rows = db
    .select()
    .from(taskPresets)
    .where(eq(taskPresets.userId, currentUser(req).id))
    .orderBy(taskPresets.createdAt)
    .all();
  res.json(rows.map(toPresetDto));
});

presetsRouter.post('/', (req, res) => {
  const user = currentUser(req);
  const input = parse(taskPresetSchema, req.body);
  const existing = db.select().from(taskPresets).where(eq(taskPresets.userId, user.id)).all();
  if (existing.length >= MAX_PRESETS) {
    throw conflict(`Можно сохранить не больше ${MAX_PRESETS} фильтров`);
  }
  const preset = db
    .insert(taskPresets)
    .values({ userId: user.id, name: input.name, filters: input.filters })
    .returning()
    .get();
  res.status(201).json(toPresetDto(preset));
});

presetsRouter.delete('/:id', (req, res) => {
  const removed = db
    .delete(taskPresets)
    .where(and(eq(taskPresets.id, id(req)), eq(taskPresets.userId, currentUser(req).id)))
    .returning({ id: taskPresets.id })
    .all();
  if (removed.length === 0) throw notFound('Фильтр не найден');
  res.status(204).end();
});
