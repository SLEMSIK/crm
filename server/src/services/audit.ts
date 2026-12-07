import type { Request } from 'express';
import type { AuditAction, AuditEntity } from '@crm/shared';
import { db } from '../db';
import { auditLogs, type AuditChanges } from '../db/schema';
import { logger } from '../lib/logger';

export interface AuditEntry {
  /** Запрос: из него берутся автор действия и IP. */
  req?: Request;
  /** Автор, если его нельзя взять из запроса (вход, регистрация, cron). */
  actorId?: string | null;
  action: AuditAction;
  entityType: AuditEntity;
  entityId?: string | null;
  summary: string;
  changes?: AuditChanges | null;
}

/** Текст для поиска по журналу: описание и значения «было → стало» в нижнем регистре. */
export function buildAuditSearch(summary: string, changes: AuditChanges | null): string {
  const values = changes
    ? Object.entries(changes).flatMap(([field, change]) => [field, change.from, change.to])
    : [];
  const text = [summary, ...values]
    .map((value) => (typeof value === 'string' ? value : JSON.stringify(value ?? '')))
    .join(' ');
  return text.toLowerCase().slice(0, 4000);
}

export type { AuditAction, AuditEntity };

/**
 * Единая точка записи в журнал действий. Ошибка записи не должна ломать
 * основное действие, поэтому она только логируется.
 */
export function audit(entry: AuditEntry): void {
  try {
    const changes = entry.changes && Object.keys(entry.changes).length > 0 ? entry.changes : null;
    db.insert(auditLogs)
      .values({
        actorId: entry.actorId ?? entry.req?.auth?.user.id ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        summary: entry.summary,
        changes,
        ip: entry.req?.ip ?? null,
        searchText: buildAuditSearch(entry.summary, changes),
      })
      .run();
  } catch (error) {
    logger.error(
      { err: error, entry: { ...entry, req: undefined } },
      'Не удалось записать в журнал',
    );
  }
}

/** Сравнивает объекты по списку полей и возвращает изменения «было → стало». */
export function diffChanges<T extends object>(
  before: T,
  after: Partial<T>,
  fields: readonly (keyof T & string)[],
): AuditChanges {
  const changes: AuditChanges = {};
  for (const field of fields) {
    if (!(field in after)) continue;
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[field] = { from, to };
  }
  return changes;
}
