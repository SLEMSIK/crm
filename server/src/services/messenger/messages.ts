import type { z } from 'zod';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import {
  CHAT_IMAGE_MIMES,
  SOCKET_EVENTS,
  VOICE_MIMES,
  fullName,
  messageLink,
  shortName,
  type ChatAttachmentItem,
  type ChatAttachmentPage,
  type ChatMessageEvent,
  type ChatReadEvent,
  type ForwardInput,
  type MessageAttachment,
  type MessageDto,
  type MessageListQuery,
  type MessagePage,
  type MessageReaction,
  type MessageReader,
  type MessageRef,
  type MessengerSync,
  type RichTextInput,
  type attachmentListSchema,
  type sendMessageSchema,
} from '@crm/shared';
import { db } from '../../db';
import {
  chatDrafts,
  chatMembers,
  chats,
  files,
  messageFiles,
  messageMarks,
  messageMentions,
  messageReactions,
  messages,
  users,
  type ChatRow,
  type FileRow,
  type MessageFileRow,
  type MessageRow,
  type UserRow,
} from '../../db/schema';
import { toFileDto, toUserBrief } from '../../lib/dto';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { cleanRichText, excerpt } from '../../lib/richText';
import { emitToChat, emitToUser } from '../../realtime/io';
import { attachFile, deleteFile, findFile } from '../files';
import { notify, plural } from '../notify';
import {
  assertSendRate,
  chatPermissions,
  chatTitleFor,
  isChatAdmin,
  loadChatUsers,
  memberIdsOf,
  requireMember,
  toChatUser,
  type ChatContext,
} from './access';
import { cachedPreview, fetchPreviewLater } from './linkPreview';
import { indexMessage, unindexMessage } from './search';

type SendData = z.output<typeof sendMessageSchema>;
type AttachmentQuery = z.output<typeof attachmentListSchema>;
type FileEntry = MessageFileRow & { file: FileRow };

const MENTION_ALL = /<span\b(?=[^>]*data-type="mention")(?=[^>]*data-id="all")[^>]*>/i;
const HREF = /href="(https?:\/\/[^"]+)"/gi;
const HAS_LINK = /href="https?:\/\//i;
const SYNC_LIMIT = 300;
const MAX_REACTIONS = 20;

// ───── Сборка DTO ─────

function filesOf(messageIds: string[]): Map<string, FileEntry[]> {
  const result = new Map<string, FileEntry[]>();
  if (messageIds.length === 0) return result;
  const rows = db
    .select({ link: messageFiles, file: files })
    .from(messageFiles)
    .innerJoin(files, eq(files.id, messageFiles.fileId))
    .where(inArray(messageFiles.messageId, messageIds))
    .orderBy(asc(messageFiles.position))
    .all();
  for (const row of rows) {
    const list = result.get(row.link.messageId) ?? [];
    list.push({ ...row.link, file: row.file });
    result.set(row.link.messageId, list);
  }
  return result;
}

const toAttachment = (entry: FileEntry): MessageAttachment => ({
  ...toFileDto(entry.file),
  width: entry.width,
  height: entry.height,
  voice: entry.voice,
});

/** Короткий текст сообщения для списка чатов, цитаты и уведомлений. */
export function previewText(row: MessageRow, entries: FileEntry[] = []): string {
  if (row.deletedAt) return 'Сообщение удалено';
  if (row.kind === 'voice') return 'Голосовое сообщение';
  if (row.text) return excerpt(row.text, 140);
  if (entries.length === 0) return '';
  if (entries.every((entry) => entry.kind === 'media')) {
    return entries.length === 1 ? 'Фото' : `${entries.length} фото`;
  }
  if (entries.length === 1) return `Файл: ${entries[0]?.file.originalName ?? ''}`;
  return `${entries.length} ${plural(entries.length, ['файл', 'файла', 'файлов'])}`;
}

/** Краткий текст сообщений по id — для списка чатов. */
export function previewsOf(ids: string[]): Map<string, { row: MessageRow; text: string }> {
  const result = new Map<string, { row: MessageRow; text: string }>();
  if (ids.length === 0) return result;
  const rows = db.select().from(messages).where(inArray(messages.id, ids)).all();
  const fileMap = filesOf(rows.map((row) => row.id));
  for (const row of rows) {
    result.set(row.id, {
      row,
      text: row.kind === 'system' ? row.text : previewText(row, fileMap.get(row.id)),
    });
  }
  return result;
}

/**
 * Сообщения в формате API. viewerId нужен только для отметки «прослушано»:
 * в событиях для всей комнаты он null.
 */
