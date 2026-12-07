import type { Request } from 'express';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { formatPaymentNumber, type CommentDto, type RichTextInput } from '@crm/shared';
import { db } from '../../db';
import { comments, paymentWatchers, users, type UserRow } from '../../db/schema';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { cleanRichText, excerpt } from '../../lib/richText';
import { audit } from '../audit';
import { toCommentDto } from '../comments';
import { commentsGroupTitle } from '../notify';
import { activeUserIds, broadcastPayment, notifyPayment, watcherIds } from './access';
import { loadPayment } from './read';

const ENTITY = 'payment';

export function listPaymentComments(user: UserRow, paymentId: string): CommentDto[] {
  loadPayment(user, paymentId);
  const rows = db
    .select({ comment: comments, author: users })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(and(eq(comments.entityType, ENTITY), eq(comments.entityId, paymentId)))
    .orderBy(asc(comments.createdAt))
    .all();

  // Удалённый комментарий остаётся заглушкой, только если на него есть живые ответы.
  const repliedTo = new Set(
    rows
      .filter((row) => !row.comment.deletedAt && row.comment.parentId)
      .map((row) => row.comment.parentId),
  );
  return rows
    .filter((row) => !row.comment.deletedAt || repliedTo.has(row.comment.id))
    .map((row) => toCommentDto(row.comment, row.author, user, [], Date.now()));
}

function getCommentDto(user: UserRow, commentId: string): CommentDto {
  const row = db
    .select({ comment: comments, author: users })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(eq(comments.id, commentId))
    .get();
  if (!row) throw notFound('Комментарий не найден');
  return toCommentDto(row.comment, row.author, user, [], Date.now());
}

export function createPaymentComment(
  user: UserRow,
  paymentId: string,
  input: { body: RichTextInput; parentId?: string | null },
  req?: Request,
): CommentDto {
  const { row: payment } = loadPayment(user, paymentId);
  const body = cleanRichText(input.body);
  if (!body) throw badRequest('Комментарий пуст', { body: 'Введите текст' });
  if (input.parentId) {
    const parent = db.select().from(comments).where(eq(comments.id, input.parentId)).get();
    if (!parent || parent.entityType !== ENTITY || parent.entityId !== paymentId) {
      throw badRequest('Комментарий, на который вы отвечаете, не найден');
    }
  }

  const comment = db
    .insert(comments)
    .values({
      entityType: ENTITY,
      entityId: paymentId,
      authorId: user.id,
      parentId: input.parentId ?? null,
      bodyJson: body.json,
      bodyHtml: body.html,
      bodyText: body.text,
    })
    .returning()
    .get();

  // Упомянутые получают доступ к заявке — иначе они не смогут её открыть.
  const mentioned = activeUserIds(body.mentionIds.filter((id) => id !== user.id));
  const before = watcherIds(paymentId);
  if (mentioned.length > 0) {
    db.insert(paymentWatchers)
      .values(mentioned.map((userId) => ({ paymentId, userId })))
      .onConflictDoNothing()
      .run();
  }

  const number = formatPaymentNumber(payment.seq);
  const summary = excerpt(body.text);
  audit({
    req,
    actorId: user.id,
    action: 'comment_create',
    entityType: 'payment',
    entityId: paymentId,
    summary: `Комментарий к заявке ${number}: ${summary}`,
  });
  notifyPayment({
    type: 'payment_mention',
    payment,
    userIds: mentioned,
    title: 'Вас упомянули в обсуждении заявки',
    body: `${number} — ${summary}`,
    actorId: user.id,
  });
  notifyPayment({
    type: 'payment_comment',
    payment,
    userIds: [payment.createdById, ...before].filter((id) => !mentioned.includes(id)),
    title: 'Новый комментарий в заявке',
    body: `${number} — ${summary}`,
    actorId: user.id,
    groupTitle: commentsGroupTitle('в заявке'),
  });
  broadcastPayment(payment, 'comment');
  return getCommentDto(user, comment.id);
}

function loadOwnComment(user: UserRow, commentId: string, allowAdmin: boolean) {
  const comment = db
    .select()
    .from(comments)
    .where(and(eq(comments.id, commentId), isNull(comments.deletedAt)))
    .get();
  if (!comment || comment.entityType !== ENTITY) throw notFound('Комментарий не найден');
  const { row: payment } = loadPayment(user, comment.entityId);
  const allowed = comment.authorId === user.id || (allowAdmin && user.role === 'admin');
  if (!allowed) throw forbidden('Это не ваш комментарий');
  return { comment, payment };
}

export function updatePaymentComment(
  user: UserRow,
  commentId: string,
  input: RichTextInput,
  req?: Request,
): CommentDto {
  const { comment, payment } = loadOwnComment(user, commentId, false);
  const body = cleanRichText(input);
  if (!body) throw badRequest('Комментарий пуст', { body: 'Введите текст' });
  db.update(comments)
    .set({ bodyJson: body.json, bodyHtml: body.html, bodyText: body.text, editedAt: new Date() })
    .where(eq(comments.id, commentId))
    .run();
  audit({
    req,
    actorId: user.id,
    action: 'comment_update',
    entityType: 'payment',
    entityId: payment.id,
    summary: `Изменён комментарий к заявке ${formatPaymentNumber(payment.seq)}`,
    changes: { text: { from: excerpt(comment.bodyText), to: excerpt(body.text) } },
  });
  broadcastPayment(payment, 'comment');
  return getCommentDto(user, commentId);
}

export function deletePaymentComment(user: UserRow, commentId: string, req?: Request): void {
  const { comment, payment } = loadOwnComment(user, commentId, true);
  db.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, commentId)).run();
  audit({
    req,
    actorId: user.id,
    action: 'comment_delete',
    entityType: 'payment',
    entityId: payment.id,
    summary: `Удалён комментарий к заявке ${formatPaymentNumber(payment.seq)}: ${excerpt(comment.bodyText)}`,
  });
  broadcastPayment(payment, 'comment');
}
