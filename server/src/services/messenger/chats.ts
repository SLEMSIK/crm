import type { Request } from 'express';
import type { z } from 'zod';
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  CHAT_IMAGE_MIMES,
  CHAT_MEMBER_ROLE_LABELS,
  MESSENGER_LIMITS,
  MUTE_FOREVER_MS,
  SOCKET_EVENTS,
  fullName,
  shortName,
  type AdminChatItem,
  type ChannelCatalogItem,
  type ChatChangedEvent,
  type ChatDetail,
  type ChatDto,
  type ChatMemberRole,
  type ChatPeer,
  type ChatStateInput,
  type FolderDto,
  type MessagePreview,
  type MessengerSearchResult,
  type MuteOption,
  type Paginated,
  type RichTextInput,
  type UpdateChatInput,
  type createChatSchema,
  type folderSchema,
} from '@crm/shared';
import { db } from '../../db';
import {
  chatDrafts,
  chatFolderItems,
  chatFolders,
  chatMembers,
  chats,
  projects,
  messages,
  users,
  type ChatMemberRow,
  type ChatRow,
  type UserRow,
} from '../../db/schema';
import { likePattern, toUserBrief, type UserWithDepartment } from '../../lib/dto';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { cleanRichText } from '../../lib/richText';
import { emitToChat, emitToUser, isOnline, joinChatRoom, leaveChatRoom } from '../../realtime/io';
import { audit } from '../audit';
import { attachFile, deleteFile, findFile } from '../files';
import {
  chatPermissions,
  directKeyOf,
  directPeerId,
  findChat,
  findMember,
  isChatAdmin,
  loadChatUsers,
  requireChatAdmin,
  requireMember,
  toChatUser,
} from './access';
import { chatFileIds, dropUnusedFiles, postSystemMessage, previewsOf } from './messages';
import { searchAllMessages } from './search';

type CreateData = z.output<typeof createChatSchema>;
/** Чат проекта создаёт сервис проектов — через API чатов его создать нельзя. */
type ProjectChatData = Omit<CreateData, 'type'> & { type: 'project' };
const CHAT_KIND_LABELS = { group: 'группу', channel: 'канал', project: 'проект' } as const;
type FolderData = z.output<typeof folderSchema>;

const MUTE_MS: Record<Exclude<MuteOption, 'forever'>, number> = {
  '1h': 3_600_000,
  '8h': 8 * 3_600_000,
  '1d': 24 * 3_600_000,
};

export function notifyChat(chatId: string, kind: ChatChangedEvent['kind']): void {
  const event: ChatChangedEvent = { chatId, kind };
  emitToChat(chatId, SOCKET_EVENTS.chatChanged, event);
}

function notifyUser(userId: string, chatId: string, kind: ChatChangedEvent['kind']): void {
  const event: ChatChangedEvent = { chatId, kind };
  emitToUser(userId, SOCKET_EVENTS.chatChanged, event);
}

const namesOf = (rows: UserRow[]): string => rows.map((row) => shortName(row)).join(', ');

// ───── Список чатов ─────

interface ChatListRow {
  chat: ChatRow;
  member: ChatMemberRow;
  membersCount: number;
  unread: number;
  mention: number;
  othersRead: number | null;
}

function selectChats(user: UserRow, chatId?: string): ChatListRow[] {
  return db
    .select({
      chat: chats,
      member: chatMembers,
      membersCount: sql<number>`(SELECT COUNT(*) FROM chat_members x WHERE x.chat_id = ${chats.id})`,
      // Непрочитанные: чужие сообщения основной ленты после отметки прочтения.
      unread: sql<number>`(SELECT COUNT(*) FROM messages g
        WHERE g.chat_id = ${chats.id} AND g.thread_root_id IS NULL
          AND g.seq > ${chatMembers.lastReadSeq} AND g.deleted_at IS NULL AND g.kind <> 'system'
          AND (g.author_id IS NULL OR g.author_id <> ${user.id}))`,
      mention: sql<number>`EXISTS (SELECT 1 FROM message_mentions mm
        WHERE mm.user_id = ${user.id} AND mm.chat_id = ${chats.id}
          AND mm.seq > ${chatMembers.lastReadSeq})`,
      othersRead: sql<number | null>`(SELECT MAX(o.last_read_seq) FROM chat_members o
        WHERE o.chat_id = ${chats.id} AND o.user_id <> ${user.id})`,
    })
    .from(chatMembers)
    .innerJoin(chats, eq(chats.id, chatMembers.chatId))
    .where(
      chatId
        ? and(eq(chatMembers.userId, user.id), eq(chats.id, chatId))
        : eq(chatMembers.userId, user.id),
    )
    .all();
}

function toPeer(row: UserWithDepartment): ChatPeer {
  return {
    ...toChatUser(row),
    phone: row.phone,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
  };
}