export function buildMessages(rows: MessageRow[], viewerId: string | null): MessageDto[] {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const replyIds = [...new Set(rows.flatMap((row) => (row.replyToId ? [row.replyToId] : [])))];
  const replyRows = replyIds.length
    ? db.select().from(messages).where(inArray(messages.id, replyIds)).all()
    : [];

  const fileMap = filesOf([...ids, ...replyRows.map((row) => row.id)]);

  const threadRoots = rows.filter((row) => row.threadCount > 0).map((row) => row.id);
  const threadAuthors = new Map<string, string[]>();
  if (threadRoots.length > 0) {
    const authors = db
      .select({
        rootId: messages.threadRootId,
        authorId: messages.authorId,
        last: sql<number>`MAX(${messages.seq})`,
      })
      .from(messages)
      .where(and(inArray(messages.threadRootId, threadRoots), isNull(messages.deletedAt)))
      .groupBy(messages.threadRootId, messages.authorId)
      .orderBy(desc(sql`MAX(${messages.seq})`))
      .all();
    for (const row of authors) {
      if (!row.rootId || !row.authorId) continue;
      const list = threadAuthors.get(row.rootId) ?? [];
      if (list.length < 3) list.push(row.authorId);
      threadAuthors.set(row.rootId, list);
    }
  }

  const reactionRows = db
    .select()
    .from(messageReactions)
    .where(inArray(messageReactions.messageId, ids))
    .orderBy(asc(messageReactions.createdAt))
    .all();
  const mentionRows = db
    .select()
    .from(messageMentions)
    .where(inArray(messageMentions.messageId, ids))
    .all();
  const voiceIds = rows.filter((row) => row.kind === 'voice').map((row) => row.id);
  const listenRows = voiceIds.length
    ? db
        .select()
        .from(messageMarks)
        .where(and(inArray(messageMarks.messageId, voiceIds), eq(messageMarks.kind, 'listen')))
        .all()
    : [];

  const userMap = loadChatUsers([
    ...rows.flatMap((row) => (row.authorId ? [row.authorId] : [])),
    ...replyRows.flatMap((row) => (row.authorId ? [row.authorId] : [])),
    ...reactionRows.map((row) => row.userId),
    ...[...threadAuthors.values()].flat(),
  ]);
  const nameOf = (id: string | null): string => {
    const user = id ? userMap.get(id) : undefined;
    return user ? fullName(user) : '';
  };

  const replyMap = new Map<string, MessageRef>();
  for (const row of replyRows) {
    replyMap.set(row.id, {
      id: row.id,
      seq: row.seq,
      kind: row.kind,
      authorId: row.authorId,
      authorName: nameOf(row.authorId),
      text: previewText(row, fileMap.get(row.id)),
      deleted: row.deletedAt !== null,
    });
  }

  const reactionMap = new Map<string, MessageReaction[]>();
  for (const row of reactionRows) {
    const list = reactionMap.get(row.messageId) ?? [];
    let entry = list.find((item) => item.emoji === row.emoji);
    if (!entry) {
      entry = { emoji: row.emoji, users: [] };
      list.push(entry);
    }
    entry.users.push({ id: row.userId, name: nameOf(row.userId) });
    reactionMap.set(row.messageId, list);
  }

  const mentionMap = new Map<string, string[]>();
  for (const row of mentionRows) {
    mentionMap.set(row.messageId, [...(mentionMap.get(row.messageId) ?? []), row.userId]);
  }

  return rows.map((row) => {
    const deleted = row.deletedAt !== null;
    const author = row.authorId ? userMap.get(row.authorId) : undefined;
    const listens = listenRows.filter((mark) => mark.messageId === row.id);
    const listened =
      viewerId === null
        ? false
        : row.authorId === viewerId
          ? listens.some((mark) => mark.userId !== viewerId)
          : listens.some((mark) => mark.userId === viewerId);
    return {
      id: row.id,
      chatId: row.chatId,
      seq: row.seq,
      clientId: row.clientId,
      kind: row.kind,
      author: author ? toChatUser(author) : null,
      content:
        deleted || !row.contentHtml ? null : { json: row.contentJson, html: row.contentHtml },
      text: deleted ? '' : row.text,
      attachments: deleted ? [] : (fileMap.get(row.id) ?? []).map(toAttachment),
      replyTo: row.replyToId ? (replyMap.get(row.replyToId) ?? null) : null,
      threadRootId: row.threadRootId,
      threadCount: row.threadCount,
      threadLastAt: row.threadLastAt?.toISOString() ?? null,
      threadUsers: (threadAuthors.get(row.id) ?? []).flatMap((id) => {
        const user = userMap.get(id);
        return user ? [toUserBrief(user)] : [];
      }),
      forwardedFrom:
        !deleted && row.forwardedAuthorName
          ? { chatTitle: row.forwardedChatTitle ?? '', authorName: row.forwardedAuthorName }
          : null,
      mentionIds: deleted ? [] : (mentionMap.get(row.id) ?? []),
      mentionAll: !deleted && row.mentionAll,
      reactions: deleted ? [] : (reactionMap.get(row.id) ?? []),
      linkPreview: deleted ? null : row.linkPreview,
      payload: deleted ? null : (row.payload ?? null),
      pinned: row.pinnedAt !== null,
      views: row.views,
      listened,
      editedAt: row.editedAt?.toISOString() ?? null,
      deleted,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

function buildOne(row: MessageRow, viewerId: string | null): MessageDto {
  const [dto] = buildMessages([row], viewerId);
  if (!dto) throw notFound('Сообщение не найдено');
  return dto;
}

const findMessage = (id: string): MessageRow | undefined =>
  db.select().from(messages).where(eq(messages.id, id)).get();

/** Сообщение вместе с чатом; доступ — только участникам чата. */
export function loadMessage(user: UserRow, messageId: string): ChatContext & { row: MessageRow } {
  const row = findMessage(messageId);
  if (!row) throw notFound('Сообщение не найдено');
  return { ...requireMember(user, row.chatId), row };
}

function broadcastNew(row: MessageRow): void {
  const event: ChatMessageEvent = { chatId: row.chatId, message: buildOne(row, null) };
  emitToChat(row.chatId, SOCKET_EVENTS.chatMessage, event);
}

/** Сообщение изменилось: текст, реакции, закрепление, счётчик треда. */
export function broadcastUpdate(messageId: string): void {
  const row = findMessage(messageId);
  if (!row) return;
  const event: ChatMessageEvent = { chatId: row.chatId, message: buildOne(row, null) };
  emitToChat(row.chatId, SOCKET_EVENTS.chatMessageUpdated, event);
}

// ───── Чтение ленты ─────

export function listMessages(user: UserRow, chatId: string, query: MessageListQuery): MessagePage {
  requireMember(user, chatId);
  const scope = and(
    eq(messages.chatId, chatId),
    query.threadRootId
      ? eq(messages.threadRootId, query.threadRootId)
      : isNull(messages.threadRootId),
  );
  const older = (before: number, limit: number) =>
    db
      .select()
      .from(messages)
      .where(and(scope, lt(messages.seq, before)))
      .orderBy(desc(messages.seq))
      .limit(limit)
      .all()
      .reverse();
  const newer = (after: number, limit: number) =>
    db
      .select()
      .from(messages)
      .where(and(scope, gt(messages.seq, after)))
      .orderBy(asc(messages.seq))
      .limit(limit)
      .all();

  let rows: MessageRow[];
  let hasBefore: boolean;
  let hasAfter: boolean;
  const { limit } = query;

  if (query.around !== undefined) {
    const half = Math.ceil(limit / 2);
    const head = older(query.around + 1, half + 1);
    const tail = newer(query.around, half + 1);
    hasBefore = head.length > half;
    hasAfter = tail.length > half;
    rows = [...(hasBefore ? head.slice(1) : head), ...(hasAfter ? tail.slice(0, half) : tail)];
  } else if (query.after !== undefined) {
    const tail = newer(query.after, limit + 1);
    hasAfter = tail.length > limit;
    hasBefore = true;
    rows = hasAfter ? tail.slice(0, limit) : tail;
  } else {
    const head = older(query.before ?? Number.MAX_SAFE_INTEGER, limit + 1);
    hasBefore = head.length > limit;
    hasAfter = query.before !== undefined;
    rows = hasBefore ? head.slice(1) : head;
  }

  return { items: buildMessages(rows, user.id), hasBefore, hasAfter };
}

/** Одно сообщение — для перехода по ссылке и открытия треда. */
export function getMessage(user: UserRow, messageId: string): MessageDto {
  const { row } = loadMessage(user, messageId);
  return buildOne(row, user.id);
}

/** Что пришло во все чаты пользователя после сообщения с номером after. */
export function syncMessages(user: UserRow, after: number): MessengerSync {
  const rows = db
    .select({ message: messages })
    .from(messages)
    .innerJoin(
      chatMembers,
      and(eq(chatMembers.chatId, messages.chatId), eq(chatMembers.userId, user.id)),
    )
    .where(gt(messages.seq, after))
    .orderBy(asc(messages.seq))
    .limit(SYNC_LIMIT + 1)
    .all()
    .map((row) => row.message);
  const reset = rows.length > SYNC_LIMIT;
  return { messages: reset ? [] : buildMessages(rows, user.id), reset };
}

// ───── Отправка ─────

interface NewMessage {
  chat: ChatRow;
  authorId: string | null;
  kind: MessageRow['kind'];
  clientId?: string | null;
  content?: { json: unknown; html: string; text: string } | null;
  text?: string;
  replyToId?: string | null;
  threadRootId?: string | null;
  mentionAll?: boolean;
  mentionIds?: string[];
  linkPreview?: MessageRow['linkPreview'];
  hasLinks?: boolean;
  forwarded?: { chatTitle: string; authorName: string } | null;
  attachments?: Omit<MessageFileRow, 'messageId' | 'chatId' | 'position'>[];
  payload?: unknown;
}

/** Вставляет сообщение со всеми связями и обновляет счётчики чата и треда. */
function insertMessage(input: NewMessage): MessageRow {
  const now = new Date();
  const text = input.content?.text ?? input.text ?? '';
  const row = db.transaction((tx) => {
    const created = tx
      .insert(messages)
      .values({
        chatId: input.chat.id,
        authorId: input.authorId,
        clientId: input.clientId ?? null,
        kind: input.kind,
        contentJson: input.content?.json ?? null,
        contentHtml: input.content?.html ?? '',
        text,
        replyToId: input.replyToId ?? null,
        threadRootId: input.threadRootId ?? null,
        mentionAll: input.mentionAll ?? false,
        linkPreview: input.linkPreview ?? null,
        hasLinks: input.hasLinks ?? false,
        forwardedChatTitle: input.forwarded?.chatTitle ?? null,
        forwardedAuthorName: input.forwarded?.authorName ?? null,
        payload: input.payload ?? null,
        createdAt: now,
      })
      .returning()
      .get();

    const attachments = input.attachments ?? [];
    if (attachments.length > 0) {
      tx.insert(messageFiles)
        .values(
          attachments.map((attachment, position) => ({
            ...attachment,
            messageId: created.id,
            chatId: input.chat.id,
            position,
          })),
        )
        .run();
    }
    const mentionIds = [...new Set(input.mentionIds ?? [])];
    if (mentionIds.length > 0) {
      tx.insert(messageMentions)
        .values(
          mentionIds.map((userId) => ({
            messageId: created.id,
            userId,
            chatId: input.chat.id,
            seq: created.seq,
          })),
        )
        .run();
    }

    if (input.threadRootId) {
      tx.update(messages)
        .set({ threadCount: sql`${messages.threadCount} + 1`, threadLastAt: now })
        .where(eq(messages.id, input.threadRootId))
        .run();
    } else {
      tx.update(chats)
        .set({ lastMessageId: created.id, lastMessageAt: now })
        .where(eq(chats.id, input.chat.id))
        .run();
      if (input.authorId && input.kind !== 'system') {
        // Отправитель по определению дочитал чат до своего сообщения.
        tx.update(chatMembers)
          .set({ lastReadSeq: created.seq, lastReadAt: now, markedUnread: false })
          .where(and(eq(chatMembers.chatId, input.chat.id), eq(chatMembers.userId, input.authorId)))
          .run();
        tx.delete(chatDrafts)
          .where(and(eq(chatDrafts.chatId, input.chat.id), eq(chatDrafts.userId, input.authorId)))
          .run();
      }
    }
    return created;
  });

  if (row.kind !== 'system' && text) indexMessage(row.seq, text);
  return row;
}

/** Служебное сообщение в ленте: «Иван добавил(а) Марию». */
export function postSystemMessage(chat: ChatRow, text: string, actorId: string | null): void {
  const row = insertMessage({ chat, authorId: actorId, kind: 'system', text });
  broadcastNew(row);
}

function claimAttachment(
  user: UserRow,
  fileId: string,
): { file: FileRow; isVoice: boolean; isImage: boolean } {
  const file = findFile(fileId);
  if (!file || file.uploadedById !== user.id || file.ownerType) {
    throw badRequest('Файл не найден или уже прикреплён', { attachments: 'Загрузите файл заново' });
  }
  return {
    file,
    isVoice: (VOICE_MIMES as readonly string[]).includes(file.mime),
    isImage: CHAT_IMAGE_MIMES.includes(file.mime),
  };
}

/** Чистит текст сообщения: в чате нет встроенных картинок, только вложения. */
function cleanContent(input: RichTextInput | null) {
  const cleaned = cleanRichText(input);
  if (!cleaned || !cleaned.text) return null;
  return cleaned;
}

function notifyAbout(
  author: UserRow,
  chat: ChatRow,
  row: MessageRow,
  type: 'chat_mention' | 'chat_reply',
  userIds: string[],
): void {
  if (userIds.length === 0) return;
  const where = chat.type === 'direct' ? 'в личном чате' : `в чате «${chat.title}»`;
  const action = type === 'chat_mention' ? 'упомянул(а) вас' : 'ответил(а) на ваше сообщение';
  notify({
    userIds,
    type,
    title: `${shortName(author)} ${action} ${where}`,
    body: previewText(row, filesOf([row.id]).get(row.id)),
    link: messageLink(chat.id, row.id),
    entityType: 'chat',
    entityId: chat.id,
    actorId: author.id,
  });
}

export function sendMessage(user: UserRow, chatId: string, input: SendData): MessageDto {
  const { chat, member } = requireMember(user, chatId);
  const can = chatPermissions(chat, member);

  // Повторная отправка того же сообщения (после обрыва связи) не создаёт дубль.
  const existing = db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.chatId, chatId),
        eq(messages.authorId, user.id),
        eq(messages.clientId, input.clientId),
      ),
    )
    .get();
  if (existing) return buildOne(existing, user.id);

  let threadRoot: MessageRow | undefined;
  if (input.threadRootId) {
    threadRoot = findMessage(input.threadRootId);
    if (
      !threadRoot ||
      threadRoot.chatId !== chatId ||
      threadRoot.threadRootId ||
      threadRoot.kind === 'system' ||
      threadRoot.deletedAt
    ) {
      throw badRequest('Обсуждение недоступно');
    }
  } else if (!can.post) {
    // В канале остальные участники пишут только в обсуждениях под постами.
    throw forbidden(
      chat.type === 'channel'
        ? 'Публиковать в канале могут только его администраторы'
        : 'В этом чате пишут только администраторы',
    );
  }

  let replyTo: MessageRow | undefined;
  if (input.replyToId) {
    replyTo = findMessage(input.replyToId);
    if (!replyTo || replyTo.chatId !== chatId) throw badRequest('Сообщение для ответа не найдено');
  }

  assertSendRate(user.id);

  const content = cleanContent(input.content);
  const attachments: NewMessage['attachments'] = [];
  let kind: MessageRow['kind'] = 'text';
  if (input.voice) {
    const claimed = claimAttachment(user, input.voice.fileId);
    if (!claimed.isVoice) throw badRequest('Это не голосовое сообщение');
    kind = 'voice';
    attachments.push({
      fileId: claimed.file.id,
      kind: 'voice',
      width: null,
      height: null,
      voice: { duration: input.voice.duration, waveform: input.voice.waveform },
    });
  } else {
    for (const item of input.attachments) {
      const claimed = claimAttachment(user, item.fileId);
      if (claimed.isVoice) throw badRequest('Аудиозапись отправляется как голосовое сообщение');
      attachments.push({
        fileId: claimed.file.id,
        kind: claimed.isImage ? 'media' : 'file',
        width: claimed.isImage ? item.width : null,
        height: claimed.isImage ? item.height : null,
        voice: null,
      });
    }
  }
  if (!content && attachments.length === 0) {
    throw badRequest('Пустое сообщение', { content: 'Введите текст или прикрепите файл' });
  }

  const members = memberIdsOf(chatId);
  const mentionAll = can.mentionAll && content !== null && MENTION_ALL.test(content.html);
  const mentionIds = mentionAll
    ? members.filter((id) => id !== user.id)
    : (content?.mentionIds ?? []).filter((id) => id !== user.id && members.includes(id));

  const links = content ? [...content.html.matchAll(HREF)].map((match) => match[1] ?? '') : [];
  const previewUrl =
    input.linkPreviewUrl && links.includes(input.linkPreviewUrl) ? input.linkPreviewUrl : null;
  const preview = previewUrl ? cachedPreview(previewUrl) : undefined;

  const row = insertMessage({
    chat,
    authorId: user.id,
    kind,
    clientId: input.clientId,
    content,
    replyToId: replyTo?.id ?? null,
    threadRootId: threadRoot?.id ?? null,
    mentionAll,
    mentionIds,
    linkPreview: preview ?? null,
    hasLinks: links.length > 0,
    attachments,
  });
  // С этого момента доступ к файлу определяется членством в чате.
  // Владельцем записан сам файл: проверка идёт по всем чатам, где он есть (пересылка).
  for (const attachment of attachments) {
    attachFile(attachment.fileId, 'chat_file', attachment.fileId);
  }

  broadcastNew(row);
  if (threadRoot) broadcastUpdate(threadRoot.id);
  if (previewUrl && preview === undefined) {
    fetchPreviewLater(previewUrl, (data) => {
      if (!data) return;
      db.update(messages).set({ linkPreview: data }).where(eq(messages.id, row.id)).run();
      broadcastUpdate(row.id);
    });
  }

  notifyAbout(user, chat, row, 'chat_mention', mentionAll ? [] : mentionIds);
  const replyTargets = [replyTo?.authorId, threadRoot?.authorId].filter(
    (id): id is string => Boolean(id) && id !== user.id && !mentionIds.includes(id as string),
  );
  notifyAbout(
    user,
    chat,
    row,
    'chat_reply',
    [...new Set(replyTargets)].filter((id) => members.includes(id)),
  );

  return buildOne(row, user.id);
}

// ───── Изменение и удаление ─────

export function editMessage(user: UserRow, messageId: string, input: RichTextInput): MessageDto {
  const { chat, member, row } = loadMessage(user, messageId);
  if (row.authorId !== user.id) throw forbidden('Изменить можно только своё сообщение');
  if (row.deletedAt || row.kind !== 'text') throw badRequest('Это сообщение нельзя изменить');
  const content = cleanContent(input);
  const hasFiles = (filesOf([row.id]).get(row.id) ?? []).length > 0;
  if (!content && !hasFiles) throw badRequest('Сообщение не может быть пустым');

  const members = memberIdsOf(chat.id);
  const can = chatPermissions(chat, member);
  const mentionAll = can.mentionAll && content !== null && MENTION_ALL.test(content.html);
  const mentionIds = mentionAll
    ? members.filter((id) => id !== user.id)
    : (content?.mentionIds ?? []).filter((id) => id !== user.id && members.includes(id));
  const before = db
    .select({ userId: messageMentions.userId })
    .from(messageMentions)
    .where(eq(messageMentions.messageId, row.id))
    .all()
    .map((item) => item.userId);

  db.transaction((tx) => {
    tx.update(messages)
      .set({
        contentJson: content?.json ?? null,
        contentHtml: content?.html ?? '',
        text: content?.text ?? '',
        mentionAll,
        hasLinks: content ? HAS_LINK.test(content.html) : false,
        editedAt: new Date(),
      })
      .where(eq(messages.id, row.id))
      .run();
    tx.delete(messageMentions).where(eq(messageMentions.messageId, row.id)).run();
    if (mentionIds.length > 0) {
      tx.insert(messageMentions)
        .values(
          mentionIds.map((userId) => ({
            messageId: row.id,
            userId,
            chatId: chat.id,
            seq: row.seq,
          })),
        )
        .run();
    }
  });
  unindexMessage(row.seq);
  if (content?.text) indexMessage(row.seq, content.text);

  const updated = findMessage(row.id) ?? row;
  broadcastUpdate(row.id);
  if (!mentionAll) {
    notifyAbout(
      user,
      chat,
      updated,
      'chat_mention',
      mentionIds.filter((id) => !before.includes(id)),
    );
  }
  return buildOne(updated, user.id);
}

/** Удаляет файлы сообщений, на которые больше не ссылается ни одно сообщение. */
function dropUnusedFiles(fileIds: string[]): void {
  for (const fileId of new Set(fileIds)) {
    const used = db
      .select({ fileId: messageFiles.fileId })
      .from(messageFiles)
      .where(eq(messageFiles.fileId, fileId))
      .get();
    if (used) continue;
    const file = findFile(fileId);
    if (file) {
      deleteFile(file).catch((error: unknown) => {
        logger.warn({ err: error, fileId }, 'Не удалось удалить файл сообщения');
      });
    }
  }
}

/** Файлы всех сообщений чата — перед удалением чата целиком. */
export function chatFileIds(chatId: string): string[] {
  return db
    .select({ fileId: messageFiles.fileId })
    .from(messageFiles)
    .where(eq(messageFiles.chatId, chatId))
    .all()
    .map((row) => row.fileId);
}

export { dropUnusedFiles };

function removeMessage(row: MessageRow): void {
  const fileIds = (filesOf([row.id]).get(row.id) ?? []).map((entry) => entry.fileId);
  db.transaction((tx) => {
    tx.update(messages)
      .set({
        deletedAt: new Date(),
        contentJson: null,
        contentHtml: '',
        text: '',
        linkPreview: null,
        payload: null,
        hasLinks: false,
        pinnedAt: null,
        pinnedById: null,
        mentionAll: false,
      })
      .where(eq(messages.id, row.id))
      .run();
    tx.delete(messageFiles).where(eq(messageFiles.messageId, row.id)).run();
    tx.delete(messageReactions).where(eq(messageReactions.messageId, row.id)).run();
    tx.delete(messageMentions).where(eq(messageMentions.messageId, row.id)).run();
    if (row.threadRootId) {
      tx.update(messages)
        .set({ threadCount: sql`MAX(${messages.threadCount} - 1, 0)` })
        .where(eq(messages.id, row.threadRootId))
        .run();
    }
  });
  unindexMessage(row.seq);
  dropUnusedFiles(fileIds);
  broadcastUpdate(row.id);
  if (row.threadRootId) broadcastUpdate(row.threadRootId);
}

/** Удаление у всех: автор — своё, администратор чата — любое. */
export function deleteMessages(user: UserRow, messageIds: string[]): void {
  const rows = messageIds.map((id) => loadMessage(user, id));
  for (const { chat, member, row } of rows) {
    if (row.kind === 'system') throw badRequest('Служебное сообщение удалить нельзя');
    const own = row.authorId === user.id;
    const moderator = chat.type !== 'direct' && isChatAdmin(member.role);
    if (!own && !moderator) throw forbidden('Удалить можно только своё сообщение');
  }
  for (const { row } of rows) {
    if (!row.deletedAt) removeMessage(row);
  }
}

// ───── Реакции, закрепление, прослушивание ─────

export function toggleReaction(user: UserRow, messageId: string, emoji: string): MessageDto {
  const { row } = loadMessage(user, messageId);
  if (row.deletedAt || row.kind === 'system') throw badRequest('На это сообщение нельзя отвечать');
  const key = and(
    eq(messageReactions.messageId, row.id),
    eq(messageReactions.userId, user.id),
    eq(messageReactions.emoji, emoji),
  );
  const existing = db.select().from(messageReactions).where(key).get();
  if (existing) {
    db.delete(messageReactions).where(key).run();
  } else {
    const distinct = db
      .selectDistinct({ emoji: messageReactions.emoji })
      .from(messageReactions)
      .where(eq(messageReactions.messageId, row.id))
      .all();
    if (distinct.length >= MAX_REACTIONS && !distinct.some((item) => item.emoji === emoji)) {
      throw badRequest('Слишком много разных реакций на сообщении');
    }
    db.insert(messageReactions).values({ messageId: row.id, userId: user.id, emoji }).run();
  }
  broadcastUpdate(row.id);
  return buildOne(row, user.id);
}

export function setPinned(user: UserRow, messageId: string, pinned: boolean): MessageDto {
  const { chat, member, row } = loadMessage(user, messageId);
  if (!chatPermissions(chat, member).pin) {
    throw forbidden('Закреплять сообщения могут только администраторы чата');
  }
  if (row.deletedAt || row.kind === 'system' || row.threadRootId) {
    throw badRequest('Это сообщение нельзя закрепить');
  }
  if ((row.pinnedAt !== null) !== pinned) {
    db.update(messages)
      .set({ pinnedAt: pinned ? new Date() : null, pinnedById: pinned ? user.id : null })
      .where(eq(messages.id, row.id))
      .run();
    broadcastUpdate(row.id);
    if (pinned) postSystemMessage(chat, `${shortName(user)} закрепил(а) сообщение`, user.id);
  }
  return buildOne(findMessage(row.id) ?? row, user.id);
}

export function listPinned(user: UserRow, chatId: string): MessageDto[] {
  requireMember(user, chatId);
  const rows = db
    .select()
    .from(messages)
    .where(and(eq(messages.chatId, chatId), isNotNull(messages.pinnedAt)))
    .orderBy(desc(messages.pinnedAt))
    .limit(100)
    .all();
  return buildMessages(rows, user.id);
}

/** Голосовое прослушано: автор видит отметку. */
export function markListened(user: UserRow, messageId: string): void {
  const { row } = loadMessage(user, messageId);
  if (row.kind !== 'voice' || row.authorId === user.id) return;
  const result = db
    .insert(messageMarks)
    .values({ messageId: row.id, userId: user.id, kind: 'listen' })
    .onConflictDoNothing()
    .run();
  if (result.changes === 0) return;
  for (const viewerId of [row.authorId, user.id]) {
    if (!viewerId) continue;
    const event: ChatMessageEvent = { chatId: row.chatId, message: buildOne(row, viewerId) };
    emitToUser(viewerId, SOCKET_EVENTS.chatMessageUpdated, event);
  }
}

// ───── Прочтение ─────

export function markRead(user: UserRow, chatId: string, seq: number): void {
  const { chat, member } = requireMember(user, chatId);
  const last =
    db
      .select({ value: sql<number | null>`MAX(${messages.seq})` })
      .from(messages)
      .where(and(eq(messages.chatId, chatId), isNull(messages.threadRootId)))
      .get()?.value ?? 0;
  const target = Math.min(seq, last);
  const advanced = target > member.lastReadSeq;
  if (!advanced && !member.markedUnread) return;

  const now = new Date();
  db.update(chatMembers)
    .set({
      lastReadSeq: Math.max(target, member.lastReadSeq),
      lastReadAt: now,
      markedUnread: false,
    })
    .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, user.id)))
    .run();

  if (advanced && chat.type === 'channel') {
    // Просмотры постов канала: один пользователь — один просмотр.
    const posts = db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          isNull(messages.threadRootId),
          gt(messages.seq, member.lastReadSeq),
          lte(messages.seq, target),
          ne(messages.kind, 'system'),
        ),
      )
      .limit(200)
      .all();
    for (const post of posts) {
      const inserted = db
        .insert(messageMarks)
        .values({ messageId: post.id, userId: user.id, kind: 'view' })
        .onConflictDoNothing()
        .run();
      if (inserted.changes > 0) {
        db.update(messages)
          .set({ views: sql`${messages.views} + 1` })
          .where(eq(messages.id, post.id))
          .run();
      }
    }
  }

  const event: ChatReadEvent = {
    chatId,
    userId: user.id,
    seq: Math.max(target, member.lastReadSeq),
    at: now.toISOString(),
  };
  emitToChat(chatId, SOCKET_EVENTS.chatRead, event);
}

