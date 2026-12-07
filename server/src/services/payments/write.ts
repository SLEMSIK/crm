import type { Request } from 'express';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  CLOSING_DOC_TYPE_LABELS,
  PAYMENT_STATUS_LABELS,
  VAT_MODE_LABELS,
  computeVat,
  formatMoney,
  formatPaymentNumber,
  fromMinor,
  startOfMoscowDay,
  toMinor,
  type ClosingDocType,
  type PaymentAction,
} from '@crm/shared';
import type { z } from 'zod';
import type {
  createPaymentSchema,
  paymentStatusChangeSchema,
  updatePaymentSchema,
} from '@crm/shared';
import { db } from '../../db';
import {
  files,
  paymentFiles,
  paymentRequests,
  paymentStatusHistory,
  type AuditChanges,
  type CounterpartyRow,
  type FileRow,
  type PaymentRow,
  type UserRow,
} from '../../db/schema';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { audit } from '../audit';
import { getSettings } from '../settings';
import { formatEventTime } from '../calendar/write';
import { findCounterparty } from '../counterparties';
import { deleteFile, findFile } from '../files';
import {
  adminIds,
  newRequestRecipientIds,
  broadcastPayment,
  buildPaymentSearch,
  getPaymentPermissions,
  notifyPayment,
} from './access';
import { loadPayment } from './read';

type CreateData = z.output<typeof createPaymentSchema>;
type UpdateData = z.output<typeof updatePaymentSchema>;
type StatusData = z.output<typeof paymentStatusChangeSchema>;

const dateOnly = (value: string | null | undefined): Date | null =>
  value ? startOfMoscowDay(new Date(value)) : null;
const showDate = (value: Date | null) => (value ? formatEventTime(value, true) : '—');

/** Файл, который пользователь только что загрузил и ещё никуда не прикрепил. */
function ownFreshFile(user: UserRow, fileId: string, field: string): FileRow {
  const file = findFile(fileId);
  if (!file || file.uploadedById !== user.id || file.ownerType) {
    throw badRequest('Файл не найден — загрузите его заново', { [field]: 'Файл не найден' });
  }
  return file;
}

function linkFile(
  paymentId: string,
  file: FileRow,
  role: 'invoice' | 'closing',
  docType: ClosingDocType | null,
  userId: string,
): void {
  db.insert(paymentFiles)
    .values({ paymentId, fileId: file.id, role, docType, addedById: userId })
    .run();
  db.update(files)
    .set({ ownerType: 'payment', ownerId: paymentId, kind: 'attachment' })
    .where(eq(files.id, file.id))
    .run();
}

function resolveCounterparty(counterpartyId: string | null): CounterpartyRow | null {
  if (!counterpartyId) return null;
  const counterparty = findCounterparty(counterpartyId);
  if (counterparty.archived) {
    throw badRequest('Контрагент в архиве', { counterpartyId: 'Контрагент в архиве' });
  }
  return counterparty;
}

const describe = (payment: PaymentRow, counterpartyName: string) =>
  `${formatPaymentNumber(payment.seq)} — ${counterpartyName}, ${formatMoney(fromMinor(payment.total), payment.currency)}`;

function displayName(payment: PaymentRow): string {
  if (!payment.counterpartyId) return payment.counterpartyName;
  return findCounterparty(payment.counterpartyId).name;
}

// ───── Создание ─────

/** Валюта и ставка НДС должны быть разрешены в настройках системы. null — не проверять. */
function assertMoneyAllowed(currency: PaymentRow['currency'] | null, vatRate: number | null): void {
  const allowed = getSettings().payments;
  if (currency && !allowed.currencies.includes(currency)) {
    throw badRequest('Эта валюта отключена в настройках', { currency: 'Валюта недоступна' });
  }
  if (vatRate !== null && !allowed.vatRates.includes(vatRate)) {
    throw badRequest('Такой ставки НДС нет в настройках', { vatRate: 'Ставка недоступна' });
  }
}