function toChatDtos(user: UserRow, rows: ChatListRow[]): ChatDto[] {
  if (rows.length === 0) return [];
  const chatIds = rows.map((row) => row.chat.id);

  const lastIds = rows.flatMap((row) => (row.chat.lastMessageId ? [row.chat.lastMessageId] : []));
  const previews = previewsOf(lastIds);
  const authors = loadChatUsers(
    [...previews.values()].flatMap(({ row }) => (row.authorId ? [row.authorId] : [])),
  );

  const peerIds = rows.flatMap((row) => {
    const peerId = row.chat.type === 'direct' ? directPeerId(row.chat, user.id) : null;
    return peerId ? [peerId] : [];
  });
  const peers = loadChatUsers(peerIds);

  const folderRows = db
    .select({ chatId: chatFolderItems.chatId, folderId: chatFolderItems.folderId })
    .from(chatFolderItems)
    .innerJoin(chatFolders, eq(chatFolders.id, chatFolderItems.folderId))
    .where(and(eq(chatFolders.ownerId, user.id), inArray(chatFolderItems.chatId, chatIds)))
    .all();
  const draftRows = db
    .select({ chatId: chatDrafts.chatId, text: chatDrafts.text })
    .from(chatDrafts)
    .where(and(eq(chatDrafts.userId, user.id), inArray(chatDrafts.chatId, chatIds)))
    .all();

  return rows.map(({ chat, member, membersCount, unread, mention, othersRead }) => {
    const peerId = chat.type === 'direct' ? directPeerId(chat, user.id) : null;
    const peer = peerId ? peers.get(peerId) : undefined;
    const isSelf = chat.type === 'direct' && peerId === null;
    const last = chat.lastMessageId ? previews.get(chat.lastMessageId) : undefined;
    const lastAuthor = last?.row.authorId ? authors.get(last.row.authorId) : undefined;
    const preview: MessagePreview | null = last
      ? {
          id: last.row.id,
          seq: last.row.seq,
          kind: last.row.kind,
          authorId: last.row.authorId,
          authorName: lastAuthor ? shortName(lastAuthor) : '',
          text: last.text,
          createdAt: last.row.createdAt.toISOString(),
          deleted: last.row.deletedAt !== null,
        }
      : null;
    return {
      id: chat.id,
      type: chat.type,
      title: chat.type === 'direct' ? (peer ? fullName(peer) : 'Избранное') : chat.title,
      description: chat.description,
      avatarFileId: chat.type === 'direct' ? (peer?.avatarFileId ?? null) : chat.avatarFileId,
      peer: peer ? toPeer(peer) : null,
      isSelf,
      membersCount,
      myRole: member.role,
      settings: {
        whoCanPost: chat.whoCanPost,
        whoCanInvite: chat.whoCanInvite,
        isPublic: chat.isPublic,
      },
      lastMessage: preview,
      activityAt: (chat.lastMessageAt ?? chat.createdAt).toISOString(),
      unreadCount: unread,
      unreadMention: Boolean(mention),
      markedUnread: member.markedUnread,
      lastReadSeq: member.lastReadSeq,
      othersReadSeq: othersRead ?? 0,
      mutedUntil: member.mutedUntil?.toISOString() ?? null,
      pinned: member.pinnedAt !== null,
      archived: member.archived,
      folderIds: folderRows.filter((row) => row.chatId === chat.id).map((row) => row.folderId),
      draft: draftRows.find((row) => row.chatId === chat.id)?.text || null,
      linkedEntity:
        chat.linkedType && chat.linkedId ? { type: chat.linkedType, id: chat.linkedId } : null,
      createdAt: chat.createdAt.toISOString(),
    };
  });
}

/** Все чаты пользователя. Пустой личный чат виден только тому, кто его открыл. */
export function listChats(user: UserRow): ChatDto[] {
  const rows = selectChats(user).filter(
    ({ chat }) =>
      chat.type !== 'direct' || chat.lastMessageId !== null || chat.createdById === user.id,
  );
  return toChatDtos(user, rows).sort((a, b) => b.activityAt.localeCompare(a.activityAt));
}

export function getChatDto(user: UserRow, chatId: string): ChatDto {
  const [dto] = toChatDtos(user, selectChats(user, chatId));
  if (!dto) {
    if (!findChat(chatId)) throw notFound('Чат не найден');
    throw forbidden('Вы не участник этого чата');
  }
  return dto;
}

