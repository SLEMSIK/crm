import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import {
  DAY_MS,
  PAYMENT_STATUSES,
  formatPaymentNumber,
  fromMinor,
  startOfMoscowDay,
  toMinor,
  type Paginated,
  type PaymentBoardSummary,
  type PaymentDetail,
  type PaymentDocDto,
  type PaymentHistoryEntry,
  type PaymentListItem,
  type PaymentListQuery,
} from '@crm/shared';
import { db } from '../../db';
import {
  auditLogs,
  counterparties,
  departments,
  files,
  paymentFiles,
  paymentRequests,
  paymentStatusHistory,
  users,
  type CounterpartyRow,
  type PaymentRow,
  type UserRow,
} from '../../db/schema';
import { likePattern, toFileDto, toUserBrief } from '../../lib/dto';
import { notFound } from '../../lib/errors';
import { toCounterpartyBrief } from '../counterparties';
import { getPaymentPermissions, isPaymentManager, paymentVisibilitySql } from './access';

const creator = alias(users, 'creator');
const mover = alias(users, 'mover');

interface PaymentRecord {
  row: PaymentRow;
  creator: UserRow;
  mover: UserRow | null;
  counterparty: CounterpartyRow | null;
  departmentName: string | null;
  closingDocsCount: number;
  hasInvoice: number;
  commentsCount: number;
}

const selectPayments = () =>
  db
    .select({
      row: paymentRequests,
      creator,
      mover,
      counterparty: counterparties,
      departmentName: departments.name,
      closingDocsCount: sql<number>`(
        SELECT count(*) FROM payment_files pf
        WHERE pf.payment_id = ${paymentRequests.id} AND pf.role = 'closing'
      )`,
      hasInvoice: sql<number>`EXISTS (
        SELECT 1 FROM payment_files pf
        WHERE pf.payment_id = ${paymentRequests.id} AND pf.role = 'invoice'
      )`,
      commentsCount: sql<number>`(
        SELECT count(*) FROM comments c
        WHERE c.entity_type = 'payment' AND c.entity_id = ${paymentRequests.id}
          AND c.deleted_at IS NULL
      )`,
    })
    .from(paymentRequests)
    .innerJoin(creator, eq(paymentRequests.createdById, creator.id))
    .leftJoin(mover, eq(paymentRequests.lastMovedById, mover.id))
    .leftJoin(counterparties, eq(paymentRequests.counterpartyId, counterparties.id))
    .leftJoin(departments, eq(paymentRequests.departmentId, departments.id));

function toListItem(record: PaymentRecord, user: UserRow): PaymentListItem {
  const { row } = record;
  return {
    id: row.id,
    number: formatPaymentNumber(row.seq),
    createdAt: row.createdAt.toISOString(),
    createdBy: toUserBrief(record.creator),
    counterparty: record.counterparty ? toCounterpartyBrief(record.counterparty) : null,
    counterpartyName: record.counterparty?.name ?? row.counterpartyName,
    desiredPaymentDate: row.desiredPaymentDate?.toISOString() ?? null,
    payBefore: row.payBefore?.toISOString() ?? null,
    amount: fromMinor(row.amount),
    currency: row.currency,
    vatMode: row.vatMode,
    vatRate: row.vatRate,
    vatAmount: fromMinor(row.vatAmount),
    total: fromMinor(row.total),
    status: row.status,
    lastMovedBy: record.mover ? toUserBrief(record.mover) : null,
    lastMovedAt: row.lastMovedAt?.toISOString() ?? null,
    departmentId: row.departmentId,
    departmentName: record.departmentName,
    comment: row.comment,
    hasInvoice: Boolean(record.hasInvoice),
    closingDocsCount: record.closingDocsCount,
    commentsCount: record.commentsCount,
    permissions: getPaymentPermissions(user, row),
  };
}

// ───── Условия отбора ─────