export function createPayment(actor: UserRow, input: CreateData, req?: Request): string {
  const counterparty = resolveCounterparty(input.counterpartyId);
  const invoice = ownFreshFile(actor, input.invoiceFileId, 'invoiceFileId');
  const closing = input.closingDocs.map((doc) => ({
    file: ownFreshFile(actor, doc.fileId, 'closingDocs'),
    docType: doc.docType,
  }));

  assertMoneyAllowed(input.currency, input.vatMode === 'none' ? null : input.vatRate);
  const amount = toMinor(input.amount);
  const { vat, total } = computeVat(amount, input.vatMode, input.vatRate);
  const name = counterparty?.name ?? input.counterpartyName;
  const now = new Date();

  const payment = db.transaction((tx) => {
    const last = tx
      .select({ seq: sql<number>`coalesce(max(${paymentRequests.seq}), 0)` })
      .from(paymentRequests)
      .get();
    const seq = (last?.seq ?? 0) + 1;
    const row = tx
      .insert(paymentRequests)
      .values({
        seq,
        createdById: actor.id,
        counterpartyId: counterparty?.id ?? null,
        counterpartyName: counterparty ? '' : input.counterpartyName,
        desiredPaymentDate: dateOnly(input.desiredPaymentDate),
        payBefore: dateOnly(input.payBefore),
        amount,
        currency: input.currency,
        vatMode: input.vatMode,
        vatRate: input.vatRate,
        vatAmount: vat,
        total,
        comment: input.comment,
        searchText: buildPaymentSearch(seq, name, counterparty?.inn ?? '', input.comment),
        status: 'approval',
        lastMovedById: actor.id,
        lastMovedAt: now,
        departmentId: actor.departmentId,
        createdAt: now,
      })
      .returning()
      .get();
    tx.insert(paymentStatusHistory)
      .values({ paymentId: row.id, from: null, to: 'approval', byId: actor.id, at: now })
      .run();
    return row;
  });

  linkFile(payment.id, invoice, 'invoice', null, actor.id);
  for (const doc of closing) linkFile(payment.id, doc.file, 'closing', doc.docType, actor.id);

  audit({
    req,
    actorId: actor.id,
    action: 'create',
    entityType: 'payment',
    entityId: payment.id,
    summary: `Создана заявка на оплату ${describe(payment, name)}`,
  });
  notifyPayment({
    type: 'payment_new',
    payment,
    userIds: newRequestRecipientIds(payment.departmentId),
    title: 'Новая заявка на утверждении',
    body: describe(payment, name),
    actorId: actor.id,
  });
  broadcastPayment(payment, 'created');
  return payment.id;
}

// ───── Изменение полей ─────

