import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import {
  NOTIFICATION_TAB_ENTITY,
  SOCKET_EVENTS,
  type NavCountersDto,
  type NotificationPage,
  type NotificationTab,
  type NotificationUnreadCounts,
} from '@crm/shared';
import { db } from '../db';
import { notifications, users, type UserRow } from '../db/schema';
import { notFound } from '../lib/errors';
import { emitToUser } from '../realtime/io';
import { toNotificationDto } from './notify';
import { paymentVisibilitySql } from './payments/access';

const tabCondition = (tab: NotificationTab) =>
  tab === 'all' ? undefined : eq(notifications.entityType, NOTIFICATION_TAB_ENTITY[tab]);

export function listNotifications(
  user: UserRow,
  query: { tab: NotificationTab; unread: boolean; before?: string; limit: number },
): NotificationPage {
  const rows = db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, user.id),
        tabCondition(query.tab),
        query.unread ? isNull(notifications.readAt) : undefined,
        query.before ? lt(notifications.createdAt, new Date(query.before)) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(query.limit + 1)
    .all();

  const page = rows.slice(0, query.limit);
  const actorIds = [...new Set(page.map((row) => row.actorId).filter((id) => id !== null))];
  const actors = new Map(
    actorIds.length
      ? db
          .select()
          .from(users)
          .where(inArray(users.id, actorIds))
          .all()
          .map((row) => [row.id, row])
      : [],
  );
  const last = page.at(-1);
  return {
    items: page.map((row) =>
      toNotificationDto(row, row.actorId ? (actors.get(row.actorId) ?? null) : null),
    ),
    nextBefore: rows.length > query.limit && last ? last.createdAt.toISOString() : null,
  };
}

export function getUnreadCounts(user: UserRow): NotificationUnreadCounts {
  const rows = db
    .select({ entityType: notifications.entityType, value: sql<number>`COUNT(*)` })
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)))
    .groupBy(notifications.entityType)
    .all();
  const of = (entity: string) => rows.find((row) => row.entityType === entity)?.value ?? 0;
  return {
    all: rows.reduce((sum, row) => sum + row.value, 0),
    tasks: of(NOTIFICATION_TAB_ENTITY.tasks),
    payments: of(NOTIFICATION_TAB_ENTITY.payments),
    calendar: of(NOTIFICATION_TAB_ENTITY.calendar),
  };
}

/** Сообщает остальным вкладкам пользователя, что счётчики изменились. */
const touchCounters = (userId: string) => emitToUser(userId, SOCKET_EVENTS.countersChanged, {});

export function markNotificationRead(user: UserRow, id: string): void {
  const row = db
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.userId, user.id)))
    .get();
  if (!row) throw notFound('Уведомление не найдено');
  if (row.readAt) return;
  db.update(notifications).set({ readAt: new Date() }).where(eq(notifications.id, id)).run();
  touchCounters(user.id);
}

export function markAllNotificationsRead(user: UserRow, tab: NotificationTab): void {
  db.update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt), tabCondition(tab)))
    .run();
  touchCounters(user.id);
}

/** Счётчики на пунктах сайдбара. */
export function getNavCounters(user: UserRow): NavCountersDto {
  const now = Date.now();
  const mine = sql`(t.creator_id = ${user.id} OR EXISTS (
    SELECT 1 FROM task_members m WHERE m.task_id = t.id AND m.user_id = ${user.id}
  ))`;
  const overdue =
    db.get<{ value: number }>(sql`
      SELECT COUNT(*) AS value FROM tasks t
      WHERE t.deleted_at IS NULL AND t.status <> 'done' AND t.deadline < ${now}
        AND EXISTS (
          SELECT 1 FROM task_members m
          WHERE m.task_id = t.id AND m.user_id = ${user.id} AND m.role = 'assignee'
        )`)?.value ?? 0;
  const unreadComments =
    db.get<{ value: number }>(sql`
      SELECT COUNT(*) AS value FROM comments c
      JOIN tasks t ON t.id = c.entity_id
      WHERE c.entity_type = 'task' AND c.deleted_at IS NULL AND c.author_id <> ${user.id}
        AND t.deleted_at IS NULL AND ${mine}
        AND c.created_at > COALESCE((
          SELECT r.last_read_at FROM entity_reads r
          WHERE r.entity_type = 'task' AND r.entity_id = t.id AND r.user_id = ${user.id}
        ), 0)`)?.value ?? 0;

  // Заявки, которые ждут действия пользователя: утвердить, оплатить или исправить отклонённую.
  const waiting = [sql`(p.status = 'rejected' AND p.created_by_id = ${user.id})`];
  if (user.role === 'admin') waiting.push(sql`p.status IN ('approval', 'payment')`);
  else if (user.role === 'manager' && user.departmentId) {
    waiting.push(sql`(p.status = 'approval' AND p.department_id = ${user.departmentId})`);
  }
  const visible = paymentVisibilitySql(user, 'p');
  const payments =
    db.get<{ value: number }>(sql`
      SELECT COUNT(*) AS value FROM payment_requests p
      WHERE p.deleted_at IS NULL AND (${sql.join(waiting, sql` OR `)})
        ${visible ? sql`AND ${visible}` : sql``}`)?.value ?? 0;

  return { tasks: overdue + unreadComments, payments };
}
