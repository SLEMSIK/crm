import ExcelJS from 'exceljs';
import { and, asc, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  fullName,
  moscowParts,
  type AuditAction,
  type AuditEntity,
  type AuditListQuery,
  type AuditLogDto,
  type Paginated,
} from '@crm/shared';
import { db } from '../db';
import { auditLogs, users, type UserRow } from '../db/schema';
import { likePattern, toUserBrief } from '../lib/dto';
import { buildAuditSearch } from './audit';
import { getSettings } from './settings';

type AuditLogRow = typeof auditLogs.$inferSelect;

const DAY_MS = 86_400_000;

/** Страница объекта в клиенте; null — открыть нечего. */
function linkOf(row: AuditLogRow): string | null {
  if (row.action === 'delete') return null;
  switch (row.entityType as AuditEntity) {
    case 'task':
      return row.entityId ? `/tasks/${row.entityId}` : null;
    case 'payment':
      return row.entityId ? `/payments?request=${row.entityId}` : null;
    case 'counterparty':
      return row.entityId ? `/counterparties/${row.entityId}` : null;
    case 'event':
      return row.entityId ? `/calendar?event=${row.entityId}` : null;
    case 'user':
    case 'invite':
      return '/settings/users';
    case 'department':
      return '/settings/departments';
    case 'settings':
      return row.entityId ? `/settings/${row.entityId}` : '/settings';
    default:
      return null;
  }
}

function toDto(row: AuditLogRow, actor: UserRow | null): AuditLogDto {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actor: actor ? toUserBrief(actor) : null,
    action: row.action as AuditAction,
    entityType: row.entityType as AuditEntity,
    entityId: row.entityId,
    link: linkOf(row),
    summary: row.summary,
    changes: row.changes ?? null,
    ip: row.ip,
  };
}

function conditions(query: AuditListQuery) {
  const pattern = query.search ? likePattern(query.search) : null;
  return and(
    query.actorId ? eq(auditLogs.actorId, query.actorId) : undefined,
    query.entityType ? eq(auditLogs.entityType, query.entityType) : undefined,
    query.action ? eq(auditLogs.action, query.action) : undefined,
    query.from ? gte(auditLogs.createdAt, new Date(query.from)) : undefined,
    query.to ? lte(auditLogs.createdAt, new Date(query.to)) : undefined,
    pattern
      ? sql`(${auditLogs.searchText} LIKE ${pattern} ESCAPE '\\'
             OR ${auditLogs.ip} LIKE ${pattern} ESCAPE '\\'
             OR ${users.searchText} LIKE ${pattern} ESCAPE '\\')`
      : undefined,
  );
}

const select = (query: AuditListQuery) =>
  db
    .select({ log: auditLogs, actor: users })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.actorId, users.id))
    .where(conditions(query))
    .orderBy(
      query.order === 'asc' ? asc(auditLogs.createdAt) : desc(auditLogs.createdAt),
      desc(auditLogs.id),
    );

export function listAuditLogs(query: AuditListQuery): Paginated<AuditLogDto> {
  const total =
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(conditions(query))
      .get()?.value ?? 0;
  const rows = select(query)
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();
  return {
    items: rows.map((row) => toDto(row.log, row.actor)),
    total,
    page: query.page,
    limit: query.limit,
  };
}

const pad = (value: number) => String(value).padStart(2, '0');
function showDateTime(date: Date): string {
  const p = moscowParts(date);
  return `${pad(p.day)}.${pad(p.month)}.${p.year} ${pad(p.hours)}:${pad(p.minutes)}`;
}
const showValue = (value: unknown): string =>
  value === null || value === undefined || value === ''
    ? '—'
    : typeof value === 'string'
      ? value
      : JSON.stringify(value);

/** Текущая выборка журнала в виде книги Excel (не больше max строк). */
export async function exportAuditLogs(query: AuditListQuery, max = 20_000): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Журнал действий');
  sheet.columns = [
    { header: 'Дата и время', key: 'at', width: 18 },
    { header: 'Пользователь', key: 'actor', width: 30 },
    { header: 'Действие', key: 'action', width: 26 },
    { header: 'Тип объекта', key: 'entity', width: 20 },
    { header: 'Объект', key: 'summary', width: 60 },
    { header: 'Подробности', key: 'changes', width: 70 },
    { header: 'IP-адрес', key: 'ip', width: 16 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (const { log, actor } of select(query).limit(max).all()) {
    sheet.addRow({
      at: showDateTime(log.createdAt),
      actor: actor ? fullName(actor) : '—',
      action: AUDIT_ACTION_LABELS[log.action as AuditAction] ?? log.action,
      entity: AUDIT_ENTITY_LABELS[log.entityType as AuditEntity] ?? log.entityType,
      summary: log.summary,
      changes: log.changes
        ? Object.entries(log.changes)
            .map(([field, c]) => `${field}: ${showValue(c.from)} → ${showValue(c.to)}`)
            .join('\n')
        : '',
      ip: log.ip ?? '',
    });
  }
  sheet.getColumn('changes').alignment = { wrapText: true, vertical: 'top' };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/** Удаляет записи старше срока хранения из настроек. Возвращает число удалённых. */
export function purgeAuditLogs(now = new Date()): number {
  const before = new Date(now.getTime() - getSettings().audit.retentionDays * DAY_MS);
  return db.delete(auditLogs).where(lt(auditLogs.createdAt, before)).run().changes;
}

/** Заполняет текст поиска у записей, созданных до появления поиска по журналу. */
export function backfillAuditSearch(): void {
  const rows = db.select().from(auditLogs).where(eq(auditLogs.searchText, '')).all();
  for (const row of rows) {
    db.update(auditLogs)
      .set({ searchText: buildAuditSearch(row.summary, row.changes ?? null) })
      .where(eq(auditLogs.id, row.id))
      .run();
  }
}