export function getChatDetail(user: UserRow, chatId: string): ChatDetail {
  const { chat, member } = requireMember(user, chatId);
  const dto = getChatDto(user, chatId);
  const memberRows = db
    .select()
    .from(chatMembers)
    .where(eq(chatMembers.chatId, chatId))
    .orderBy(asc(chatMembers.joinedAt))
    .all();
  const userMap = loadChatUsers([
    ...memberRows.map((row) => row.userId),
    ...(chat.createdById ? [chat.createdById] : []),
  ]);
  const order: Record<ChatMemberRole, number> = { owner: 0, admin: 1, member: 2, guest: 3 };

  const pinnedCount =
    db
      .select({ value: count() })
      .from(messages)
      .where(and(eq(messages.chatId, chatId), sql`${messages.pinnedAt} IS NOT NULL`))
      .get()?.value ?? 0;

  const peerId = chat.type === 'direct' ? directPeerId(chat, user.id) : null;
  const commonChats = peerId
    ? db
        .select({ id: chats.id, title: chats.title, type: chats.type })
        .from(chats)
        .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
        .where(
          and(
            eq(chatMembers.userId, user.id),
            ne(chats.type, 'direct'),
            sql`EXISTS (SELECT 1 FROM chat_members p
                        WHERE p.chat_id = ${chats.id} AND p.user_id = ${peerId})`,
          ),
        )
        .orderBy(asc(chats.title))
        .limit(50)
        .all()
    : [];

  const draft = db
    .select()
    .from(chatDrafts)
    .where(and(eq(chatDrafts.userId, user.id), eq(chatDrafts.chatId, chatId)))
    .get();
  const creator = chat.createdById ? userMap.get(chat.createdById) : undefined;

  return {
    ...dto,
    members: memberRows
      .flatMap((row) => {
        const memberUser = userMap.get(row.userId);
        if (!memberUser) return [];
        return [
          {
            user: toChatUser(memberUser),
            role: row.role,
            joinedAt: row.joinedAt.toISOString(),
            lastReadSeq: row.lastReadSeq,
            lastReadAt: row.lastReadAt?.toISOString() ?? null,
            online: isOnline(row.userId),
            lastSeenAt: memberUser.lastSeenAt?.toISOString() ?? null,
          },
        ];
      })
      .sort(
        (a, b) =>
          order[a.role] - order[b.role] || fullName(a.user).localeCompare(fullName(b.user), 'ru'),
      ),
    createdBy: creator ? toUserBrief(creator) : null,
    pinnedCount,
    commonChats,
    draftContent: draft?.contentHtml ? { json: draft.contentJson, html: draft.contentHtml } : null,
    can: chatPermissions(chat, member),
  };
}

// ───── Создание ─────

function activeUsers(ids: string[]): UserRow[] {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  return db
    .select()
    .from(users)
    .where(and(inArray(users.id, unique), eq(users.status, 'active')))
    .all();
}

/** Аватар чата: изображение, только что загруженное этим пользователем. */
function claimAvatar(user: UserRow, fileId: string, chatId: string): void {
  const file = findFile(fileId);
  if (!file || file.uploadedById !== user.id || file.ownerType) {
    throw badRequest('Файл аватара не найден', { avatarFileId: 'Загрузите изображение заново' });
  }
  if (!CHAT_IMAGE_MIMES.includes(file.mime)) {
    throw badRequest('Аватар должен быть изображением', {
      avatarFileId: 'Нужен JPG, PNG или WebP',
    });
  }
  attachFile(file.id, 'chat_avatar', chatId);
}

function dropAvatar(fileId: string | null): void {
  const file = fileId ? findFile(fileId) : undefined;
  if (file) void deleteFile(file).catch(() => undefined);
}

export function createChat(
  user: UserRow,
  input: CreateData | ProjectChatData,
  req?: Request,
): ChatDetail {
  const isChannel = input.type === 'channel';
  const invited = activeUsers(input.memberIds).filter((row) => row.id !== user.id);

  const chat = db.transaction((tx) => {
    const created = tx
      .insert(chats)
      .values({
        type: input.type,
        title: input.title,
        description: input.description,
        createdById: user.id,
        whoCanPost: isChannel ? 'admins' : 'all',
        whoCanInvite: isChannel ? 'admins' : input.whoCanInvite,
        isPublic: isChannel && input.isPublic,
        searchText: input.title.toLowerCase(),
      })
      .returning()
      .get();
    tx.insert(chatMembers)
      .values([
        { chatId: created.id, userId: user.id, role: 'owner' as const },
        ...invited.map((row) => ({ chatId: created.id, userId: row.id, role: 'member' as const })),
      ])
      .run();
    return created;
  });

  if (input.avatarFileId) {
    claimAvatar(user, input.avatarFileId, chat.id);
    db.update(chats).set({ avatarFileId: input.avatarFileId }).where(eq(chats.id, chat.id)).run();
  }
  for (const id of [user.id, ...invited.map((row) => row.id)]) joinChatRoom(id, chat.id);

  postSystemMessage(
    chat,
    `${shortName(user)} создал(а) ${CHAT_KIND_LABELS[input.type]} «${chat.title}»`,
    user.id,
  );
  if (invited.length > 0 && !isChannel) {
    postSystemMessage(chat, `${shortName(user)} добавил(а): ${namesOf(invited)}`, user.id);
  }
  notifyChat(chat.id, 'members');
  audit({
    req,
    action: 'create',
    entityType: 'chat',
    entityId: chat.id,
    summary: `Создан ${isChannel ? 'канал' : input.type === 'project' ? 'чат проекта' : 'групповой чат'} «${chat.title}», участников: ${invited.length + 1}`,
  });
  return getChatDetail(user, chat.id);
}