/** Кто прочитал сообщение (для групп). */
export function listReaders(user: UserRow, messageId: string): MessageReader[] {
  const { row } = loadMessage(user, messageId);
  const rows = db
    .select({ member: chatMembers, user: users })
    .from(chatMembers)
    .innerJoin(users, eq(users.id, chatMembers.userId))
    .where(and(eq(chatMembers.chatId, row.chatId), gt(chatMembers.lastReadSeq, row.seq - 1)))
    .orderBy(desc(chatMembers.lastReadAt))
    .limit(200)
    .all();
  return rows
    .filter((item) => item.user.id !== row.authorId)
    .map((item) => ({
      user: toUserBrief(item.user),
      readAt: item.member.lastReadAt?.toISOString() ?? null,
    }));
}

// ───── Пересылка ─────

export function forwardMessages(user: UserRow, input: ForwardInput): void {
  const sources = input.messageIds
    .map((id) => loadMessage(user, id))
    .filter(({ row }) => !row.deletedAt && (row.kind === 'text' || row.kind === 'voice'))
    .sort((a, b) => a.row.seq - b.row.seq);
  if (sources.length === 0) throw badRequest('Эти сообщения нельзя переслать');

  const targets = [...new Set(input.chatIds)].map((chatId) => {
    const context = requireMember(user, chatId);
    if (!chatPermissions(context.chat, context.member).post) {
      throw forbidden(`В чат «${chatTitleFor(context.chat, user.id)}» писать нельзя`);
    }
    return context.chat;
  });
  assertSendRate(user.id, targets.length);

  const fileMap = filesOf(sources.map(({ row }) => row.id));
  const authors = loadChatUsers(sources.flatMap(({ row }) => (row.authorId ? [row.authorId] : [])));

  for (const target of targets) {
    for (const { chat: sourceChat, row } of sources) {
      const author = row.authorId ? authors.get(row.authorId) : undefined;
      const created = insertMessage({
        chat: target,
        authorId: user.id,
        kind: row.kind,
        content: row.contentHtml
          ? { json: row.contentJson, html: row.contentHtml, text: row.text }
          : null,
        linkPreview: row.linkPreview,
        hasLinks: row.hasLinks,
        forwarded: {
          chatTitle: sourceChat.type === 'direct' ? '' : sourceChat.title,
          authorName: row.forwardedAuthorName ?? (author ? fullName(author) : 'Пользователь'),
        },
        // Тот же файл: доступ к нему получают участники и этого чата.
        attachments: (fileMap.get(row.id) ?? []).map((entry) => ({
          fileId: entry.fileId,
          kind: entry.kind,
          width: entry.width,
          height: entry.height,
          voice: entry.voice,
        })),
      });
      broadcastNew(created);
    }
  }
}

