import { toast } from 'sonner';
import {
  MESSENGER_LIMITS,
  type ChatUser,
  type MessageAttachment,
  type MessageDto,
  type MessageRef,
  type RichTextInput,
  type SendMessageInput,
} from '@crm/shared';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { messengerApi } from './api';
import {
  FEED_START_INDEX,
  PENDING_SEQ,
  feedKey,
  useMessengerStore,
  type Feed,
  type ViewMessage,
} from './store';

const LIMIT = MESSENGER_LIMITS.pageSize;

function patchFeed(key: string, change: (feed: Feed) => Feed): void {
  useMessengerStore.setState((state) => {
    const feed = state.feeds[key];
    if (!feed) return state;
    const next = change(feed);
    return next === feed ? state : { feeds: { ...state.feeds, [key]: next } };
  });
}

const getFeed = (key: string): Feed | undefined => useMessengerStore.getState().feeds[key];

const isPending = (message: ViewMessage) => message.sendState !== undefined;

/** Настоящие сообщения по порядку, недоставленные свои — в конце. */
function ordered(items: ViewMessage[]): ViewMessage[] {
  const real = items.filter((item) => !isPending(item)).sort((a, b) => a.seq - b.seq);
  return [...real, ...items.filter(isPending)];
}

export interface OpenOptions {
  /** Окно вокруг сообщения с этим номером. */
  aroundSeq?: number;
  targetId?: string | null;
  unreadFromSeq?: number | null;
}

/** Загружает окно ленты заново: последние сообщения или окно вокруг нужного. */
export async function openFeed(
  chatId: string,
  threadRootId: string | null,
  options: OpenOptions = {},
): Promise<void> {
  const key = feedKey(chatId, threadRootId);
  const previous = getFeed(key);
  const epoch = (previous?.epoch ?? 0) + 1;
  const pending = previous?.items.filter(isPending) ?? [];
  useMessengerStore.setState((state) => ({
    feeds: {
      ...state.feeds,
      [key]: {
        status: 'loading',
        items: [],
        hasBefore: false,
        hasAfter: false,
        loadingBefore: false,
        loadingAfter: false,
        firstIndex: FEED_START_INDEX,
        epoch,
        targetId: options.targetId ?? null,
        unreadFromSeq: options.unreadFromSeq ?? null,
      },
    },
  }));
  try {
    const page = await messengerApi.messages(chatId, {
      threadRootId: threadRootId ?? undefined,
      around: options.aroundSeq,
      limit: LIMIT,
    });
    patchFeed(key, (feed) =>
      feed.epoch !== epoch
        ? feed
        : {
            ...feed,
            status: 'ready',
            items: page.hasAfter ? page.items : [...page.items, ...pending],
            hasBefore: page.hasBefore,
            hasAfter: page.hasAfter,
          },
    );
  } catch {
    patchFeed(key, (feed) => (feed.epoch === epoch ? { ...feed, status: 'error' } : feed));
  }
}

export function closeFeed(key: string): void {
  useMessengerStore.setState((state) => {
    if (!state.feeds[key]) return state;
    const feeds = { ...state.feeds };
    delete feeds[key];
    return { feeds };
  });
}

export async function loadOlder(chatId: string, threadRootId: string | null): Promise<void> {
  const key = feedKey(chatId, threadRootId);
  const feed = getFeed(key);
  const first = feed?.items.find((item) => !isPending(item));
  if (!feed || feed.status !== 'ready' || !feed.hasBefore || feed.loadingBefore || !first) return;
  const { epoch } = feed;
  patchFeed(key, (current) => ({ ...current, loadingBefore: true }));
  try {
    const page = await messengerApi.messages(chatId, {
      threadRootId: threadRootId ?? undefined,
      before: first.seq,
      limit: LIMIT,
    });
    patchFeed(key, (current) => {
      if (current.epoch !== epoch) return current;
      const known = new Set(current.items.map((item) => item.id));
      const fresh = page.items.filter((item) => !known.has(item.id));
      return {
        ...current,
        items: [...fresh, ...current.items],
        firstIndex: current.firstIndex - fresh.length,
        hasBefore: page.hasBefore,
        loadingBefore: false,
      };
    });
  } catch {
    patchFeed(key, (current) => ({ ...current, loadingBefore: false }));
  }
}

export async function loadNewer(chatId: string, threadRootId: string | null): Promise<void> {
  const key = feedKey(chatId, threadRootId);
  const feed = getFeed(key);
  const real = feed?.items.filter((item) => !isPending(item)) ?? [];
  const last = real[real.length - 1];
  if (!feed || feed.status !== 'ready' || !feed.hasAfter || feed.loadingAfter || !last) return;
  const { epoch } = feed;
  patchFeed(key, (current) => ({ ...current, loadingAfter: true }));
  try {
    const page = await messengerApi.messages(chatId, {
      threadRootId: threadRootId ?? undefined,
      after: last.seq,
      limit: LIMIT,
    });
    patchFeed(key, (current) => {
      if (current.epoch !== epoch) return current;
      const known = new Set(current.items.map((item) => item.id));
      return {
        ...current,
        items: ordered([...current.items, ...page.items.filter((item) => !known.has(item.id))]),
        hasAfter: page.hasAfter,
        loadingAfter: false,
      };
    });
  } catch {
    patchFeed(key, (current) => ({ ...current, loadingAfter: false }));
  }
}

