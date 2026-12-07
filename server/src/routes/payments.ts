import { Router, type Request } from 'express';
import {
  closingDocCreateSchema,
  closingDocUpdateSchema,
  commentUpdateSchema,
  counterpartyArchiveSchema,
  counterpartyListQuerySchema,
  counterpartySchema,
  counterpartyUpdateSchema,
  createPaymentSchema,
  idSchema,
  paymentCommentCreateSchema,
  paymentListQuerySchema,
  paymentStatusChangeSchema,
  updatePaymentSchema,
} from '@crm/shared';
import { z } from 'zod';
import { db } from '../db';
import { comments } from '../db/schema';
import { eq } from 'drizzle-orm';
import { parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import {
  archiveCounterparty,
  createCounterparty,
  deleteCounterparty,
  findCounterpartyByInn,
  getCounterparty,
  listCounterparties,
  updateCounterparty,
} from '../services/counterparties';
import { registerFileAccess } from '../services/files';
import {
  createPaymentComment,
  deletePaymentComment,
  listPaymentComments,
  updatePaymentComment,
} from '../services/payments/comments';
import { exportPayments } from '../services/payments/export';
import {
  getPaymentDetail,
  getPaymentHistory,
  getPaymentSummary,
  listPayments,
  loadPayment,
} from '../services/payments/read';
import {
  addClosingDoc,
  changePaymentStatus,
  createPayment,
  deletePayment,
  removeClosingDoc,
  updateClosingDoc,
  updatePayment,
} from '../services/payments/write';

const id = (req: Request, name = 'id') => parse(idSchema, req.params[name]);

// Файлы заявки читают все, кому она видна; удаляются они только через заявку.
registerFileAccess('payment', (user, paymentId, level) => {
  if (level !== 'read') return false;
  try {
    loadPayment(user, paymentId);
    return true;
  } catch {
    return false;
  }
});

/** Заявка, к которой относится комментарий, — для проверки прав на картинки в его тексте. */
export function canReadPaymentComment(
  user: ReturnType<typeof currentUser>,
  commentId: string,
): boolean {
  const comment = db.select().from(comments).where(eq(comments.id, commentId)).get();
  if (!comment || comment.entityType !== 'payment' || comment.deletedAt) return false;
  try {
    loadPayment(user, comment.entityId);
    return true;
  } catch {
    return false;
  }
}

// ───── Контрагенты ─────

export const counterpartiesRouter = Router();

counterpartiesRouter.get('/', (req, res) => {
  res.json(listCounterparties(currentUser(req), parse(counterpartyListQuerySchema, req.query)));
});

counterpartiesRouter.get('/by-inn/:inn', (req, res) => {
  const inn = parse(z.string().regex(/^\d{10}$|^\d{12}$/, 'Некорректный ИНН'), req.params.inn);
  res.json(findCounterpartyByInn(inn));
});

counterpartiesRouter.post('/', (req, res) => {
  const user = currentUser(req);
  const counterpartyId = createCounterparty(user, parse(counterpartySchema, req.body), req);
  res.status(201).json(getCounterparty(user, counterpartyId));
});

counterpartiesRouter.get('/:id', (req, res) => {
  res.json(getCounterparty(currentUser(req), id(req)));
});

counterpartiesRouter.patch('/:id', (req, res) => {
  const user = currentUser(req);
  updateCounterparty(user, id(req), parse(counterpartyUpdateSchema, req.body), req);
  res.json(getCounterparty(user, id(req)));
});

counterpartiesRouter.post('/:id/archive', (req, res) => {
  const user = currentUser(req);
  const { archived } = parse(counterpartyArchiveSchema, req.body);
  archiveCounterparty(user, id(req), archived, req);
  res.json(getCounterparty(user, id(req)));
});

counterpartiesRouter.delete('/:id', (req, res) => {
  deleteCounterparty(currentUser(req), id(req), req);
  res.status(204).end();
});

// ───── Заявки на оплату ─────

export const paymentsRouter = Router();

paymentsRouter.get('/', (req, res) => {
  res.json(listPayments(currentUser(req), parse(paymentListQuerySchema, req.query)));
});

paymentsRouter.get('/summary', (req, res) => {
  res.json(getPaymentSummary(currentUser(req), parse(paymentListQuerySchema, req.query)));
});

paymentsRouter.get('/export', async (req, res) => {
  const buffer = await exportPayments(currentUser(req), parse(paymentListQuerySchema, req.query));
  const name = `Заявки на оплату ${new Date().toISOString().slice(0, 10)}.xlsx`;
  res
    .status(200)
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    })
    .send(buffer);
});

paymentsRouter.post('/', (req, res) => {
  const user = currentUser(req);
  const paymentId = createPayment(user, parse(createPaymentSchema, req.body), req);
  res.status(201).json(getPaymentDetail(user, paymentId));
});

// Комментарии по своему id — до маршрутов с :id заявки.
paymentsRouter.patch('/comments/:commentId', (req, res) => {
  const { body } = parse(commentUpdateSchema, req.body);
  res.json(updatePaymentComment(currentUser(req), id(req, 'commentId'), body, req));
});

paymentsRouter.delete('/comments/:commentId', (req, res) => {
  deletePaymentComment(currentUser(req), id(req, 'commentId'), req);
  res.status(204).end();
});

paymentsRouter.get('/:id', (req, res) => {
  res.json(getPaymentDetail(currentUser(req), id(req)));
});

paymentsRouter.patch('/:id', async (req, res) => {
  const user = currentUser(req);
  await updatePayment(user, id(req), parse(updatePaymentSchema, req.body), req);
  res.json(getPaymentDetail(user, id(req)));
});

paymentsRouter.delete('/:id', (req, res) => {
  deletePayment(currentUser(req), id(req), req);
  res.status(204).end();
});

paymentsRouter.post('/:id/status', (req, res) => {
  const user = currentUser(req);
  changePaymentStatus(user, id(req), parse(paymentStatusChangeSchema, req.body), req);
  res.json(getPaymentDetail(user, id(req)));
});

paymentsRouter.post('/:id/closing-docs', (req, res) => {
  const user = currentUser(req);
  addClosingDoc(user, id(req), parse(closingDocCreateSchema, req.body), req);
  res.status(201).json(getPaymentDetail(user, id(req)));
});

paymentsRouter.patch('/:id/closing-docs/:fileId', (req, res) => {
  const user = currentUser(req);
  const { docType } = parse(closingDocUpdateSchema, req.body);
  updateClosingDoc(user, id(req), id(req, 'fileId'), docType, req);
  res.json(getPaymentDetail(user, id(req)));
});

paymentsRouter.post('/:id/closing-docs/:fileId/delete', async (req, res) => {
  const user = currentUser(req);
  await removeClosingDoc(user, id(req), id(req, 'fileId'), req);
  res.json(getPaymentDetail(user, id(req)));
});

paymentsRouter.get('/:id/history', (req, res) => {
  res.json(getPaymentHistory(currentUser(req), id(req)));
});

paymentsRouter.get('/:id/comments', (req, res) => {
  res.json(listPaymentComments(currentUser(req), id(req)));
});

paymentsRouter.post('/:id/comments', (req, res) => {
  const input = parse(paymentCommentCreateSchema, req.body);
  res.status(201).json(createPaymentComment(currentUser(req), id(req), input, req));
});
