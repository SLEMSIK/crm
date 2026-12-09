import { z } from 'zod';
import type { UserStatus } from './constants';
import { idSchema } from './schemas';
import { richTextSchema, type RichTextDto } from './tasks';
import type { FileDto, IsoDate, UserBrief } from './types';

// ───── Справочники ─────

/** project появится в этапе 9: чат проекта с внешними участниками. */
export const CHAT_TYPES = ['direct', 'group', 'channel', 'project'] as const;
export type ChatType = (typeof CHAT_TYPES)[number];
export const CHAT_TYPE_LABELS: Record<ChatType, string> = {
  direct: 'Личный чат',
  group: 'Групповой чат',
  channel: 'Канал',
  project: 'Проект',
};

/** guest — внешний участник проекта (этап 9). */
export const CHAT_MEMBER_ROLES = ['owner', 'admin', 'member', 'guest'] as const;
export type ChatMemberRole = (typeof CHAT_MEMBER_ROLES)[number];
export const CHAT_MEMBER_ROLE_LABELS: Record<ChatMemberRole, string> = {
  owner: 'Владелец',
  admin: 'Администратор',
  member: 'Участник',
  guest: 'Гость',
};

/** task и meeting — сообщения-карточки, появятся в этапе 9. */
export const MESSAGE_KINDS = ['text', 'voice', 'system', 'task', 'meeting'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const CHAT_POLICIES = ['all', 'admins'] as const;
export type ChatPolicy = (typeof CHAT_POLICIES)[number];

export const MUTE_OPTIONS = ['1h', '8h', '1d', 'forever'] as const;
export type MuteOption = (typeof MUTE_OPTIONS)[number];
export const MUTE_OPTION_LABELS: Record<MuteOption, string> = {
  '1h': 'На 1 час',
  '8h': 'На 8 часов',
  '1d': 'На 1 день',
  forever: 'Навсегда',
};

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥'] as const;

export const CHAT_LIST_FILTERS = ['unread', 'direct', 'group', 'channel', 'project'] as const;
export type ChatListFilter = (typeof CHAT_LIST_FILTERS)[number];
export const CHAT_LIST_FILTER_LABELS: Record<ChatListFilter, string> = {
  unread: 'Непрочитанные',
  direct: 'Личные',
  group: 'Группы',
  channel: 'Каналы',
  project: 'Проекты',
};

export const ATTACHMENT_TABS = ['media', 'files', 'links', 'voice'] as const;
export type AttachmentTab = (typeof ATTACHMENT_TABS)[number];

export const MESSENGER_LIMITS = {
  /** Сообщений в минуту от одного пользователя. */
  messagesPerMinute: 30,
  attachmentsPerMessage: 10,
  membersPerRequest: 100,
  forwardMessages: 50,
  forwardChats: 10,
  pageSize: 50,
  maxPageSize: 100,
  /** Голосовое сообщение: размер и длительность. */
  voiceMaxMb: 25,
  voiceMaxSeconds: 600,
  folderNameLength: 30,
  foldersPerUser: 20,
} as const;

/** Форматы голосовых: webm/opus (Chrome, Firefox), mp4/aac (Safari), ogg. */
export const VOICE_MIMES = ['audio/webm', 'audio/mp4', 'audio/ogg'] as const;

/** Изображения, которые показываются в ленте как картинки, а не как файлы. */
export const CHAT_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/** «Навсегда» хранится как дата далеко в будущем. */
export const MUTE_FOREVER_MS = Date.UTC(9999, 0, 1);

export function isMuted(mutedUntil: IsoDate | null, now = Date.now()): boolean {
  return mutedUntil !== null && new Date(mutedUntil).getTime() > now;
}

// ───── DTO ─────

/** Участник переписки: с должностью и пометкой о блокировке. */
export interface ChatUser extends UserBrief {
  position: string;
  departmentName: string | null;
  /** Заблокированный или удалённый пользователь: сообщения остаются, у аватара пометка. */
  status: UserStatus;
}

export interface ChatPeer extends ChatUser {
  phone: string;
  lastSeenAt: IsoDate | null;
}

export interface ChatSettings {
  /** Кто пишет в чат. В канале всегда admins. */
  whoCanPost: ChatPolicy;
  whoCanInvite: ChatPolicy;
  /** Открытый канал: виден в каталоге, вступить может любой сотрудник. */
  isPublic: boolean;
}

export interface MessagePreview {
  id: string;
  seq: number;
  kind: MessageKind;
  authorId: string | null;
  authorName: string;
  /** Короткий текст: начало сообщения, «Фото», «Голосовое сообщение»… */
  text: string;
  createdAt: IsoDate;
  deleted: boolean;
}

export interface ChatDto {
  id: string;
  type: ChatType;
  /** Для личного чата — имя собеседника, для чата с собой — «Избранное». */
  title: string;
  description: string;
  avatarFileId: string | null;
  /** Собеседник личного чата. null — группа, канал или «Избранное». */
  peer: ChatPeer | null;
  /** Личный чат с самим собой. */
  isSelf: boolean;
  membersCount: number;
  myRole: ChatMemberRole;
  settings: ChatSettings;
  lastMessage: MessagePreview | null;
  /** Время последнего сообщения или создания чата — для сортировки. */
  activityAt: IsoDate;
  unreadCount: number;
  /** Есть непрочитанное упоминание текущего пользователя. */
  unreadMention: boolean;
  /** Чат помечен непрочитанным вручную. */
  markedUnread: boolean;
  /** До какого сообщения дочитал я. */
  lastReadSeq: number;
  /** До какого сообщения дочитали другие участники (максимум по всем). */
  othersReadSeq: number;
  mutedUntil: IsoDate | null;
  pinned: boolean;
  archived: boolean;
  folderIds: string[];
  /** Текст черновика, если он есть. */
  draft: string | null;
  linkedEntity: { type: string; id: string } | null;
  createdAt: IsoDate;
}

export interface ChatMemberDto {
  user: ChatUser;
  role: ChatMemberRole;
  joinedAt: IsoDate;
  lastReadSeq: number;
  lastReadAt: IsoDate | null;
  online: boolean;
  lastSeenAt: IsoDate | null;
}

export interface ChatDetail extends ChatDto {
  members: ChatMemberDto[];
  createdBy: UserBrief | null;
  /** Сколько сообщений закреплено. */
  pinnedCount: number;
  /** Общие группы с собеседником — только для личного чата. */
  commonChats: { id: string; title: string; type: ChatType }[];
  draftContent: RichTextDto | null;
  /** Что текущий пользователь может делать в чате. */
  can: {
    post: boolean;
    invite: boolean;
    manage: boolean;
    pin: boolean;
    mentionAll: boolean;
    leave: boolean;
    delete: boolean;
  };
}

export interface VoiceMeta {
  /** Длительность в секундах. */
  duration: number;
  /** Громкость по времени: 0–100, до 64 значений. */
  waveform: number[];
}

export interface MessageAttachment extends FileDto {
  width: number | null;
  height: number | null;
  voice: VoiceMeta | null;
}

export interface MessageRef {
  id: string;
  seq: number;
  kind: MessageKind;
  authorId: string | null;
  authorName: string;
  text: string;
  deleted: boolean;
}

export interface MessageReaction {
  emoji: string;
  users: { id: string; name: string }[];
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  siteName: string;
  /** Адрес картинки на внешнем сайте; показывается через прокси сервера. */
  image: string | null;
}

export interface MessageDto {
  id: string;
  chatId: string;
  /** Порядковый номер: сквозной, растёт со временем. Курсор подгрузки и отметка прочтения. */
  seq: number;
  clientId: string | null;
  kind: MessageKind;
  author: ChatUser | null;
  content: RichTextDto | null;
  /** Текст без разметки. У системных сообщений — готовая фраза. */
  text: string;
  attachments: MessageAttachment[];
  replyTo: MessageRef | null;
  /** Сообщение — ответ в обсуждении (треде) этого сообщения. */
  threadRootId: string | null;
  threadCount: number;
  threadLastAt: IsoDate | null;
  /** Последние авторы обсуждения — для аватаров под сообщением. */
  threadUsers: UserBrief[];
  forwardedFrom: { chatTitle: string; authorName: string } | null;
  mentionIds: string[];
  mentionAll: boolean;
  reactions: MessageReaction[];
  linkPreview: LinkPreview | null;
  /** Данные карточки (задача, встреча) — этап 9. */
  payload: unknown;
  pinned: boolean;
  /** Просмотры поста в канале. */
  views: number;
  /** Голосовое прослушано получателем (для своих) или мной (для чужих). */
  listened: boolean;
  editedAt: IsoDate | null;
  deleted: boolean;
  createdAt: IsoDate;
}

export interface MessagePage {
  items: MessageDto[];
  /** Есть сообщения старше первого / новее последнего в items. */
  hasBefore: boolean;
  hasAfter: boolean;
}

export interface MessageReader {
  user: UserBrief;
  readAt: IsoDate | null;
}

export interface FolderDto {
  id: string;
  name: string;
  emoji: string;
  position: number;
  chatIds: string[];
}

export interface PresenceDto {
  /** id пользователей, которые сейчас в сети. */
  online: string[];
}

export interface PresenceEvent {
  userId: string;
  online: boolean;
  lastSeenAt: IsoDate | null;
}

export interface MessageSearchHit {
  message: MessageDto;
  chatId: string;
  chatTitle: string;
  chatType: ChatType;
  /** Фрагмент текста вокруг совпадения. */
  snippet: string;
  /** Диапазоны совпадений во фрагменте: [начало, конец). */
  ranges: [number, number][];
}

export interface ChannelCatalogItem {
  id: string;
  title: string;
  description: string;
  avatarFileId: string | null;
  membersCount: number;
  joined: boolean;
}

export interface MessengerSearchResult {
  chats: ChatDto[];
  people: ChatUser[];
  channels: ChannelCatalogItem[];
  messages: MessageSearchHit[];
}

export interface ChatAttachmentItem {
  messageId: string;
  seq: number;
  author: UserBrief | null;
  createdAt: IsoDate;
  file: MessageAttachment | null;
  /** Для вкладки «Ссылки». */
  link: { url: string; title: string } | null;
}

export interface ChatAttachmentPage {
  items: ChatAttachmentItem[];
  nextBefore: number | null;
}

/** Мини-карточка объекта системы, на который ведёт ссылка в сообщении. */
export interface EntityPreview {
  type: 'task' | 'payment' | 'counterparty';
  id: string;
  title: string;
  /** Подпись статуса: «В работе», «На утверждении»… */
  status: string;
  subtitle: string;
}

/** Строка списка чатов в настройках системы: без переписки. */
export interface AdminChatItem {
  id: string;
  type: ChatType;
  title: string;
  owner: UserBrief | null;
  membersCount: number;
  createdAt: IsoDate;
}

// ───── События Socket.io ─────

export interface ChatMessageEvent {
  chatId: string;
  message: MessageDto;
}

export interface ChatReadEvent {
  chatId: string;
  userId: string;
  seq: number;
  at: IsoDate;
}

export interface ChatTypingEvent {
  chatId: string;
  userId: string;
  name: string;
  threadRootId: string | null;
}

export interface ChatChangedEvent {
  chatId: string;
  /** removed — текущий пользователь больше не участник или чат удалён. */
  kind: 'updated' | 'members' | 'removed' | 'state';
}

/** Клиент → сервер. */
export const MESSENGER_CLIENT_EVENTS = {
  typing: 'chat:typing',
} as const;

export const typingEventSchema = z.object({
  chatId: idSchema,
  threadRootId: idSchema.nullable().default(null),
});

// ───── Схемы запросов ─────

const title = z.string().trim().min(1, 'Укажите название').max(100, 'Не длиннее 100 символов');
const description = z.string().trim().max(1000, 'Не длиннее 1000 символов');

export const createChatSchema = z.object({
  type: z.enum(['group', 'channel']),
  title,
  description: description.default(''),
  avatarFileId: idSchema.nullable().default(null),
  memberIds: z.array(idSchema).max(MESSENGER_LIMITS.membersPerRequest).default([]),
  whoCanInvite: z.enum(CHAT_POLICIES).default('all'),
  isPublic: z.boolean().default(false),
});
export type CreateChatInput = z.input<typeof createChatSchema>;

export const openDirectSchema = z.object({ userId: idSchema });

export const updateChatSchema = z
  .object({
    title,
    description,
    avatarFileId: idSchema.nullable(),
    whoCanPost: z.enum(CHAT_POLICIES),
    whoCanInvite: z.enum(CHAT_POLICIES),
    isPublic: z.boolean(),
  })
  .partial();
export type UpdateChatInput = z.infer<typeof updateChatSchema>;

export const addMembersSchema = z.object({
  userIds: z.array(idSchema).min(1, 'Выберите участников').max(MESSENGER_LIMITS.membersPerRequest),
});

export const memberRoleSchema = z.object({ role: z.enum(['admin', 'member']) });
export const transferOwnerSchema = z.object({ userId: idSchema });

export const chatStateSchema = z
  .object({
    pinned: z.boolean(),
    archived: z.boolean(),
    markedUnread: z.boolean(),
    /** null — включить уведомления обратно. */
    mute: z.enum(MUTE_OPTIONS).nullable(),
  })
  .partial();
export type ChatStateInput = z.infer<typeof chatStateSchema>;

export const readChatSchema = z.object({ seq: z.number().int().min(0) });

const seqParam = z.coerce.number().int().min(0).optional();

export const messageListQuerySchema = z.object({
  before: seqParam,
  after: seqParam,
  /** Окно вокруг сообщения: переход из поиска, по ссылке, к первому непрочитанному. */
  around: seqParam,
  threadRootId: idSchema.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MESSENGER_LIMITS.maxPageSize)
    .default(MESSENGER_LIMITS.pageSize),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

const attachmentInput = z.object({
  fileId: idSchema,
  width: z.number().int().min(1).max(20_000).nullable().default(null),
  height: z.number().int().min(1).max(20_000).nullable().default(null),
});

const voiceInput = z.object({
  fileId: idSchema,
  duration: z.number().min(0.3).max(MESSENGER_LIMITS.voiceMaxSeconds),
  waveform: z.array(z.number().int().min(0).max(100)).max(64),
});

export const sendMessageSchema = z
  .object({
    /** Идентификатор от клиента: повторная отправка не создаёт дубль. */
    clientId: z.string().uuid(),
    content: richTextSchema.nullable().default(null),
    attachments: z.array(attachmentInput).max(MESSENGER_LIMITS.attachmentsPerMessage).default([]),
    voice: voiceInput.nullable().default(null),
    replyToId: idSchema.nullable().default(null),
    threadRootId: idSchema.nullable().default(null),
    /** Адрес для карточки ссылки; null — карточку убрали или ссылок нет. */
    linkPreviewUrl: z.string().url().max(2000).nullable().default(null),
  })
  .refine((value) => value.content !== null || value.attachments.length > 0 || value.voice, {
    message: 'Пустое сообщение',
    path: ['content'],
  });
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const editMessageSchema = z.object({ content: richTextSchema });

export const reactionSchema = z.object({
  emoji: z.string().min(1).max(16),
});

export const pinMessageSchema = z.object({ pinned: z.boolean() });

export const forwardSchema = z.object({
  messageIds: z.array(idSchema).min(1).max(MESSENGER_LIMITS.forwardMessages),
  chatIds: z.array(idSchema).min(1, 'Выберите чат').max(MESSENGER_LIMITS.forwardChats),
});
export type ForwardInput = z.infer<typeof forwardSchema>;

export const deleteMessagesSchema = z.object({
  messageIds: z.array(idSchema).min(1).max(MESSENGER_LIMITS.forwardMessages),
});

export const draftSchema = z.object({ content: richTextSchema.nullable() });

const folderName = z
  .string()
  .trim()
  .min(1, 'Укажите название')
  .max(
    MESSENGER_LIMITS.folderNameLength,
    `Не длиннее ${MESSENGER_LIMITS.folderNameLength} символов`,
  );

export const folderSchema = z.object({
  name: folderName,
  emoji: z.string().max(16).default('📁'),
  chatIds: z.array(idSchema).max(500).optional(),
});
export type FolderInput = z.input<typeof folderSchema>;

export const folderOrderSchema = z.object({
  ids: z.array(idSchema).max(MESSENGER_LIMITS.foldersPerUser),
});

export const folderChatSchema = z.object({ chatId: idSchema, add: z.boolean() });

const searchText = z.string().trim().min(2, 'Введите не меньше двух символов').max(100);
const isoDate = z.string().datetime({ offset: true });

export const messengerSearchSchema = z.object({ q: searchText });

export const chatSearchSchema = z.object({
  q: z.string().trim().max(100).default(''),
  authorId: idSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(['files', 'links', 'voice']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ChatSearchQuery = z.infer<typeof chatSearchSchema>;

export const attachmentListSchema = z.object({
  tab: z.enum(ATTACHMENT_TABS),
  before: seqParam,
  limit: z.coerce.number().int().min(1).max(100).default(40),
});

export const channelCatalogSchema = z.object({ search: z.string().trim().max(100).optional() });

export const linkPreviewQuerySchema = z.object({ url: z.string().url().max(2000) });

export const entityPreviewSchema = z.object({
  type: z.enum(['task', 'payment', 'counterparty']),
  id: idSchema,
});

export const syncQuerySchema = z.object({ after: z.coerce.number().int().min(0) });

/** Ответ GET /messenger/sync: что пришло, пока клиент был без связи. */
export interface MessengerSync {
  messages: MessageDto[];
  /** Пропущено слишком много — клиенту проще перечитать открытый чат целиком. */
  reset: boolean;
}

/** Настройки уведомлений мессенджера в профиле. */
export interface MessengerPrefs {
  sound: boolean;
  /** Показывать текст сообщения в уведомлении. */
  preview: boolean;
  /** Уведомлять о сообщениях в группах и каналах. */
  groups: boolean;
}
export const DEFAULT_MESSENGER_PREFS: MessengerPrefs = { sound: true, preview: true, groups: true };

/** Ссылка на сообщение внутри системы. */
export const messageLink = (chatId: string, messageId?: string) =>
  messageId ? `/messenger/${chatId}?m=${messageId}` : `/messenger/${chatId}`;
