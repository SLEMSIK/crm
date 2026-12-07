import type { Request } from 'express';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import {
  COUNTERPARTY_TYPE_LABELS,
  PAYMENT_STATUSES,
  fromMinor,
  type CounterpartyBrief,
  type CounterpartyDetail,
  type CounterpartyDto,
  type CurrencyTotals,
  type Paginated,
  type PaymentStatus,
} from '@crm/shared';
import type { z } from 'zod';
import type { counterpartyListQuerySchema, counterpartySchema } from '@crm/shared';
import { db } from '../db';
import {
  counterparties,
  paymentRequests,
  users,
  type CounterpartyRow,
  type UserRow,
} from '../db/schema';
import { likePattern, toUserBrief } from '../lib/dto';
import { conflict, forbidden, notFound } from '../lib/errors';
import { audit, diffChanges } from './audit';
import { buildPaymentSearch, paymentVisibilitySql } from './payments/access';

type CounterpartyData = z.output<typeof counterpartySchema>;
type ListQuery = z.output<typeof counterpartyListQuerySchema>;
type Stats = Record<PaymentStatus, { count: number; totals: CurrencyTotals }>;

const emptyStats = (): Stats =>
  Object.fromEntries(PAYMENT_STATUSES.map((status) => [status, { count: 0, totals: {} }])) as Stats;

/** Количество и суммы заявок по статусам — только по заявкам, видимым пользователю. */
function statsFor(user: UserRow, ids: string[]): Map<string, Stats> {
  const result = new Map<string, Stats>();
  if (ids.length === 0) return result;
  const rows = db
    .select({
      counterpartyId: paymentRequests.counterpartyId,
      status: paymentRequests.status,
      currency: paymentRequests.currency,
      count: sql<number>`count(*)`,
      total: sql<number>`sum(${paymentRequests.total})`,
    })
    .from(paymentRequests)
    .where(
      and(
        isNull(paymentRequests.deletedAt),
        inArray(paymentRequests.counterpartyId, ids),
        paymentVisibilitySql(user),
      ),
    )
    .groupBy(paymentRequests.counterpartyId, paymentRequests.status, paymentRequests.currency)
    .all();
  for (const row of rows) {
    if (!row.counterpartyId) continue;
    const stats = result.get(row.counterpartyId) ?? emptyStats();
    const bucket = stats[row.status];
    bucket.count += row.count;
    bucket.totals[row.currency] = (bucket.totals[row.currency] ?? 0) + fromMinor(row.total);
    result.set(row.counterpartyId, stats);
  }
  return result;
}

function toDto(
  row: CounterpartyRow,
  creator: UserRow | null,
  stats: Stats,
  user: UserRow,
): CounterpartyDetail {
  return {
    id: row.id,
    name: row.name,
    inn: row.inn ?? '',
    archived: row.archived,
    type: row.type,
    kpp: row.kpp,
    ogrn: row.ogrn,
    address: row.address,
    contactPerson: row.contactPerson,
    phone: row.phone,
    email: row.email,
    bik: row.bik,
    bankName: row.bankName,
    account: row.account,
    corrAccount: row.corrAccount,
    comment: row.comment,
    createdBy: creator ? toUserBrief(creator) : null,
    createdAt: row.createdAt.toISOString(),
    paymentsCount: PAYMENT_STATUSES.reduce((sum, status) => sum + stats[status].count, 0),
    paidTotals: stats.done.totals,
    canArchive: user.role === 'admin' || user.role === 'manager',
    canDelete: user.role === 'admin',
    stats,
  };
}

export const toCounterpartyBrief = (row: CounterpartyRow): CounterpartyBrief => ({
  id: row.id,
  name: row.name,
  inn: row.inn ?? '',
  archived: row.archived,
});

const SORT = {
  name: counterparties.name,
  inn: counterparties.inn,
  type: counterparties.type,
  createdAt: counterparties.createdAt,
} as const;

export function listCounterparties(user: UserRow, query: ListQuery): Paginated<CounterpartyDto> {
  const where = and(
    query.archived ? undefined : eq(counterparties.archived, false),
    query.search
      ? sql`${counterparties.searchText} LIKE ${likePattern(query.search)} ESCAPE '\\'`
      : undefined,
  );
  const total = db
    .select({ count: sql<number>`count(*)` })
    .from(counterparties)
    .where(where)
    .get();
  const direction = query.order === 'desc' ? desc : asc;
  const rows = db
    .select({ row: counterparties, creator: users })
    .from(counterparties)
    .leftJoin(users, eq(counterparties.createdById, users.id))
    .where(where)
    .orderBy(direction(SORT[query.sort]), asc(counterparties.name))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();
  const stats = statsFor(
    user,
    rows.map((item) => item.row.id),
  );
  return {
    items: rows.map(({ row, creator }) =>
      toDto(row, creator, stats.get(row.id) ?? emptyStats(), user),
    ),
    total: total?.count ?? 0,
    page: query.page,
    limit: query.limit,
  };
}