function buildConditions(
  user: UserRow,
  query: PaymentListQuery,
  options: { skipStatus?: boolean; now?: Date } = {},
): SQL | undefined {
  const today = startOfMoscowDay(options.now ?? new Date());
  const conditions: (SQL | undefined)[] = [
    isNull(paymentRequests.deletedAt),
    paymentVisibilitySql(user),
  ];

  if (!options.skipStatus && query.status.length > 0) {
    conditions.push(inArray(paymentRequests.status, query.status));
  }
  if (query.search) {
    conditions.push(
      sql`${paymentRequests.searchText} LIKE ${likePattern(query.search)} ESCAPE '\\'`,
    );
  }
  if (query.counterpartyId)
    conditions.push(eq(paymentRequests.counterpartyId, query.counterpartyId));
  if (query.createdById) conditions.push(eq(paymentRequests.createdById, query.createdById));
  if (query.departmentId) conditions.push(eq(paymentRequests.departmentId, query.departmentId));
  if (query.createdFrom)
    conditions.push(gte(paymentRequests.createdAt, new Date(query.createdFrom)));
  if (query.createdTo) conditions.push(lte(paymentRequests.createdAt, new Date(query.createdTo)));
  if (query.amountFrom !== undefined) {
    conditions.push(gte(paymentRequests.total, toMinor(query.amountFrom)));
  }
  if (query.amountTo !== undefined) {
    conditions.push(lte(paymentRequests.total, toMinor(query.amountTo)));
  }

  if (query.payBefore === 'overdue') {
    conditions.push(
      lt(paymentRequests.payBefore, today),
      notInArray(paymentRequests.status, ['done', 'rejected']),
    );
  } else if (query.payBefore === 'today') {
    conditions.push(eq(paymentRequests.payBefore, today));
  } else if (query.payBefore === 'week') {
    conditions.push(
      gte(paymentRequests.payBefore, today),
      lt(paymentRequests.payBefore, new Date(today.getTime() + 7 * DAY_MS)),
    );
  }

  return and(...conditions);
}

const SORT = {
  number: sql`${paymentRequests.seq}`,
  createdAt: sql`${paymentRequests.createdAt}`,
  counterparty: sql`coalesce(${counterparties.name}, ${paymentRequests.counterpartyName}) COLLATE NOCASE`,
  total: sql`${paymentRequests.total}`,
  // Заявки без даты — в конце при сортировке по возрастанию.
  payBefore: sql`coalesce(${paymentRequests.payBefore}, 9e15)`,
  status: sql`CASE ${paymentRequests.status}
    WHEN 'approval' THEN 0 WHEN 'payment' THEN 1 WHEN 'done' THEN 2 ELSE 3 END`,
  lastMovedAt: sql`${paymentRequests.lastMovedAt}`,
} as const;

// ───── Чтение ─────

function queryPayments(user: UserRow, query: PaymentListQuery, limit: number, offset: number) {
  const direction = query.order === 'asc' ? asc : desc;
  return selectPayments()
    .where(buildConditions(user, query))
    .orderBy(direction(SORT[query.sort]), desc(paymentRequests.seq))
    .limit(limit)
    .offset(offset)
    .all();
}

export function listPayments(user: UserRow, query: PaymentListQuery): Paginated<PaymentListItem> {
  const total = db
    .select({ count: sql<number>`count(*)` })
    .from(paymentRequests)
    .where(buildConditions(user, query))
    .get();
  const rows = queryPayments(user, query, query.limit, (query.page - 1) * query.limit);
  return {
    items: rows.map((record) => toListItem(record, user)),
    total: total?.count ?? 0,
    page: query.page,
    limit: query.limit,
  };
}

/** Вся выборка без пагинации — для экспорта. */
export function listPaymentsForExport(user: UserRow, query: PaymentListQuery, max = 5000) {
  return queryPayments(user, query, max, 0).map((record) => toListItem(record, user));
}

export function getPaymentSummary(user: UserRow, query: PaymentListQuery): PaymentBoardSummary {
  const summary = Object.fromEntries(
    PAYMENT_STATUSES.map((status) => [status, { count: 0, totals: {} }]),
  ) as PaymentBoardSummary;
  const rows = db
    .select({
      status: paymentRequests.status,
      currency: paymentRequests.currency,
      count: sql<number>`count(*)`,
      total: sql<number>`sum(${paymentRequests.total})`,
    })
    .from(paymentRequests)
    .where(buildConditions(user, query, { skipStatus: true }))
    .groupBy(paymentRequests.status, paymentRequests.currency)
    .all();
  for (const row of rows) {
    summary[row.status].count += row.count;
    summary[row.status].totals[row.currency] = fromMinor(row.total);
  }
  return summary;
}