/** Личный чат с пользователем: существующий или новый. Чат с собой — «Избранное». */
export function openDirectChat(user: UserRow, peerId: string): ChatDetail {
  const key = directKeyOf(user.id, peerId);
  let chat = db.select().from(chats).where(eq(chats.directKey, key)).get();
  if (!chat) {
    if (peerId !== user.id && activeUsers([peerId]).length === 0) {
      throw notFound('Сотрудник не найден');
    }
    chat = db.transaction((tx) => {
      const created = tx
        .insert(chats)
        .values({ type: 'direct', createdById: user.id, directKey: key })
        .returning()
        .get();
      const memberIds = [...new Set([user.id, peerId])];
      tx.insert(chatMembers)
        .values(
          memberIds.map((userId) => ({ chatId: created.id, userId, role: 'member' as const })),
        )
        .run();
      return created;
    });
    for (const id of new Set([user.id, peerId])) joinChatRoom(id, chat.id);
  }
  return getChatDetail(user, chat.id);
}

// ───── Настройки чата ─────

export function updateChat(
  user: UserRow,
  chatId: string,
  input: UpdateChatInput,
  req?: Request,
): ChatDetail {
  const { chat } = requireChatAdmin(user, chatId);
  if (chat.type === 'direct') throw badRequest('Личный чат нельзя настроить');

  const patch: Partial<ChatRow> = {};
  const notes: string[] = [];
  if (input.title !== undefined && input.title !== chat.title) {
    patch.title = input.title;
    patch.searchText = input.title.toLowerCase();
    notes.push(`изменил(а) название на «${input.title}»`);
  }
  if (input.description !== undefined && input.description !== chat.description) {
    patch.description = input.description;
    notes.push('изменил(а) описание');
  }
  if (input.avatarFileId !== undefined && input.avatarFileId !== chat.avatarFileId) {
    if (input.avatarFileId) claimAvatar(user, input.avatarFileId, chat.id);
    patch.avatarFileId = input.avatarFileId;
    notes.push(input.avatarFileId ? 'обновил(а) аватар' : 'удалил(а) аватар');
  }
  if (chat.type !== 'channel' && input.whoCanPost && input.whoCanPost !== chat.whoCanPost) {
    patch.whoCanPost = input.whoCanPost;
    notes.push(
      input.whoCanPost === 'admins'
        ? 'разрешил(а) писать только администраторам'
        : 'разрешил(а) писать всем участникам',
    );
  }
  if (input.whoCanInvite && input.whoCanInvite !== chat.whoCanInvite) {
    patch.whoCanInvite = input.whoCanInvite;
    notes.push(
      input.whoCanInvite === 'admins'
        ? 'разрешил(а) приглашать только администраторам'
        : 'разрешил(а) приглашать всем участникам',
    );
  }
  if (chat.type === 'channel' && input.isPublic !== undefined && input.isPublic !== chat.isPublic) {
    patch.isPublic = input.isPublic;
    notes.push(input.isPublic ? 'сделал(а) канал открытым' : 'сделал(а) канал закрытым');
  }

  if (notes.length > 0) {
    db.update(chats).set(patch).where(eq(chats.id, chat.id)).run();
    if (chat.type === 'project' && (patch.title !== undefined || patch.description !== undefined)) {
      // Название и описание проекта и его чата — одно и то же.
      db.update(projects)
        .set({
          ...(patch.title !== undefined ? { name: patch.title } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
        })
        .where(eq(projects.chatId, chat.id))
        .run();
    }
    if (patch.avatarFileId !== undefined) dropAvatar(chat.avatarFileId);
    const fresh = findChat(chat.id) ?? chat;
    for (const note of notes) postSystemMessage(fresh, `${shortName(user)} ${note}`, user.id);
    notifyChat(chat.id, 'updated');
    audit({
      req,
      action: 'update',
      entityType: 'chat',
      entityId: chat.id,
      summary: `Изменены настройки чата «${fresh.title}»: ${notes.join('; ')}`,
    });
  }
  return getChatDetail(user, chatId);
}

function removeChat(chat: ChatRow): void {
  const fileIds = chatFileIds(chat.id);
  const memberIds = db
    .select({ userId: chatMembers.userId })
    .from(chatMembers)
    .where(eq(chatMembers.chatId, chat.id))
    .all()
    .map((row) => row.userId);
  notifyChat(chat.id, 'removed');
  db.run(sql`DELETE FROM messages_fts WHERE rowid IN (
    SELECT seq FROM messages WHERE chat_id = ${chat.id})`);
  db.delete(chats).where(eq(chats.id, chat.id)).run();
  for (const userId of memberIds) leaveChatRoom(userId, chat.id);
  dropUnusedFiles(fileIds);
  dropAvatar(chat.avatarFileId);
}

export function deleteChat(user: UserRow, chatId: string, req?: Request): void {
  const { chat, member } = requireMember(user, chatId);
  if (chat.type === 'direct') throw badRequest('Личный чат удалить нельзя');
  if (member.role !== 'owner') throw forbidden('Удалить чат может только владелец');
  removeChat(chat);
  audit({
    req,
    action: 'delete',
    entityType: 'chat',
    entityId: chat.id,
    summary: `Удалён ${chat.type === 'channel' ? 'канал' : 'чат'} «${chat.title}»`,
  });
}

// ───── Участники ─────

/** Отметка прочтения для нового участника: история видна, но не считается непрочитанной. */
function lastSeqOf(chatId: string): number {
  return (
    db
      .select({ value: sql<number | null>`MAX(${messages.seq})` })
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .get()?.value ?? 0
  );
}

function insertMembers(chat: ChatRow, rows: UserRow[]): void {
  const lastReadSeq = lastSeqOf(chat.id);
  db.insert(chatMembers)
    .values(rows.map((row) => ({ chatId: chat.id, userId: row.id, lastReadSeq })))
    .onConflictDoNothing()
    .run();
  for (const row of rows) joinChatRoom(row.id, chat.id);
}

export function addMembers(
  user: UserRow,
  chatId: string,
  userIds: string[],
  req?: Request,
): ChatDetail {
  const { chat, member } = requireMember(user, chatId);
  if (!chatPermissions(chat, member).invite) {
    throw forbidden('Приглашать в этот чат могут только его администраторы');
  }
  const current = new Set(
    db
      .select({ userId: chatMembers.userId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .all()
      .map((row) => row.userId),
  );
  const added = activeUsers(userIds).filter((row) => !current.has(row.id));
  if (added.length > 0) {
    insertMembers(chat, added);
    postSystemMessage(chat, `${shortName(user)} добавил(а): ${namesOf(added)}`, user.id);
    notifyChat(chat.id, 'members');
    audit({
      req,
      action: 'update',
      entityType: 'chat',
      entityId: chat.id,
      summary: `В чат «${chat.title}» добавлены: ${added.map((row) => fullName(row)).join(', ')}`,
    });
  }
  return getChatDetail(user, chatId);
}

function detachMember(chat: ChatRow, userId: string): void {
  db.delete(chatMembers)
    .where(and(eq(chatMembers.chatId, chat.id), eq(chatMembers.userId, userId)))
    .run();
  db.delete(chatDrafts)
    .where(and(eq(chatDrafts.chatId, chat.id), eq(chatDrafts.userId, userId)))
    .run();
  db.run(sql`DELETE FROM chat_folder_items WHERE chat_id = ${chat.id}
    AND folder_id IN (SELECT id FROM chat_folders WHERE owner_id = ${userId})`);
  // Сначала событие самому участнику, затем его сокеты покидают комнату.
  notifyUser(userId, chat.id, 'removed');
  leaveChatRoom(userId, chat.id);
}

export function removeMember(
  user: UserRow,
  chatId: string,
  targetId: string,
  req?: Request,
): ChatDetail {
  const { chat, member } = requireChatAdmin(user, chatId);
  if (targetId === user.id) throw badRequest('Чтобы выйти из чата, используйте «Покинуть»');
  const target = findMember(chatId, targetId);
  if (!target) throw notFound('Участник не найден');
  if (target.role === 'owner') throw forbidden('Владельца чата удалить нельзя');
  if (target.role === 'admin' && member.role !== 'owner') {
    throw forbidden('Администратора может удалить только владелец');
  }
  detachMember(chat, targetId);
  const removed = db.select().from(users).where(eq(users.id, targetId)).get();
  const name = removed ? shortName(removed) : 'участника';
  postSystemMessage(chat, `${shortName(user)} удалил(а) из чата: ${name}`, user.id);
  notifyChat(chat.id, 'members');
  audit({
    req,
    action: 'update',
    entityType: 'chat',
    entityId: chat.id,
    summary: `Из чата «${chat.title}» удалён участник ${removed ? fullName(removed) : targetId}`,
  });
  return getChatDetail(user, chatId);
}

export function setMemberRole(
  user: UserRow,
  chatId: string,
  targetId: string,
  role: 'admin' | 'member',
  req?: Request,
): ChatDetail {
  const { chat, member } = requireMember(user, chatId);
  if (member.role !== 'owner') throw forbidden('Назначать администраторов может только владелец');
  const target = findMember(chatId, targetId);
  if (!target) throw notFound('Участник не найден');
  if (target.role === 'owner') throw badRequest('Роль владельца меняется передачей владения');
  if (target.role !== role) {
    db.update(chatMembers)
      .set({ role })
      .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, targetId)))
      .run();
    const row = db.select().from(users).where(eq(users.id, targetId)).get();
    const name = row ? shortName(row) : 'участник';
    postSystemMessage(
      chat,
      role === 'admin'
        ? `${shortName(user)} назначил(а) администратором: ${name}`
        : `${shortName(user)} снял(а) права администратора: ${name}`,
      user.id,
    );
    notifyChat(chat.id, 'members');
    audit({
      req,
      action: 'update',
      entityType: 'chat',
      entityId: chat.id,
      summary: `Чат «${chat.title}»: ${row ? fullName(row) : targetId} — ${CHAT_MEMBER_ROLE_LABELS[role].toLowerCase()}`,
    });
  }
  return getChatDetail(user, chatId);
}

