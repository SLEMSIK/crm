import { and, eq, inArray, isNull } from 'drizzle-orm';
import { SOCKET_EVENTS, notificationCategory, type NotificationDto } from '@crm/shared';
import { db } from '../db';
import { notifications, users, type NotificationRow, type UserRow } from '../db/schema';
import { resolvePrefs, toUserBrief } from '../lib/dto';
import { logger } from '../lib/logger';
import { emitToUser } from '../realtime/io';

export interface NotifyInput {
  /** Получатели. Автор действия (actorId) из списка исключается. */
  userIds: string[];
  type: string;
  title: string;
  body?: string;
  /** Путь в клиенте, куда ведёт уведомление: /tasks/<id>. */
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  actorId?: string | null;
  /**
   * Заголовок для повторов. Если у получателя уже есть непрочитанное уведомление
   * этого типа об этом объекте, новое не создаётся: счётчик растёт, заголовок
   * берётся отсюда («3 новых комментария в задаче»).
   */
  groupTitle?: (count: number) => string;
}

/** «1 комментарий», «3 комментария», «5 комментариев». */
export function plural(count: number, forms: readonly [string, string, string]): string {
  const tens = count % 100;
  const ones = count % 10;
  if (tens >= 11 && tens <= 14) return forms[2];
  if (ones === 1) return forms[0];
  if (ones >= 2 && ones <= 4) return forms[1];
  return forms[2];
}

/** Заголовок сгруппированных уведомлений о комментариях. */
export const commentsGroupTitle =
  (where: string) =>
  (count: number): string =>
    `${count} ${plural(count, ['новый комментарий', 'новых комментария', 'новых комментариев'])} ${where}`;

export function toNotificationDto(row: NotificationRow, actor: UserRow | null): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    entityType: row.entityType,
    entityId: row.entityId,
    actor: actor ? toUserBrief(actor) : null,
    count: row.count,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Единая точка отправки уведомлений: запись в БД + событие Socket.io
 * в комнату каждого получателя. Учитывает личные настройки получателей
 * и собирает повторы в одно уведомление.
 */
export function notify(input: NotifyInput): void {
  const candidates = [...new Set(input.userIds)].filter((id) => id !== input.actorId);
  if (candidates.length === 0) return;

  try {
    const category = notificationCategory(input.type);
    const recipients = db
      .select()
      .from(users)
      .where(and(inArray(users.id, candidates), eq(users.status, 'active')))
      .all()
      .filter((user) => !category || resolvePrefs(user.notificationPrefs).categories[category])
      .map((user) => user.id);
    if (recipients.length === 0) return;

    const actor = input.actorId
      ? (db.select().from(users).where(eq(users.id, input.actorId)).get() ?? null)
      : null;
    const now = new Date();
    const rows: NotificationRow[] = [];
    const fresh: string[] = [];

    for (const userId of recipients) {
      const existing =
        input.groupTitle && input.entityType && input.entityId
          ? db
              .select()
              .from(notifications)
              .where(
                and(
                  eq(notifications.userId, userId),
                  eq(notifications.type, input.type),
                  eq(notifications.entityType, input.entityType),
                  eq(notifications.entityId, input.entityId),
                  isNull(notifications.readAt),
                ),
              )
              .get()
          : undefined;
      if (!existing || !input.groupTitle) {
        fresh.push(userId);
        continue;
      }
      const count = existing.count + 1;
      rows.push(
        db
          .update(notifications)
          .set({
            count,
            title: input.groupTitle(count),
            body: input.body ?? existing.body,
            link: input.link ?? existing.link,
            actorId: input.actorId ?? null,
            createdAt: now,
          })
          .where(eq(notifications.id, existing.id))
          .returning()
          .get(),
      );
    }

    if (fresh.length > 0) {
      rows.push(
        ...db
          .insert(notifications)
          .values(
            fresh.map((userId) => ({
              userId,
              type: input.type,
              title: input.title,
              body: input.body ?? '',
              link: input.link ?? null,
              entityType: input.entityType ?? null,
              entityId: input.entityId ?? null,
              actorId: input.actorId ?? null,
              createdAt: now,
            })),
          )
          .returning()
          .all(),
      );
    }

    for (const row of rows) {
      emitToUser(row.userId, SOCKET_EVENTS.notification, toNotificationDto(row, actor));
    }
  } catch (error) {
    logger.error({ err: error, type: input.type }, 'Не удалось отправить уведомление');
  }
}