export async function updatePayment(
  actor: UserRow,
  id: string,
  patch: UpdateData,
  req?: Request,
): Promise<void> {
  const { row } = loadPayment(actor, id);
  if (!getPaymentPermissions(actor, row).canEdit) {
    throw forbidden('Заявку уже нельзя изменить: она прошла утверждение');
  }

  // Контрагент: выбран из справочника — свободный текст очищается, и наоборот.
  let counterpartyId = row.counterpartyId;
  let counterpartyName = row.counterpartyName;
  if (patch.counterpartyId !== undefined) {
    counterpartyId = patch.counterpartyId;
    if (counterpartyId) counterpartyName = '';
  }
  if (patch.counterpartyName !== undefined && !patch.counterpartyId) {
    counterpartyName = patch.counterpartyName;
    if (counterpartyName && patch.counterpartyId === undefined) counterpartyId = null;
  }
  if (!counterpartyId && !counterpartyName) {
    throw badRequest('Укажите контрагента', { counterpartyId: 'Укажите контрагента' });
  }
  const counterparty =
    counterpartyId === row.counterpartyId
      ? counterpartyId
        ? findCounterparty(counterpartyId)
        : null
      : resolveCounterparty(counterpartyId);

  const amount = patch.amount === undefined ? row.amount : toMinor(patch.amount);
  const vatMode = patch.vatMode ?? row.vatMode;
  const vatRate = patch.vatRate ?? row.vatRate;
  const currency = patch.currency ?? row.currency;
  // Уже сохранённые валюта и ставка остаются допустимыми, даже если их убрали из настроек.
  assertMoneyAllowed(
    currency === row.currency ? null : currency,
    vatMode === 'none' || vatRate === row.vatRate ? null : vatRate,
  );
  const { vat, total } = computeVat(amount, vatMode, vatRate);
  const desiredPaymentDate =
    patch.desiredPaymentDate === undefined
      ? row.desiredPaymentDate
      : dateOnly(patch.desiredPaymentDate);
  const payBefore = patch.payBefore === undefined ? row.payBefore : dateOnly(patch.payBefore);
  const comment = patch.comment ?? row.comment;
  const name = counterparty?.name ?? counterpartyName;
  const payBeforeChanged = payBefore?.getTime() !== row.payBefore?.getTime();

  const changes: AuditChanges = {};
  const track = (field: string, from: string, to: string) => {
    if (from !== to) changes[field] = { from, to };
  };
  track('counterparty', displayName(row), name);
  track(
    'amount',
    formatMoney(fromMinor(row.amount), row.currency),
    formatMoney(fromMinor(amount), currency),
  );
  track(
    'vat',
    row.vatMode === 'none'
      ? VAT_MODE_LABELS.none
      : `${VAT_MODE_LABELS[row.vatMode]} ${row.vatRate}%`,
    vatMode === 'none' ? VAT_MODE_LABELS.none : `${VAT_MODE_LABELS[vatMode]} ${vatRate}%`,
  );
  track(
    'total',
    formatMoney(fromMinor(row.total), row.currency),
    formatMoney(fromMinor(total), currency),
  );
  track('desiredPaymentDate', showDate(row.desiredPaymentDate), showDate(desiredPaymentDate));
  track('payBefore', showDate(row.payBefore), showDate(payBefore));
  track('comment', row.comment, comment);

  let oldInvoice: FileRow | undefined;
  if (patch.invoiceFileId) {
    const current = db
      .select({ file: files })
      .from(paymentFiles)
      .innerJoin(files, eq(paymentFiles.fileId, files.id))
      .where(and(eq(paymentFiles.paymentId, id), eq(paymentFiles.role, 'invoice')))
      .get();
    if (current?.file.id !== patch.invoiceFileId) {
      const fresh = ownFreshFile(actor, patch.invoiceFileId, 'invoiceFileId');
      oldInvoice = current?.file;
      if (oldInvoice) {
        db.delete(paymentFiles)
          .where(and(eq(paymentFiles.paymentId, id), eq(paymentFiles.fileId, oldInvoice.id)))
          .run();
      }
      linkFile(id, fresh, 'invoice', null, actor.id);
      changes.invoiceScan = { from: oldInvoice?.originalName ?? '—', to: fresh.originalName };
    }
  }

  db.update(paymentRequests)
    .set({
      counterpartyId,
      counterpartyName,
      desiredPaymentDate,
      payBefore,
      amount,
      currency,
      vatMode,
      vatRate,
      vatAmount: vat,
      total,
      comment,
      searchText: buildPaymentSearch(row.seq, name, counterparty?.inn ?? '', comment),
      updatedAt: new Date(),
      // Срок изменился — напоминания о нём нужно отправить заново.
      ...(payBeforeChanged
        ? { payBeforeSoonNotifiedAt: null, payBeforeOverdueNotifiedAt: null }
        : {}),
    })
    .where(eq(paymentRequests.id, id))
    .run();
  if (oldInvoice) await deleteFile(oldInvoice);

  if (Object.keys(changes).length > 0) {
    audit({
      req,
      actorId: actor.id,
      action: 'update',
      entityType: 'payment',
      entityId: id,
      summary: `Изменена заявка ${formatPaymentNumber(row.seq)}`,
      changes,
    });
  }
  broadcastPayment(row, 'updated');
}

// ───── Перемещение между статусами ─────

const MOVE_NOTICES: Record<
  PaymentAction,
  { type: Parameters<typeof notifyPayment>[0]['type']; title: string }
> = {
  approve: { type: 'payment_approved', title: 'Заявка утверждена и передана на оплату' },
  reject: { type: 'payment_rejected', title: 'Заявка отклонена' },
  complete: { type: 'payment_done', title: 'Заявка оплачена' },
  return: { type: 'payment_returned', title: 'Заявка возвращена на предыдущий шаг' },
  resubmit: { type: 'payment_new', title: 'Заявка отправлена на утверждение повторно' },
};