export function findCounterparty(id: string): CounterpartyRow {
  const row = db.select().from(counterparties).where(eq(counterparties.id, id)).get();
  if (!row) throw notFound('Контрагент не найден');
  return row;
}

export function getCounterparty(user: UserRow, id: string): CounterpartyDetail {
  const row = findCounterparty(id);
  const creator = row.createdById
    ? (db.select().from(users).where(eq(users.id, row.createdById)).get() ?? null)
    : null;
  return toDto(row, creator, statsFor(user, [id]).get(id) ?? emptyStats(), user);
}

export function findCounterpartyByInn(inn: string): CounterpartyBrief | null {
  const row = db.select().from(counterparties).where(eq(counterparties.inn, inn)).get();
  return row ? toCounterpartyBrief(row) : null;
}

function assertInnFree(inn: string, exceptId?: string): void {
  if (!inn) return;
  const taken = db
    .select({ id: counterparties.id, name: counterparties.name })
    .from(counterparties)
    .where(and(eq(counterparties.inn, inn), exceptId ? ne(counterparties.id, exceptId) : undefined))
    .get();
  if (taken) {
    throw conflict('Контрагент с таким ИНН уже есть', {
      inn: `Уже есть в справочнике: ${taken.name}`,
    });
  }
}

const columnsOf = (input: CounterpartyData) => ({
  ...input,
  inn: input.inn || null,
  searchText: `${input.name} ${input.inn}`.toLowerCase(),
});

export function createCounterparty(user: UserRow, input: CounterpartyData, req?: Request): string {
  assertInnFree(input.inn);
  const row = db
    .insert(counterparties)
    .values({ ...columnsOf(input), createdById: user.id })
    .returning()
    .get();
  audit({
    req,
    actorId: user.id,
    action: 'create',
    entityType: 'counterparty',
    entityId: row.id,
    summary: `Создан контрагент «${row.name}» (${COUNTERPARTY_TYPE_LABELS[row.type]})`,
  });
  return row.id;
}

const TRACKED = [
  'name',
  'type',
  'inn',
  'kpp',
  'ogrn',
  'address',
  'contactPerson',
  'phone',
  'email',
  'bik',
  'bankName',
  'account',
  'corrAccount',
  'comment',
] as const;

export function updateCounterparty(
  user: UserRow,
  id: string,
  input: CounterpartyData,
  req?: Request,
): void {
  const before = findCounterparty(id);
  assertInnFree(input.inn, id);
  const columns = columnsOf(input);
  db.update(counterparties)
    .set({ ...columns, updatedAt: new Date() })
    .where(eq(counterparties.id, id))
    .run();

  if (before.name !== input.name || (before.inn ?? '') !== input.inn) {
    // Название и ИНН входят в строку поиска заявок.
    const linked = db
      .select()
      .from(paymentRequests)
      .where(eq(paymentRequests.counterpartyId, id))
      .all();
    for (const payment of linked) {
      db.update(paymentRequests)
        .set({
          searchText: buildPaymentSearch(payment.seq, input.name, input.inn, payment.comment),
        })
        .where(eq(paymentRequests.id, payment.id))
        .run();
    }
  }

  audit({
    req,
    actorId: user.id,
    action: 'update',
    entityType: 'counterparty',
    entityId: id,
    summary: `Изменён контрагент «${input.name}»`,
    changes: diffChanges(before, columns, TRACKED),
  });
}

export function archiveCounterparty(
  user: UserRow,
  id: string,
  archived: boolean,
  req?: Request,
): void {
  if (user.role !== 'admin' && user.role !== 'manager') {
    throw forbidden('Архивировать контрагентов могут менеджер и администратор');
  }
  const row = findCounterparty(id);
  db.update(counterparties)
    .set({ archived, updatedAt: new Date() })
    .where(eq(counterparties.id, id))
    .run();
  audit({
    req,
    actorId: user.id,
    action: 'update',
    entityType: 'counterparty',
    entityId: id,
    summary: archived
      ? `Контрагент «${row.name}» отправлен в архив`
      : `Контрагент «${row.name}» возвращён из архива`,
  });
}

export function deleteCounterparty(user: UserRow, id: string, req?: Request): void {
  if (user.role !== 'admin') throw forbidden('Удалять контрагентов может только администратор');
  const row = findCounterparty(id);
  const used = db
    .select({ count: sql<number>`count(*)` })
    .from(paymentRequests)
    .where(eq(paymentRequests.counterpartyId, id))
    .get();
  if ((used?.count ?? 0) > 0) {
    throw conflict('У контрагента есть заявки на оплату — его можно только отправить в архив');
  }
  db.delete(counterparties).where(eq(counterparties.id, id)).run();
  audit({
    req,
    actorId: user.id,
    action: 'delete',
    entityType: 'counterparty',
    entityId: id,
    summary: `Удалён контрагент «${row.name}»`,
  });
}