function moveOwnership(chat: ChatRow, fromId: string, toId: string): void {
  db.transaction((tx) => {
    tx.update(chatMembers)
      .set({ role: 'admin' })
      .where(and(eq(chatMembers.chatId, chat.id), eq(chatMembers.userId, fromId)))
      .run();
    tx.update(chatMembers)
      .set({ role: 'owner' })
      .where(and(eq(chatMembers.chatId, chat.id), eq(chatMembers.userId, toId)))
      .run();
  });
}

export function transferOwnership(
  user: UserRow,
  chatId: string,
  targetId: string,
  req?: Request,
): ChatDetail {
  const { chat, member } = requireMember(user, chatId);
  if (member.role !== 'owner') throw forbidden('Передать владение может только владелец');
  if (targetId === user.id) throw badRequest('Вы уже владелец этого чата');
  if (!findMember(chatId, targetId)) throw notFound('Участник не найден');
  moveOwnership(chat, user.id, targetId);
  const row = db.select().from(users).where(eq(users.id, targetId)).get();
  postSystemMessage(
    chat,
    `${shortName(user)} передал(а) владение чатом: ${row ? shortName(row) : 'участнику'}`,
    user.id,
  );
  notifyChat(chat.id, 'members');
  audit({
    req,
    action: 'update',
    entityType: 'chat',
    entityId: chat.id,
    summary: `Владение чатом «${chat.title}» передано: ${row ? fullName(row) : targetId}`,
  });
  return getChatDetail(user, chatId);
}