export interface LoadedPayment {
  record: PaymentRecord;
  row: PaymentRow;
  /** admin или менеджер отдела заявки. */
  managerial: boolean;
}

/** Загружает заявку и проверяет, что пользователь её видит. */
export function loadPayment(user: UserRow, id: string): LoadedPayment {
  const record = selectPayments()
    .where(
      and(
        eq(paymentRequests.id, id),
        isNull(paymentRequests.deletedAt),
        paymentVisibilitySql(user),
      ),
    )
    .get();
  if (!record) throw notFound('Заявка не найдена');
  return { record, row: record.row, managerial: isPaymentManager(user, record.row) };
}

export function getPaymentDetail(user: UserRow, id: string): PaymentDetail {
  const { record, row } = loadPayment(user, id);
  const item = toListItem(record, user);

  const attached = db
    .select({ link: paymentFiles, file: files, addedBy: users })
    .from(paymentFiles)
    .innerJoin(files, eq(paymentFiles.fileId, files.id))
    .leftJoin(users, eq(paymentFiles.addedById, users.id))
    .where(eq(paymentFiles.paymentId, id))
    .orderBy(asc(paymentFiles.createdAt))
    .all();

  const invoice = attached.find((entry) => entry.link.role === 'invoice');
  const closingDocs: PaymentDocDto[] = attached
    .filter((entry) => entry.link.role === 'closing')
    .map((entry) => ({
      file: toFileDto(entry.file),
      docType: entry.link.docType ?? 'other',
      addedBy: entry.addedBy ? toUserBrief(entry.addedBy) : null,
      canRemove: item.permissions.canEdit || entry.link.addedById === user.id,
    }));

  const rejection =
    row.status === 'rejected'
      ? db
          .select()
          .from(paymentStatusHistory)
          .where(
            and(eq(paymentStatusHistory.paymentId, id), eq(paymentStatusHistory.to, 'rejected')),
          )
          .orderBy(desc(paymentStatusHistory.at))
          .get()
      : undefined;

  return {
    ...item,
    invoiceScan: invoice ? toFileDto(invoice.file) : null,
    closingDocs,
    rejectionReason: rejection?.comment ?? null,
  };
}

/** Хронология заявки: перемещения между статусами и изменения полей, новые сверху. */
export function getPaymentHistory(user: UserRow, id: string): PaymentHistoryEntry[] {
  loadPayment(user, id);

  const moves: PaymentHistoryEntry[] = db
    .select({ entry: paymentStatusHistory, actor: users })
    .from(paymentStatusHistory)
    .leftJoin(users, eq(paymentStatusHistory.byId, users.id))
    .where(eq(paymentStatusHistory.paymentId, id))
    .all()
    .map(({ entry, actor }) => ({
      id: entry.id,
      kind: 'status',
      actor: actor ? toUserBrief(actor) : null,
      at: entry.at.toISOString(),
      from: entry.from,
      to: entry.to,
      comment: entry.comment,
      summary: '',
      changes: null,
    }));

  // Создание и смены статуса уже есть в истории перемещений.
  const changes: PaymentHistoryEntry[] = db
    .select({ log: auditLogs, actor: users })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(
      and(
        eq(auditLogs.entityType, 'payment'),
        eq(auditLogs.entityId, id),
        notInArray(auditLogs.action, ['create', 'status_change']),
        ne(auditLogs.action, 'comment_create'),
      ),
    )
    .limit(500)
    .all()
    .map(({ log, actor }) => ({
      id: log.id,
      kind: 'change',
      actor: actor ? toUserBrief(actor) : null,
      at: log.createdAt.toISOString(),
      from: null,
      to: null,
      comment: '',
      summary: log.summary,
      changes: log.changes ?? null,
    }));

  return [...moves, ...changes].sort((a, b) => b.at.localeCompare(a.at));
}
