import type {
  AdminChatItem,
  AttachmentTab,
  ChannelCatalogItem,
  ChatAttachmentPage,
  ChatDetail,
  ChatDto,
  ChatSearchQuery,
  ChatStateInput,
  CreateChatInput,
  EntityPreview,
  FileDto,
  FolderDto,
  FolderInput,
  LinkPreview,
  MessageDto,
  MessagePage,
  MessageReader,
  MessageSearchHit,
  MessengerSearchResult,
  MessengerSync,
  Paginated,
  PresenceDto,
  RichTextInput,
  SendMessageInput,
  UpdateChatInput,
} from '@crm/shared';
import { del, get, patch, post, put } from '@/lib/http';

const base = '/messenger';

export interface MessageListParams {
  before?: number;
  after?: number;
  around?: number;
  threadRootId?: string;
  limit?: number;
}

function clean(params: object): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number') result[key] = value;
    else if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const messengerApi = {
  chats: () => get<ChatDto[]>(`${base}/chats`),
  chat: (id: string) => get<ChatDetail>(`${base}/chats/${id}`),
  createChat: (input: CreateChatInput) => post<ChatDetail>(`${base}/chats`, input),
  openDirect: (userId: string) => post<ChatDetail>(`${base}/chats/direct`, { userId }),
  updateChat: (id: string, input: UpdateChatInput) =>
    patch<ChatDetail>(`${base}/chats/${id}`, input),
  deleteChat: (id: string) => del(`${base}/chats/${id}`),
  setState: (id: string, input: ChatStateInput) =>
    patch<ChatDto>(`${base}/chats/${id}/state`, input),
  read: (id: string, seq: number) => post<void>(`${base}/chats/${id}/read`, { seq }),
  saveDraft: (id: string, content: RichTextInput | null) =>
    put<void>(`${base}/chats/${id}/draft`, { content }),

  addMembers: (id: string, userIds: string[]) =>
    post<ChatDetail>(`${base}/chats/${id}/members`, { userIds }),
  removeMember: async (id: string, userId: string): Promise<void> => {
    await del(`${base}/chats/${id}/members/${userId}`);
  },
  setRole: (id: string, userId: string, role: 'admin' | 'member') =>
    patch<ChatDetail>(`${base}/chats/${id}/members/${userId}`, { role }),
  transfer: (id: string, userId: string) =>
    post<ChatDetail>(`${base}/chats/${id}/transfer`, { userId }),
  leave: (id: string) => post<void>(`${base}/chats/${id}/leave`),
  join: (id: string) => post<ChatDetail>(`${base}/chats/${id}/join`),

  messages: (chatId: string, params: MessageListParams) =>
    get<MessagePage>(`${base}/chats/${chatId}/messages`, { params: clean(params) }),
  message: (id: string) => get<MessageDto>(`${base}/messages/${id}`),
  send: (chatId: string, input: SendMessageInput) =>
    post<MessageDto>(`${base}/chats/${chatId}/messages`, input),
  edit: (id: string, content: RichTextInput) =>
    patch<MessageDto>(`${base}/messages/${id}`, { content }),
  remove: (messageIds: string[]) => post<void>(`${base}/messages/delete`, { messageIds }),
  react: (id: string, emoji: string) =>
    post<MessageDto>(`${base}/messages/${id}/reactions`, { emoji }),
  pin: (id: string, pinned: boolean) => post<MessageDto>(`${base}/messages/${id}/pin`, { pinned }),
  forward: (messageIds: string[], chatIds: string[]) =>
    post<void>(`${base}/messages/forward`, { messageIds, chatIds }),
  readers: (id: string) => get<MessageReader[]>(`${base}/messages/${id}/readers`),
  listened: (id: string) => post<void>(`${base}/messages/${id}/listened`),
  pinned: (chatId: string) => get<MessageDto[]>(`${base}/chats/${chatId}/pinned`),
  attachments: (chatId: string, tab: AttachmentTab, before?: number) =>
    get<ChatAttachmentPage>(`${base}/chats/${chatId}/attachments`, {
      params: clean({ tab, before }),
    }),
  searchChat: (chatId: string, query: Partial<ChatSearchQuery>) =>
    get<MessageSearchHit[]>(`${base}/chats/${chatId}/search`, { params: clean(query) }),

  uploadVoice: (blob: Blob, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('file', blob, 'voice');
    return post<FileDto>(`${base}/voice`, form, { signal });
  },

  folders: () => get<FolderDto[]>(`${base}/folders`),
  createFolder: (input: FolderInput) => post<FolderDto[]>(`${base}/folders`, input),
  updateFolder: (id: string, input: FolderInput) =>
    patch<FolderDto[]>(`${base}/folders/${id}`, input),
  deleteFolder: async (id: string): Promise<void> => {
    await del(`${base}/folders/${id}`);
  },
  reorderFolders: (ids: string[]) => put<FolderDto[]>(`${base}/folders/order`, { ids }),
  setFolderChat: (folderId: string, chatId: string, add: boolean) =>
    post<FolderDto[]>(`${base}/folders/${folderId}/chats`, { chatId, add }),

  search: (q: string) => get<MessengerSearchResult>(`${base}/search`, { params: { q } }),
  channels: (search?: string) =>
    get<ChannelCatalogItem[]>(`${base}/channels`, { params: clean({ search }) }),
  presence: () => get<PresenceDto>(`${base}/presence`),
  sync: (after: number) => get<MessengerSync>(`${base}/sync`, { params: { after } }),
  linkPreview: (url: string) =>
    get<{ preview: LinkPreview | null }>(`${base}/link-preview`, { params: { url } }).then(
      (r) => r.preview,
    ),
  entityPreview: (type: EntityPreview['type'], id: string) =>
    get<EntityPreview>(`${base}/entity-preview`, { params: { type, id } }),

  adminChats: (page: number, limit: number) =>
    get<Paginated<AdminChatItem>>(`${base}/admin/chats`, { params: { page, limit } }),
  adminDeleteChat: (id: string) => del(`${base}/admin/chats/${id}`),
};

/** Картинка карточки ссылки грузится через сервер: внешние адреса закрыты политикой безопасности. */
export const linkImageUrl = (url: string) =>
  `/api/messenger/link-image?url=${encodeURIComponent(url)}`;

export const messengerKeys = {
  all: ['messenger'] as const,
  chats: ['messenger', 'chats'] as const,
  chat: (id: string) => ['messenger', 'chat', id] as const,
  folders: ['messenger', 'folders'] as const,
  pinned: (chatId: string) => ['messenger', 'pinned', chatId] as const,
  attachments: (chatId: string, tab: AttachmentTab) =>
    ['messenger', 'attachments', chatId, tab] as const,
  readers: (messageId: string) => ['messenger', 'readers', messageId] as const,
  search: (q: string) => ['messenger', 'search', q] as const,
  chatSearch: (chatId: string, params: unknown) =>
    ['messenger', 'chat-search', chatId, params] as const,
  channels: (search: string) => ['messenger', 'channels', search] as const,
  linkPreview: (url: string) => ['messenger', 'link-preview', url] as const,
  entity: (type: string, id: string) => ['messenger', 'entity', type, id] as const,
  adminChats: (page: number) => ['messenger', 'admin-chats', page] as const,
};