/** Следующий владелец, если прежний ушёл: старший из администраторов, затем из участников. */
function nextOwnerId(chatId: string, exceptId: string): string | null {
  const rows = db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.chatId, chatId), ne(chatMembers.userId, exceptId)))
    .orderBy(asc(chatMembers.joinedAt))
    .all();
  return (rows.find((row) => row.role === 'admin') ?? rows[0])?.userId ?? null;
}

export function leaveChat(user: UserRow, chatId: string, req?: Request): void {
  const { chat, member } = requireMember(user, chatId);
  if (chat.type === 'direct') throw badRequest('Личный чат покинуть нельзя');
  if (member.role === 'owner') {
    const heir = nextOwnerId(chatId, user.id);
    if (!heir) {
      // Последний участник уходит — чат больше никому не нужен.
      removeChat(chat);
      audit({
        req,
        action: 'delete',
        entityType: 'chat',
        entityId: chat.id,
        summary: `Чат «${chat.title}» удалён: его покинул последний участник`,
      });
      return;
    }
    moveOwnership(chat, user.id, heir);
  }
  detachMember(chat, user.id);
  postSystemMessage(chat, `${shortName(user)} покинул(а) чат`, user.id);
  notifyChat(chat.id, 'members');
  audit({
    req,
    action: 'update',
    entityType: 'chat',
    entityId: chat.id,
    summary: `${fullName(user)} покинул(а) чат «${chat.title}»`,
  });
}

/** Вступление в открытый канал. */
export function joinChannel(user: UserRow, chatId: string, req?: Request): ChatDetail {
  const chat = findChat(chatId);
  if (!chat || chat.type !== 'channel' || !chat.isPublic) throw notFound('Канал не найден');
  if (!findMember(chatId, user.id)) {
    insertMembers(chat, [user]);
    notifyChat(chat.id, 'members');
    audit({
      req,
      action: 'update',
      entityType: 'chat',
      entityId: chat.id,
      summary: `${fullName(user)} вступил(а) в канал «${chat.title}»`,
    });
  }
  return getChatDetail(user, chatId);
}

/** Пользователя удалили из системы: он выходит из групп и каналов, личные чаты остаются. */
export function removeUserFromChats(userId: string): void {
  const rows = db
    .select({ chat: chats, member: chatMembers })
    .from(chatMembers)
    .innerJoin(chats, eq(chats.id, chatMembers.chatId))
    .where(and(eq(chatMembers.userId, userId), ne(chats.type, 'direct')))
    .all();
  for (const { chat, member } of rows) {
    if (member.role === 'owner') {
      const heir = nextOwnerId(chat.id, userId);
      if (!heir) {
        removeChat(chat);
        continue;
      }
      moveOwnership(chat, userId, heir);
    }
    detachMember(chat, userId);
    notifyChat(chat.id, 'members');
  }
  db.delete(chatFolders).where(eq(chatFolders.ownerId, userId)).run();
}

// ───── Личное состояние чата ─────

