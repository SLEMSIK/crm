import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  MESSENGER_LIMITS,
  fullName,
  type ChatDetail,
  type ChatMemberRole,
  type ChatUser,
} from '@crm/shared';
import { db } from '../../db';
import {
  chatMembers,
  chats,
  projects,
  type ChatMemberRow,
  type ChatRow,
  type UserRow,
} from '../../db/schema';
import { selectUsers, toUserBrief, type UserWithDepartment } from '../../lib/dto';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { users } from '../../db/schema';
import { registerFileAccess } from '../files';

export interface ChatContext {
  chat: ChatRow;
  member: ChatMemberRow;
}

export const isChatAdmin = (role: ChatMemberRole): boolean => role === 'owner' || role === 'admin';

export function findChat(chatId: string): ChatRow | undefined {
  return db.select().from(chats).where(eq(chats.id, chatId)).get();
}

export function findMember(chatId: string, userId: string): ChatMemberRow | undefined {
  return db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)))
    .get();
}

/**
 * Чат и членство текущего пользователя. Единственная точка проверки доступа к
 * переписке: системная роль admin здесь ничего не даёт.
 */
export function requireMember(user: UserRow, chatId: string): ChatContext {
  const chat = findChat(chatId);
  if (!chat) throw notFound('Чат не найден');
  const member = findMember(chatId, user.id);
  if (!member) throw forbidden('Вы не участник этого чата');
  return { chat, member };
}

export function requireChatAdmin(user: UserRow, chatId: string): ChatContext {
  const context = requireMember(user, chatId);
  if (!isChatAdmin(context.member.role)) {
    throw forbidden('Это может сделать только администратор чата');
  }
  return context;
}

/** Что участник может делать в чате. */
export function chatPermissions(chat: ChatRow, member: ChatMemberRow): ChatDetail['can'] {
  const admin = isChatAdmin(member.role);
  const direct = chat.type === 'direct';
  // Проект в архиве: чат только для чтения, состав не меняется.
  const archived =
    chat.type === 'project' &&
    db.select({ status: projects.status }).from(projects).where(eq(projects.chatId, chat.id)).get()
      ?.status === 'archived';
  return {
    post: !archived && (direct || admin || (chat.type !== 'channel' && chat.whoCanPost === 'all')),
    invite: !archived && !direct && (admin || chat.whoCanInvite === 'all'),
    manage: !direct && admin,
    pin: direct || admin,
    mentionAll: !direct && admin,
    leave: !direct,
    delete: !direct && member.role === 'owner',
  };
}

export function memberIdsOf(chatId: string): string[] {
  return db
    .select({ userId: chatMembers.userId })
    .from(chatMembers)
    .where(eq(chatMembers.chatId, chatId))
    .all()
    .map((row) => row.userId);
}

export function toChatUser(row: UserWithDepartment): ChatUser {
  return {
    ...toUserBrief(row),
    position: row.position,
    departmentName: row.departmentName,
    status: row.status,
  };
}

/** Пользователи по id — с должностью, отделом и статусом. */
export function loadChatUsers(ids: readonly string[]): Map<string, UserWithDepartment> {
  const unique = [...new Set(ids)];
  const result = new Map<string, UserWithDepartment>();
  // SQLite ограничивает число параметров в одном запросе.
  for (let index = 0; index < unique.length; index += 500) {
    const rows = selectUsers()
      .where(inArray(users.id, unique.slice(index, index + 500)))
      .all();
    for (const row of rows) result.set(row.id, row);
  }
  return result;
}

/** Название чата так, как его видит пользователь: у личного — имя собеседника. */
export function chatTitleFor(chat: ChatRow, viewerId: string): string {
  if (chat.type !== 'direct') return chat.title;
  const peerId = directPeerId(chat, viewerId);
  if (!peerId) return 'Избранное';
  const peer = db.select().from(users).where(eq(users.id, peerId)).get();
  return peer ? fullName(peer) : 'Личный чат';
}

export const directKeyOf = (a: string, b: string): string => [a, b].sort().join(':');

/** Собеседник личного чата; null — чат с самим собой. */
export function directPeerId(chat: ChatRow, viewerId: string): string | null {
  const [first, second] = (chat.directKey ?? '').split(':');
  if (!first || !second || first === second) return null;
  return first === viewerId ? second : first;
}

// ───── Ограничение частоты отправки ─────

const sentAt = new Map<string, number[]>();

/** Не больше N сообщений в минуту от одного пользователя. */
export function assertSendRate(userId: string, count = 1, now = Date.now()): void {
  const recent = (sentAt.get(userId) ?? []).filter((time) => now - time < 60_000);
  if (recent.length + count > MESSENGER_LIMITS.messagesPerMinute) {
    sentAt.set(userId, recent);
    throw new AppError(
      429,
      'too_many_requests',
      'Слишком много сообщений. Подождите немного и попробуйте снова',
    );
  }
  for (let index = 0; index < count; index += 1) recent.push(now);
  sentAt.set(userId, recent);
}

/** Для тестов: сбрасывает счётчики отправки. */
export function resetSendRate(): void {
  sentAt.clear();
}

// ───── Файлы переписки ─────

/**
 * Вложение доступно участникам любого чата, где есть сообщение с этим файлом
 * (после пересылки таких чатов несколько). Удаляются файлы только вместе с сообщением.
 */
registerFileAccess(
  'chat_file',
  (user, fileId, level) =>
    level === 'read' &&
    db.get<{ found: number }>(sql`SELECT 1 AS found FROM message_files mf
      JOIN messages g ON g.id = mf.message_id AND g.deleted_at IS NULL
      JOIN chat_members m ON m.chat_id = mf.chat_id AND m.user_id = ${user.id}
      WHERE mf.file_id = ${fileId} LIMIT 1`) !== undefined,
  true,
);

/** Аватар чата виден участникам, а у открытого канала — всем сотрудникам (каталог). */
registerFileAccess(
  'chat_avatar',
  (user, chatId, level) => {
    if (level !== 'read') return false;
    const chat = findChat(chatId);
    if (!chat) return false;
    return (chat.type === 'channel' && chat.isPublic) || findMember(chatId, user.id) !== undefined;
  },
  true,
);
