import type { Request } from 'express';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  fullName,
  SOCKET_EVENTS,
  type CommentDto,
  type MessageReaction,
  type TaskChangedEvent,
} from '@crm/shared';
import type { z } from 'zod';
import type { commentCreateSchema, RichTextInput } from '@crm/shared';
import { db } from '../db';
import {
  commentReactions,
  comments,
  entityReads,
  files,
  taskMembers,
  users,
  type CommentRow,
  type FileRow,
  type UserRow,
} from '../db/schema';
import { toFileDto, toUserBrief } from '../lib/dto';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { cleanRichText, excerpt } from '../lib/richText';
import { emitToUser } from '../realtime/io';
import { commentsGroupTitle } from './notify';
import { audit } from './audit';
import { deleteFile } from './files';
import { taskVisibilitySql } from './tasks/access';
import { broadcastTask, notifyTask } from './tasks/events';
import { getParticipantIds, loadTask } from './tasks/read';
import { claimFiles } from './tasks/write';

type CommentCreateData = z.output<typeof commentCreateSchema>;

function attachmentsOf(commentIds: string[]): Map<string, FileRow[]> {
  const result = new Map<string, FileRow[]>();
  if (commentIds.length === 0) return result;
  const rows = db
    .select()
    .from(files)
    .where(
      and(
        eq(files.ownerType, 'comment'),
        inArray(files.ownerId, commentIds),
        eq(files.kind, 'attachment'),
      ),
    )
    .orderBy(asc(files.createdAt))
    .all();
  for (const row of rows) {
    if (!row.ownerId) continue;
    result.set(row.ownerId, [...(result.get(row.ownerId) ?? []), row]);
  }
  return result;
}

const MAX_REACTIONS = 20;

function reactionsOf(commentIds: string[]): Map<string, MessageReaction[]> {
  const result = new Map<string, MessageReaction[]>();
  if (commentIds.length === 0) return result;
  const rows = db
    .select({ reaction: commentReactions, user: users })
    .from(commentReactions)
    .innerJoin(users, eq(commentReactions.userId, users.id))
    .where(inArray(commentReactions.commentId, commentIds))
    .orderBy(asc(commentReactions.createdAt))
    .all();
  for (const { reaction, user } of rows) {
    const list = result.get(reaction.commentId) ?? [];
    let entry = list.find((item) => item.emoji === reaction.emoji);
    if (!entry) {
      entry = { emoji: reaction.emoji, users: [] };
      list.push(entry);
    }
    entry.users.push({ id: user.id, name: fullName(user) });
    result.set(reaction.commentId, list);
  }
  return result;
}

export function toCommentDto(
  row: CommentRow,
  author: UserRow,
  user: UserRow,
  attachments: FileRow[],
  lastReadAt: number,
  reactions: MessageReaction[] = [],
): CommentDto {
  const deleted = row.deletedAt !== null;
  const own = row.authorId === user.id;
  return {
    id: row.id,
    author: toUserBrief(author),
    parentId: row.parentId,
    body: deleted ? { json: null, html: '' } : { json: row.bodyJson ?? null, html: row.bodyHtml },
    attachments: deleted ? [] : attachments.map(toFileDto),
    reactions: deleted ? [] : reactions,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deleted,
    unread: !deleted && !own && row.createdAt.getTime() > lastReadAt,
    canEdit: !deleted && own,
    canDelete: !deleted && (own || user.role === 'admin'),
  };
}

function lastReadOf(user: UserRow, taskId: string): number {
  return (
    db
      .select()
      .from(entityReads)
      .where(
        and(
          eq(entityReads.entityType, 'task'),
          eq(entityReads.entityId, taskId),
          eq(entityReads.userId, user.id),
        ),
      )
      .get()
      ?.lastReadAt.getTime() ?? 0
  );
}

export function listTaskComments(user: UserRow, taskId: string): CommentDto[] {
  loadTask(user, taskId);
  const lastReadAt = lastReadOf(user, taskId);

  const rows = db
    .select({ comment: comments, author: users })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(and(eq(comments.entityType, 'task'), eq(comments.entityId, taskId)))
    .orderBy(asc(comments.createdAt))
    .all();

  // Удалённый комментарий остаётся заглушкой, только если на него есть живые ответы.
  const repliedTo = new Set(
    rows
      .filter((row) => !row.comment.deletedAt && row.comment.parentId)
      .map((row) => row.comment.parentId),
  );
  const visible = rows.filter((row) => !row.comment.deletedAt || repliedTo.has(row.comment.id));
  const ids = visible.map((row) => row.comment.id);
  const attachments = attachmentsOf(ids);
  const reactions = reactionsOf(ids);

  return visible.map((row) =>
    toCommentDto(
      row.comment,
      row.author,
      user,
      attachments.get(row.comment.id) ?? [],
      lastReadAt,
      reactions.get(row.comment.id) ?? [],
    ),
  );
}