export function setChatState(user: UserRow, chatId: string, input: ChatStateInput): ChatDto {
  requireMember(user, chatId);
  const patch: Partial<ChatMemberRow> = {};
  if (input.pinned !== undefined) patch.pinnedAt = input.pinned ? new Date() : null;
  if (input.archived !== undefined) patch.archived = input.archived;
  if (input.markedUnread !== undefined) patch.markedUnread = input.markedUnread;
  if (input.mute !== undefined) {
    patch.mutedUntil =
      input.mute === null
        ? null
        : new Date(input.mute === 'forever' ? MUTE_FOREVER_MS : Date.now() + MUTE_MS[input.mute]);
  }
  if (Object.keys(patch).length > 0) {
    db.update(chatMembers)
      .set(patch)
      .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, user.id)))
      .run();
    notifyUser(user.id, chatId, 'state');
  }
  return getChatDto(user, chatId);
}

export function saveDraft(user: UserRow, chatId: string, input: RichTextInput | null): void {
  requireMember(user, chatId);
  const cleaned = cleanRichText(input);
  const key = and(eq(chatDrafts.userId, user.id), eq(chatDrafts.chatId, chatId));
  if (!cleaned?.text) {
    const removed = db.delete(chatDrafts).where(key).run();
    if (removed.changes > 0) notifyUser(user.id, chatId, 'state');
    return;
  }
  const values = {
    contentJson: cleaned.json,
    contentHtml: cleaned.html,
    text: cleaned.text.slice(0, 200),
    updatedAt: new Date(),
  };
  db.insert(chatDrafts)
    .values({ userId: user.id, chatId, ...values })
    .onConflictDoUpdate({ target: [chatDrafts.userId, chatDrafts.chatId], set: values })
    .run();
  notifyUser(user.id, chatId, 'state');
}

// ───── Папки ─────

function ownFolder(user: UserRow, folderId: string) {
  const folder = db
    .select()
    .from(chatFolders)
    .where(and(eq(chatFolders.id, folderId), eq(chatFolders.ownerId, user.id)))
    .get();
  if (!folder) throw notFound('Папка не найдена');
  return folder;
}

export function listFolders(user: UserRow): FolderDto[] {
  const folders = db
    .select()
    .from(chatFolders)
    .where(eq(chatFolders.ownerId, user.id))
    .orderBy(asc(chatFolders.position), asc(chatFolders.createdAt))
    .all();
  if (folders.length === 0) return [];
  const items = db
    .select()
    .from(chatFolderItems)
    .where(
      inArray(
        chatFolderItems.folderId,
        folders.map((folder) => folder.id),
      ),
    )
    .all();
  return folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    emoji: folder.emoji,
    position: folder.position,
    chatIds: items.filter((item) => item.folderId === folder.id).map((item) => item.chatId),
  }));
}

/** Оставляет только чаты, в которых пользователь состоит. */
function ownChatIds(user: UserRow, chatIds: string[]): string[] {
  if (chatIds.length === 0) return [];
  return db
    .select({ chatId: chatMembers.chatId })
    .from(chatMembers)
    .where(and(eq(chatMembers.userId, user.id), inArray(chatMembers.chatId, chatIds)))
    .all()
    .map((row) => row.chatId);
}

function folderChanged(user: UserRow): void {
  emitToUser(user.id, SOCKET_EVENTS.chatChanged, { chatId: '', kind: 'state' });
}

export function createFolder(user: UserRow, input: FolderData): FolderDto[] {
  const total =
    db.select({ value: count() }).from(chatFolders).where(eq(chatFolders.ownerId, user.id)).get()
      ?.value ?? 0;
  if (total >= MESSENGER_LIMITS.foldersPerUser) {
    throw badRequest(`Можно создать не больше ${MESSENGER_LIMITS.foldersPerUser} папок`);
  }
  const folder = db
    .insert(chatFolders)
    .values({ ownerId: user.id, name: input.name, emoji: input.emoji, position: total })
    .returning()
    .get();
  const chatIds = ownChatIds(user, input.chatIds ?? []);
  if (chatIds.length > 0) {
    db.insert(chatFolderItems)
      .values(chatIds.map((chatId) => ({ folderId: folder.id, chatId })))
      .run();
  }
  folderChanged(user);
  return listFolders(user);
}

export function updateFolder(user: UserRow, folderId: string, input: FolderData): FolderDto[] {
  const folder = ownFolder(user, folderId);
  db.transaction((tx) => {
    tx.update(chatFolders)
      .set({ name: input.name, emoji: input.emoji })
      .where(eq(chatFolders.id, folder.id))
      .run();
    if (input.chatIds) {
      const chatIds = ownChatIds(user, input.chatIds);
      tx.delete(chatFolderItems).where(eq(chatFolderItems.folderId, folder.id)).run();
      if (chatIds.length > 0) {
        tx.insert(chatFolderItems)
          .values(chatIds.map((chatId) => ({ folderId: folder.id, chatId })))
          .run();
      }
    }
  });
  folderChanged(user);
  return listFolders(user);
}