export function changePaymentStatus(
  actor: UserRow,
  id: string,
  input: StatusData,
  req?: Request,
): void {
  const { row, managerial } = loadPayment(actor, id);
  if (input.to === row.status) return;

  const transition = getPaymentPermissions(actor, row).transitions.find(
    (item) => item.to === input.to,
  );
  if (!transition) {
    throw forbidden(`Нет прав перевести заявку в статус «${PAYMENT_STATUS_LABELS[input.to]}»`);
  }
  if (transition.commentRequired && !input.comment) {
    throw badRequest(
      transition.action === 'reject' ? 'Укажите причину отклонения' : 'Укажите комментарий',
      { comment: 'Обязательное поле' },
    );
  }

  const now = new Date();
  const changes: AuditChanges = {
    status: { from: PAYMENT_STATUS_LABELS[row.status], to: PAYMENT_STATUS_LABELS[input.to] },
  };
  // При утверждении руководитель может скорректировать дату «Оплатить».
  let payBefore = row.payBefore;
  if (transition.action === 'approve' && managerial && input.payBefore !== undefined) {
    payBefore = dateOnly(input.payBefore);
    if (payBefore?.getTime() !== row.payBefore?.getTime()) {
      changes.payBefore = { from: showDate(row.payBefore), to: showDate(payBefore) };
    }
  }

  db.transaction((tx) => {
    tx.update(paymentRequests)
      .set({
        status: input.to,
        lastMovedById: actor.id,
        lastMovedAt: now,
        payBefore,
        updatedAt: now,
        ...(changes.payBefore
          ? { payBeforeSoonNotifiedAt: null, payBeforeOverdueNotifiedAt: null }
          : {}),
      })
      .where(eq(paymentRequests.id, id))
      .run();
    tx.insert(paymentStatusHistory)
      .values({
        paymentId: id,
        from: row.status,
        to: input.to,
        byId: actor.id,
        at: now,
        comment: input.comment,
      })
      .run();
  });

  const name = displayName(row);
  const about = describe(row, name);
  const withComment = input.comment
    ? `${about}. ${transition.action === 'reject' ? 'Причина' : 'Комментарий'}: ${input.comment}`
    : about;
  audit({
    req,
    actorId: actor.id,
    action: 'status_change',
    entityType: 'payment',
    entityId: id,
    summary: `${transition.label}: заявка ${formatPaymentNumber(row.seq)}${input.comment ? ` — ${input.comment}` : ''}`,
    changes,
  });

  const notice = MOVE_NOTICES[transition.action];
  if (transition.action === 'resubmit') {
    notifyPayment({
      ...notice,
      payment: row,
      userIds: newRequestRecipientIds(row.departmentId),
      body: withComment,
      actorId: actor.id,
    });
  } else {
    notifyPayment({
      ...notice,
      payment: row,
      userIds: [row.createdById],
      body: withComment,
      actorId: actor.id,
    });
  }
  if (transition.action === 'approve') {
    notifyPayment({
      type: 'payment_to_pay',
      payment: row,
      userIds: adminIds().filter((userId) => userId !== row.createdById),
      title: 'Заявка утверждена и ждёт оплаты',
      body: about,
      actorId: actor.id,
    });
  }
  broadcastPayment(row, 'moved');
}

// ───── Удаление ─────

export function deletePayment(actor: UserRow, id: string, req?: Request): void {
  const { row } = loadPayment(actor, id);
  if (!getPaymentPermissions(actor, row).canDelete) {
    throw forbidden('Удалить заявку может её создатель до утверждения или администратор');
  }
  db.update(paymentRequests).set({ deletedAt: new Date() }).where(eq(paymentRequests.id, id)).run();
  audit({
    req,
    actorId: actor.id,
    action: 'delete',
    entityType: 'payment',
    entityId: id,
    summary: `Удалена заявка на оплату ${describe(row, displayName(row))}`,
  });
  broadcastPayment(row, 'deleted');
}

// ───── Закрывающие документы ─────

function loadClosingDoc(paymentId: string, fileId: string) {
  const found = db
    .select({ link: paymentFiles, file: files })
    .from(paymentFiles)
    .innerJoin(files, eq(paymentFiles.fileId, files.id))
    .where(
      and(
        eq(paymentFiles.paymentId, paymentId),
        eq(paymentFiles.fileId, fileId),
        eq(paymentFiles.role, 'closing'),
      ),
    )
    .get();
  if (!found) throw notFound('Документ не найден');
  return found;
}

export function addClosingDoc(
  actor: UserRow,
  id: string,
  input: { fileId: string; docType: ClosingDocType },
  req?: Request,
): void {
  const { row } = loadPayment(actor, id);
  if (!getPaymentPermissions(actor, row).canAddDocs) {
    throw forbidden('Добавлять закрывающие документы могут создатель заявки и руководитель');
  }
  const file = ownFreshFile(actor, input.fileId, 'fileId');
  linkFile(id, file, 'closing', input.docType, actor.id);
  audit({
    req,
    actorId: actor.id,
    action: 'attach',
    entityType: 'payment',
    entityId: id,
    summary: `Добавлен документ «${file.originalName}» (${CLOSING_DOC_TYPE_LABELS[input.docType]})`,
  });
  broadcastPayment(row, 'updated');
}