function getCommentDto(user: UserRow, commentId: string): CommentDto {
  const row = db
    .select({ comment: comments, author: users })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(eq(comments.id, commentId))
    .get();
  if (!row) throw notFound('Комментарий не найден');
  const attachments = attachmentsOf([commentId]).get(commentId) ?? [];
  const reactions = reactionsOf([commentId]).get(commentId) ?? [];
  return toCommentDto(row.comment, row.author, user, attachments, Date.now(), reactions);
}

export function markTaskRead(user: UserRow, taskId: string, notifyTabs = true): void {
  const now = new Date();
  db.insert(entityReads)
    .values({ entityType: 'task', entityId: taskId, userId: user.id, lastReadAt: now })
    .onConflictDoUpdate({
      target: [entityReads.entityType, entityReads.entityId, entityReads.userId],
      set: { lastReadAt: now },
    })
    .run();
  if (notifyTabs) {
    // Другие вкладки пользователя обновят счётчики непрочитанного.
    const payload: TaskChangedEvent = { id: taskId, kind: 'updated' };
    emitToUser(user.id, SOCKET_EVENTS.taskChanged, payload);
  }
}

export function markAllTasksRead(user: UserRow): void {
  const visibility = taskVisibilitySql(user);
  const now = Date.now();
  db.run(sql`
    INSERT INTO entity_reads (entity_type, entity_id, user_id, last_read_at)
    SELECT 'task', "tasks".id, ${user.id}, ${now}
    FROM tasks
    WHERE "tasks".deleted_at IS NULL
      ${visibility ? sql`AND ${visibility}` : sql``}
      AND EXISTS (
        SELECT 1 FROM comments c
        WHERE c.entity_type = 'task' AND c.entity_id = "tasks".id
          AND c.deleted_at IS NULL AND c.author_id <> ${user.id}
      )
    ON CONFLICT (entity_type, entity_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at
  `);
  const payload: TaskChangedEvent = { id: '', kind: 'updated' };
  emitToUser(user.id, SOCKET_EVENTS.taskChanged, payload);
}

export function createTaskComment(
  user: UserRow,
  taskId: string,
  input: CommentCreateData,
  req?: Request,
): CommentDto {
  const { row: task, access } = loadTask(user, taskId);
  if (!access.canComment) throw forbidden('Нет прав комментировать эту задачу');

  const body = cleanRichText(input.body);
  if (!body && input.attachmentIds.length === 0) {
    throw badRequest('Комментарий пуст', { body: 'Введите текст или прикрепите файл' });
  }
  if (input.parentId) {
    const parent = db.select().from(comments).where(eq(comments.id, input.parentId)).get();
    if (!parent || parent.entityType !== 'task' || parent.entityId !== taskId) {
      throw badRequest('Комментарий, на который вы отвечаете, не найден');
    }
  }

  const comment = db
    .insert(comments)
    .values({
      entityType: 'task',
      entityId: taskId,
      authorId: user.id,
      parentId: input.parentId ?? null,
      bodyJson: body?.json ?? null,
      bodyHtml: body?.html ?? '',
      bodyText: body?.text ?? '',
    })
    .returning()
    .get();

  const owner = { type: 'comment', id: comment.id };
  claimFiles(input.attachmentIds, user.id, owner, 'attachment');
  claimFiles(body?.fileIds ?? [], user.id, owner, 'inline');
  markTaskRead(user, taskId, false);

  // Упомянутые, которые не участвуют в задаче, становятся наблюдателями.
  const participants = getParticipantIds(taskId, task.creatorId);
  const mentioned = (body?.mentionIds ?? []).filter((id) => id !== user.id);
  const newObservers = mentioned.filter((id) => !participants.all.includes(id));
  if (newObservers.length > 0) {
    const active = db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, newObservers), eq(users.status, 'active')))
      .all();
    if (active.length > 0) {
      db.insert(taskMembers)
        .values(active.map(({ id }) => ({ taskId, userId: id, role: 'observer' as const })))
        .onConflictDoNothing()
        .run();
    }
  }

  const summary = excerpt(body?.text || 'Файл');
  audit({
    req,
    actorId: user.id,
    action: 'comment_create',
    entityType: 'task',
    entityId: taskId,
    summary: `Комментарий к задаче «${task.title}»: ${summary}`,
  });

  const taskRef = { id: taskId, title: task.title };
  notifyTask({
    type: 'task_mention',
    task: taskRef,
    userIds: mentioned,
    title: 'Вас упомянули в комментарии',
    body: `${task.title} — ${summary}`,
    actorId: user.id,
  });
  notifyTask({
    type: 'task_comment',
    task: taskRef,
    userIds: participants.all.filter((id) => !mentioned.includes(id)),
    title: 'Новый комментарий в задаче',
    body: `${task.title} — ${summary}`,
    actorId: user.id,
    groupTitle: commentsGroupTitle('в задаче'),
  });

  broadcastTask(taskId, 'comment', [...participants.all, ...newObservers], task.departmentId);
  return getCommentDto(user, comment.id);
}