/** Удаляет папку; сами чаты остаются. */
export function deleteFolder(user: UserRow, folderId: string): FolderDto[] {
  const folder = ownFolder(user, folderId);
  db.delete(chatFolders).where(eq(chatFolders.id, folder.id)).run();
  folderChanged(user);
  return listFolders(user);
}

export function reorderFolders(user: UserRow, ids: string[]): FolderDto[] {
  db.transaction((tx) => {
    ids.forEach((id, position) => {
      tx.update(chatFolders)
        .set({ position })
        .where(and(eq(chatFolders.id, id), eq(chatFolders.ownerId, user.id)))
        .run();
    });
  });
  folderChanged(user);
  return listFolders(user);
}

export function setFolderChat(
  user: UserRow,
  folderId: string,
  chatId: string,
  add: boolean,
): FolderDto[] {
  const folder = ownFolder(user, folderId);
  if (add) {
    requireMember(user, chatId);
    db.insert(chatFolderItems).values({ folderId: folder.id, chatId }).onConflictDoNothing().run();
  } else {
    db.delete(chatFolderItems)
      .where(and(eq(chatFolderItems.folderId, folder.id), eq(chatFolderItems.chatId, chatId)))
      .run();
  }
  folderChanged(user);
  return listFolders(user);
}

// ───── Каталог каналов и поиск ─────

export function listChannels(user: UserRow, search?: string): ChannelCatalogItem[] {
  const conditions = [eq(chats.type, 'channel'), eq(chats.isPublic, true)];
  if (search) conditions.push(sql`${chats.searchText} LIKE ${likePattern(search)} ESCAPE '\\'`);
  return db
    .select({
      chat: chats,
      membersCount: sql<number>`(SELECT COUNT(*) FROM chat_members x WHERE x.chat_id = ${chats.id})`,
      joined: sql<number>`EXISTS (SELECT 1 FROM chat_members x
        WHERE x.chat_id = ${chats.id} AND x.user_id = ${user.id})`,
    })
    .from(chats)
    .where(and(...conditions))
    .orderBy(asc(chats.title))
    .limit(100)
    .all()
    .map(({ chat, membersCount, joined }) => ({
      id: chat.id,
      title: chat.title,
      description: chat.description,
      avatarFileId: chat.avatarFileId,
      membersCount,
      joined: Boolean(joined),
    }));
}

/** Поиск мессенджера: чаты и люди, открытые каналы, сообщения из своих чатов. */
export function searchMessenger(user: UserRow, search: string): MessengerSearchResult {
  const needle = search.toLowerCase();
  const myChats = listChats(user);
  const people = [
    ...loadChatUsers(
      db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.status, 'active'),
            sql`${users.searchText} LIKE ${likePattern(search)} ESCAPE '\\'`,
          ),
        )
        .orderBy(asc(users.lastName), asc(users.firstName))
        .limit(8)
        .all()
        .map((row) => row.id),
    ).values(),
  ];
  return {
    chats: myChats.filter((chat) => chat.title.toLowerCase().includes(needle)).slice(0, 10),
    people: people.map(toChatUser),
    channels: listChannels(user, search)
      .filter((channel) => !channel.joined)
      .slice(0, 10),
    messages: searchAllMessages(user, search),
  };
}

// ───── Администрирование: только список и удаление, без переписки ─────

export function listChatsForAdmin(page: number, limit: number): Paginated<AdminChatItem> {
  const where = ne(chats.type, 'direct');
  const total = db.select({ value: count() }).from(chats).where(where).get()?.value ?? 0;
  const rows = db
    .select({
      chat: chats,
      membersCount: sql<number>`(SELECT COUNT(*) FROM chat_members x WHERE x.chat_id = ${chats.id})`,
      ownerId: sql<string | null>`(SELECT x.user_id FROM chat_members x
        WHERE x.chat_id = ${chats.id} AND x.role = 'owner' LIMIT 1)`,
    })
    .from(chats)
    .where(where)
    .orderBy(desc(chats.createdAt))
    .limit(limit)
    .offset((page - 1) * limit)
    .all();
  const owners = loadChatUsers(rows.flatMap((row) => (row.ownerId ? [row.ownerId] : [])));
  return {
    items: rows.map(({ chat, membersCount, ownerId }) => {
      const owner = ownerId ? owners.get(ownerId) : undefined;
      return {
        id: chat.id,
        type: chat.type,
        title: chat.title,
        owner: owner ? toUserBrief(owner) : null,
        membersCount,
        createdAt: chat.createdAt.toISOString(),
      };
    }),
    total,
    page,
    limit,
  };
}

/** Администратор системы удаляет чат или канал целиком, не читая его. */
export function deleteChatAsAdmin(chatId: string, req?: Request): void {
  const chat = findChat(chatId);
  if (!chat || chat.type === 'direct') throw notFound('Чат не найден');
  removeChat(chat);
  audit({
    req,
    action: 'delete',
    entityType: 'chat',
    entityId: chat.id,
    summary: `Администратор удалил ${chat.type === 'channel' ? 'канал' : 'чат'} «${chat.title}»`,
  });
}

export { isChatAdmin };