// ───── Вложения чата ─────

export function listChatAttachments(
  user: UserRow,
  chatId: string,
  query: AttachmentQuery,
): ChatAttachmentPage {
  requireMember(user, chatId);
  const before = query.before ?? Number.MAX_SAFE_INTEGER;
  const authorOf = (ids: (string | null)[]) =>
    loadChatUsers(ids.filter((id): id is string => id !== null));

  if (query.tab === 'links') {
    const rows = db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          eq(messages.hasLinks, true),
          isNull(messages.deletedAt),
          lt(messages.seq, before),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(query.limit + 1)
      .all();
    const page = rows.slice(0, query.limit);
    const authors = authorOf(page.map((row) => row.authorId));
    const items: ChatAttachmentItem[] = page.flatMap((row) => {
      const author = row.authorId ? authors.get(row.authorId) : undefined;
      const urls = [...new Set([...row.contentHtml.matchAll(HREF)].map((match) => match[1] ?? ''))];
      return urls.map((url) => ({
        messageId: row.id,
        seq: row.seq,
        author: author ? toUserBrief(author) : null,
        createdAt: row.createdAt.toISOString(),
        file: null,
        link: {
          url,
          title: row.linkPreview?.url === url ? row.linkPreview.title : '',
        },
      }));
    });
    return { items, nextBefore: rows.length > query.limit ? (page.at(-1)?.seq ?? null) : null };
  }

  const kind = query.tab === 'media' ? 'media' : query.tab === 'voice' ? 'voice' : 'file';
  const rows = db
    .select({ link: messageFiles, file: files, message: messages })
    .from(messageFiles)
    .innerJoin(files, eq(files.id, messageFiles.fileId))
    .innerJoin(messages, eq(messages.id, messageFiles.messageId))
    .where(
      and(
        eq(messageFiles.chatId, chatId),
        eq(messageFiles.kind, kind),
        isNull(messages.deletedAt),
        lt(messages.seq, before),
      ),
    )
    .orderBy(desc(messages.seq), asc(messageFiles.position))
    .limit(query.limit + 1)
    .all();
  const page = rows.slice(0, query.limit);
  const authors = authorOf(page.map((row) => row.message.authorId));
  return {
    items: page.map((row) => {
      const author = row.message.authorId ? authors.get(row.message.authorId) : undefined;
      return {
        messageId: row.message.id,
        seq: row.message.seq,
        author: author ? toUserBrief(author) : null,
        createdAt: row.message.createdAt.toISOString(),
        file: toAttachment({ ...row.link, file: row.file }),
        link: null,
      };
    }),
    nextBefore: rows.length > query.limit ? (page.at(-1)?.message.seq ?? null) : null,
  };
}