function loadOwnComment(user: UserRow, commentId: string, allowAdmin: boolean) {
  const comment = db
    .select()
    .from(comments)
    .where(and(eq(comments.id, commentId), isNull(comments.deletedAt)))
    .get();
  if (!comment || comment.entityType !== 'task') throw notFound('Комментарий не найден');
  const { row: task } = loadTask(user, comment.entityId);
  const allowed = comment.authorId === user.id || (allowAdmin && user.role === 'admin');
  if (!allowed) throw forbidden('Это не ваш комментарий');
  return { comment, task };
}

export function updateComment(
  user: UserRow,
  commentId: string,
  input: RichTextInput,
  req?: Request,
): CommentDto {
  const { comment, task } = loadOwnComment(user, commentId, false);
  const body = cleanRichText(input);
  if (!body) throw badRequest('Комментарий пуст', { body: 'Введите текст' });

  db.update(comments)
    .set({ bodyJson: body.json, bodyHtml: body.html, bodyText: body.text, editedAt: new Date() })
    .where(eq(comments.id, commentId))
    .run();
  claimFiles(body.fileIds, user.id, { type: 'comment', id: commentId }, 'inline');

  audit({
    req,
    actorId: user.id,
    action: 'comment_update',
    entityType: 'task',
    entityId: task.id,
    summary: `Изменён комментарий к задаче «${task.title}»`,
    changes: { text: { from: excerpt(comment.bodyText), to: excerpt(body.text) } },
  });
  broadcastTask(
    task.id,
    'comment',
    getParticipantIds(task.id, task.creatorId).all,
    task.departmentId,
  );
  return getCommentDto(user, commentId);
}

export async function deleteComment(
  user: UserRow,
  commentId: string,
  req?: Request,
): Promise<void> {
  const { comment, task } = loadOwnComment(user, commentId, true);
  db.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, commentId)).run();

  const attached = db
    .select()
    .from(files)
    .where(and(eq(files.ownerType, 'comment'), eq(files.ownerId, commentId)))
    .all();
  for (const file of attached) await deleteFile(file);

  audit({
    req,
    actorId: user.id,
    action: 'comment_delete',
    entityType: 'task',
    entityId: task.id,
    summary: `Удалён комментарий к задаче «${task.title}»: ${excerpt(comment.bodyText)}`,
  });
  broadcastTask(
    task.id,
    'comment',
    getParticipantIds(task.id, task.creatorId).all,
    task.departmentId,
  );
}

/** Ставит реакцию на комментарий или снимает её, если она уже стоит. */
export function toggleCommentReaction(user: UserRow, commentId: string, emoji: string): CommentDto {
  const comment = db
    .select()
    .from(comments)
    .where(and(eq(comments.id, commentId), isNull(comments.deletedAt)))
    .get();
  if (!comment || comment.entityType !== 'task') throw notFound('Комментарий не найден');
  const { row: task, access } = loadTask(user, comment.entityId);
  if (!access.canComment) throw forbidden('Нет прав ставить реакции в этой задаче');

  const key = and(
    eq(commentReactions.commentId, commentId),
    eq(commentReactions.userId, user.id),
    eq(commentReactions.emoji, emoji),
  );
  if (db.select().from(commentReactions).where(key).get()) {
    db.delete(commentReactions).where(key).run();
  } else {
    const distinct = db
      .selectDistinct({ emoji: commentReactions.emoji })
      .from(commentReactions)
      .where(eq(commentReactions.commentId, commentId))
      .all();
    if (distinct.length >= MAX_REACTIONS && !distinct.some((item) => item.emoji === emoji)) {
      throw badRequest('Слишком много разных реакций на комментарии');
    }
    db.insert(commentReactions).values({ commentId, userId: user.id, emoji }).run();
  }

  broadcastTask(
    task.id,
    'comment',
    getParticipantIds(task.id, task.creatorId).all,
    task.departmentId,
  );
  return getCommentDto(user, commentId);
}

/** Задача, к которой относится комментарий, — для проверки прав на его файлы. */
export function findCommentTaskId(commentId: string): { taskId: string; authorId: string } | null {
  const comment = db.select().from(comments).where(eq(comments.id, commentId)).get();
  if (!comment || comment.entityType !== 'task' || comment.deletedAt) return null;
  return { taskId: comment.entityId, authorId: comment.authorId };
}