/** Новое сообщение из сокета, ответа сервера или догрузки после обрыва связи. */
export function applyIncoming(message: MessageDto): void {
  patchFeed(feedKey(message.chatId, message.threadRootId), (feed) => {
    if (feed.status !== 'ready') return feed;
    const index = feed.items.findIndex(
      (item) =>
        item.id === message.id || (message.clientId !== null && item.clientId === message.clientId),
    );
    if (index >= 0) {
      const items = feed.items.slice();
      items[index] = message;
      return { ...feed, items: ordered(items) };
    }
    // Смотрим старую часть переписки: новое подгрузится, когда долистаем вниз.
    if (feed.hasAfter) return feed;
    return { ...feed, items: ordered([...feed.items, message]) };
  });
}

/** Сообщение изменилось: правка, реакции, закрепление, удаление, счётчик обсуждения. */
export function applyUpdate(message: MessageDto): void {
  patchFeed(feedKey(message.chatId, message.threadRootId), (feed) => {
    const index = feed.items.findIndex((item) => item.id === message.id);
    if (index < 0) return feed;
    const items = feed.items.slice();
    const previous = items[index];
    // Событие общее для всех участников: личную отметку «прослушано» не затираем.
    items[index] = { ...message, listened: message.listened || Boolean(previous?.listened) };
    return { ...feed, items };
  });
}

export function patchMessage(
  chatId: string,
  threadRootId: string | null,
  messageId: string,
  change: (message: ViewMessage) => ViewMessage,
): void {
  patchFeed(feedKey(chatId, threadRootId), (feed) => ({
    ...feed,
    items: feed.items.map((item) => (item.id === messageId ? change(item) : item)),
  }));
}

export interface OutgoingMessage {
  content: RichTextInput | null;
  /** Текст без разметки — для показа до ответа сервера. */
  text: string;
  attachments: MessageAttachment[];
  voice: MessageAttachment | null;
  replyTo: MessageRef | null;
  linkPreviewUrl: string | null;
}

async function deliver(chatId: string, key: string, input: SendMessageInput): Promise<void> {
  try {
    applyIncoming(await messengerApi.send(chatId, input));
  } catch (error) {
    const rejected = isApiError(error) && error.status >= 400 && error.status < 500;
    patchFeed(key, (feed) => ({
      ...feed,
      items: feed.items.map((item) =>
        item.clientId === input.clientId && isPending(item)
          ? { ...item, sendState: 'failed' as const, rejected }
          : item,
      ),
    }));
    // Обрыв связи виден по значку у сообщения; отказ сервера объясняем словами.
    if (rejected) toast.error(getErrorMessage(error, 'Сообщение не отправлено'));
  }
}

/** Оптимистичная отправка: сообщение сразу в ленте с часиками. */
export async function sendMessage(
  me: ChatUser,
  chatId: string,
  threadRootId: string | null,
  draft: OutgoingMessage,
): Promise<void> {
  const key = feedKey(chatId, threadRootId);
  if (getFeed(key)?.hasAfter) await openFeed(chatId, threadRootId);
  const clientId = crypto.randomUUID();
  const input: SendMessageInput = {
    clientId,
    content: draft.content,
    attachments: draft.attachments.map((file) => ({
      fileId: file.id,
      width: file.width,
      height: file.height,
    })),
    voice:
      draft.voice?.voice != null
        ? {
            fileId: draft.voice.id,
            duration: draft.voice.voice.duration,
            waveform: draft.voice.voice.waveform,
          }
        : null,
    replyToId: draft.replyTo?.id ?? null,
    threadRootId,
    linkPreviewUrl: draft.linkPreviewUrl,
  };
  const optimistic: ViewMessage = {
    id: clientId,
    chatId,
    seq: PENDING_SEQ,
    clientId,
    kind: draft.voice ? 'voice' : 'text',
    author: me,
    content: draft.content ? { json: draft.content.json, html: draft.content.html } : null,
    text: draft.text,
    attachments: draft.voice ? [draft.voice] : draft.attachments,
    replyTo: draft.replyTo,
    threadRootId,
    threadCount: 0,
    threadLastAt: null,
    threadUsers: [],
    forwardedFrom: null,
    mentionIds: [],
    mentionAll: false,
    reactions: [],
    linkPreview: null,
    payload: null,
    pinned: false,
    views: 0,
    listened: false,
    editedAt: null,
    deleted: false,
    createdAt: new Date().toISOString(),
    sendState: 'sending',
    outgoing: input,
  };
  patchFeed(key, (feed) => ({ ...feed, items: [...feed.items, optimistic] }));
  await deliver(chatId, key, input);
}

/** «Повторить»: тот же clientId, поэтому дубль на сервере не появится. */
export function retryMessage(chatId: string, threadRootId: string | null, clientId: string): void {
  const key = feedKey(chatId, threadRootId);
  const message = getFeed(key)?.items.find((item) => item.clientId === clientId && isPending(item));
  if (!message?.outgoing) return;
  patchFeed(key, (feed) => ({
    ...feed,
    items: feed.items.map((item) =>
      item === message ? { ...item, sendState: 'sending' as const } : item,
    ),
  }));
  void deliver(chatId, key, message.outgoing);
}

export function discardMessage(
  chatId: string,
  threadRootId: string | null,
  clientId: string,
): void {
  patchFeed(feedKey(chatId, threadRootId), (feed) => ({
    ...feed,
    items: feed.items.filter((item) => !(item.clientId === clientId && isPending(item))),
  }));
}

/** После восстановления связи недоставленное отправляется само. */
export function resendPending(): void {
  const { feeds } = useMessengerStore.getState();
  for (const [key, feed] of Object.entries(feeds)) {
    for (const item of feed.items) {
      if (item.sendState === 'failed' && !item.rejected && item.outgoing && item.clientId) {
        const [chatId = '', threadRootId = null] = key.split(':');
        retryMessage(chatId, threadRootId, item.clientId);
      }
    }
  }
}