function assertCanChangeDoc(actor: UserRow, payment: PaymentRow, addedById: string | null): void {
  if (!getPaymentPermissions(actor, payment).canEdit && addedById !== actor.id) {
    throw forbidden('Изменить документ может тот, кто его добавил, или руководитель');
  }
}

export function updateClosingDoc(
  actor: UserRow,
  id: string,
  fileId: string,
  docType: ClosingDocType,
  req?: Request,
): void {
  const { row } = loadPayment(actor, id);
  const { link, file } = loadClosingDoc(id, fileId);
  assertCanChangeDoc(actor, row, link.addedById);
  if (link.docType === docType) return;
  db.update(paymentFiles)
    .set({ docType })
    .where(and(eq(paymentFiles.paymentId, id), eq(paymentFiles.fileId, fileId)))
    .run();
  audit({
    req,
    actorId: actor.id,
    action: 'update',
    entityType: 'payment',
    entityId: id,
    summary: `Изменён тип документа «${file.originalName}»`,
    changes: {
      docType: {
        from: CLOSING_DOC_TYPE_LABELS[link.docType ?? 'other'],
        to: CLOSING_DOC_TYPE_LABELS[docType],
      },
    },
  });
  broadcastPayment(row, 'updated');
}

export async function removeClosingDoc(
  actor: UserRow,
  id: string,
  fileId: string,
  req?: Request,
): Promise<void> {
  const { row } = loadPayment(actor, id);
  const { link, file } = loadClosingDoc(id, fileId);
  assertCanChangeDoc(actor, row, link.addedById);
  db.delete(paymentFiles)
    .where(and(eq(paymentFiles.paymentId, id), eq(paymentFiles.fileId, fileId)))
    .run();
  await deleteFile(file);
  audit({
    req,
    actorId: actor.id,
    action: 'detach',
    entityType: 'payment',
    entityId: id,
    summary: `Удалён документ «${file.originalName}»`,
  });
  broadcastPayment(row, 'updated');
}

/** Заявки с датой «Оплатить», по которым ещё не было напоминаний, — для фоновой задачи. */
export function openPaymentsWithDeadline(): PaymentRow[] {
  return db
    .select()
    .from(paymentRequests)
    .where(
      and(
        isNull(paymentRequests.deletedAt),
        sql`${paymentRequests.status} IN ('approval', 'payment')`,
        sql`${paymentRequests.payBefore} IS NOT NULL`,
        sql`(${paymentRequests.payBeforeSoonNotifiedAt} IS NULL
             OR ${paymentRequests.payBeforeOverdueNotifiedAt} IS NULL)`,
      ),
    )
    .all();
}

/** Напоминания о дате «Оплатить»: за день до неё и в день просрочки, с 9:00 по Москве. */
export function notifyPaymentDeadlines(now = new Date()): number {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  let sent = 0;
  for (const payment of openPaymentsWithDeadline()) {
    if (!payment.payBefore) continue;
    const due = payment.payBefore.getTime();
    const recipients = [...adminIds(), payment.createdById];
    const body = `${describe(payment, displayName(payment))} — оплатить до ${showDate(payment.payBefore)}`;

    // Просрочка наступает на следующий день после даты «Оплатить».
    if (!payment.payBeforeOverdueNotifiedAt && now.getTime() >= due + DAY + 9 * HOUR) {
      db.update(paymentRequests)
        .set({
          payBeforeOverdueNotifiedAt: now,
          payBeforeSoonNotifiedAt: payment.payBeforeSoonNotifiedAt ?? now,
        })
        .where(eq(paymentRequests.id, payment.id))
        .run();
      notifyPayment({
        type: 'payment_overdue',
        payment,
        userIds: recipients,
        title: 'Срок оплаты счёта прошёл',
        body,
        actorId: null,
      });
      broadcastPayment(payment, 'updated');
      sent += 1;
    } else if (
      !payment.payBeforeSoonNotifiedAt &&
      now.getTime() >= due - DAY + 9 * HOUR &&
      now.getTime() < due + DAY
    ) {
      db.update(paymentRequests)
        .set({ payBeforeSoonNotifiedAt: now })
        .where(eq(paymentRequests.id, payment.id))
        .run();
      notifyPayment({
        type: 'payment_due_soon',
        payment,
        userIds: recipients,
        title: 'Подходит срок оплаты счёта',
        body,
        actorId: null,
      });
      sent += 1;
    }
  }
  return sent;
}
