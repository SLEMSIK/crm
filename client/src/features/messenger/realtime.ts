import type { QueryClient } from '@tanstack/react-query';
import type { Socket } from 'socket.io-client';
import { toast } from 'sonner';
import {
  SOCKET_EVENTS,
  isMuted,
  messageLink,
  shortName,
  type ChatChangedEvent,
  type ChatDetail,
  type ChatDto,
  type ChatMessageEvent,
  type ChatReadEvent,
  type ChatTypingEvent,
  type MessageDto,
  type PresenceEvent,
  type UserDto,
} from '@crm/shared';
import { playNotificationSound } from '@/features/notifications/alerts';
import { projectKeys } from '@/features/projects/api';
import { queryKeys } from '@/lib/queryClient';
import { messengerApi, messengerKeys } from './api';
import { applyIncoming, applyUpdate, closeFeed, openFeed, resendPending } from './feeds';
import { messagePreviewText } from './format';
import { clearTyping, feedKey, setTyping, useMessengerStore } from './store';

/** Наибольший номер сообщения, который видел клиент: с него догружаем после обрыва связи. */
let lastSeq = 0;

export function noteSeq(seq: number): void {
  if (seq > lastSeq && seq < Number.MAX_SAFE_INTEGER) lastSeq = seq;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Несколько событий подряд — один запрос списка. */
function refreshSoon(queryClient: QueryClient, queryKey: readonly unknown[], delay = 800): void {
  const id = JSON.stringify(queryKey);
  if (timers.has(id)) return;
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      void queryClient.invalidateQueries({ queryKey });
    }, delay),
  );
}

function patchChats(queryClient: QueryClient, change: (chats: ChatDto[]) => ChatDto[]): void {
  queryClient.setQueryData<ChatDto[]>(messengerKeys.chats, (chats) =>
    chats ? change(chats) : chats,
  );
}

export function patchChat(
  queryClient: QueryClient,
  chatId: string,
  change: (chat: ChatDto) => ChatDto,
): void {
  patchChats(queryClient, (chats) =>
    chats.map((chat) => (chat.id === chatId ? change(chat) : chat)),
  );
  queryClient.setQueryData<ChatDetail>(messengerKeys.chat(chatId), (chat) =>
    chat ? { ...chat, ...change(chat) } : chat,
  );
}

function chatOnScreen(chatId: string): boolean {
  return (
    useMessengerStore.getState().activeChatId === chatId &&
    document.visibilityState === 'visible' &&
    document.hasFocus()
  );
}

function notifyAboutMessage(
  queryClient: QueryClient,
  message: MessageDto,
  navigate: (to: string) => void,
): void {
  const me = queryClient.getQueryData<UserDto | null>(queryKeys.me);
  if (!me || !message.author || message.author.id === me.id) return;
  if (message.kind === 'system' || message.threadRootId) return;
  // Упоминания и ответы приходят отдельным уведомлением в колокольчик.
  if (message.mentionIds.includes(me.id) || message.replyTo?.authorId === me.id) return;
  const chat = queryClient
    .getQueryData<ChatDto[]>(messengerKeys.chats)
    ?.find((item) => item.id === message.chatId);
  if (!chat || chat.archived || isMuted(chat.mutedUntil) || chatOnScreen(chat.id)) return;
  const prefs = me.notificationPrefs;
  if (chat.type !== 'direct' && !prefs.messenger.groups) return;

  const title =
    chat.type === 'direct'
      ? shortName(message.author)
      : `${shortName(message.author)} · ${chat.title}`;
  const body = prefs.messenger.preview ? messagePreviewText(message) : 'Новое сообщение';
  const open = () => navigate(messageLink(chat.id));
  toast(title, {
    id: `chat-${chat.id}`,
    description: body,
    action: { label: 'Открыть', onClick: open },
  });
  if (prefs.messenger.sound) playNotificationSound();
  if (
    prefs.browser &&
    'Notification' in window &&
    Notification.permission === 'granted' &&
    !(document.visibilityState === 'visible' && document.hasFocus())
  ) {
    try {
      const popup = new Notification(title, { body, tag: `chat-${chat.id}` });
      popup.onclick = () => {
        window.focus();
        popup.close();
        open();
      };
    } catch {
      // Некоторые браузеры разрешают уведомления только из service worker.
    }
  }
}

function onMessage(
  queryClient: QueryClient,
  message: MessageDto,
  navigate: ((to: string) => void) | null,
): void {
  noteSeq(message.seq);
  applyIncoming(message);
  if (message.author) clearTyping(feedKey(message.chatId, message.threadRootId), message.author.id);
  if (message.threadRootId) return;

  const me = queryClient.getQueryData<UserDto | null>(queryKeys.me);
  const chats = queryClient.getQueryData<ChatDto[]>(messengerKeys.chats);
  if (chats && !chats.some((chat) => chat.id === message.chatId)) {
    void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
  } else {
    patchChat(queryClient, message.chatId, (chat) => {
      if (chat.lastMessage && chat.lastMessage.seq >= message.seq) return chat;
      const mine = message.author?.id === me?.id;
      const counts = !mine && message.kind !== 'system';
      return {
        ...chat,
        lastMessage: {
          id: message.id,
          seq: message.seq,
          kind: message.kind,
          authorId: message.author?.id ?? null,
          authorName: message.author ? shortName(message.author) : '',
          text: messagePreviewText(message),
          createdAt: message.createdAt,
          deleted: message.deleted,
        },
        activityAt: message.createdAt,
        unreadCount: chat.unreadCount + (counts ? 1 : 0),
        unreadMention:
          chat.unreadMention ||
          (counts && me !== null && me !== undefined && message.mentionIds.includes(me.id)) ||
          (counts && message.mentionAll),
        lastReadSeq: mine ? message.seq : chat.lastReadSeq,
      };
    });
  }
  if (navigate) notifyAboutMessage(queryClient, message, navigate);
}

/** Подписывает мессенджер на события сокета. Вызывается один раз на подключение. */
export function bindMessenger(
  socket: Socket,
  queryClient: QueryClient,
  userId: string,
  navigate: (to: string) => void,
): void {
  let wasConnected = false;

  const loadPresence = () => {
    void messengerApi
      .presence()
      .then(({ online }) => {
        useMessengerStore.setState({
          online: Object.fromEntries(online.map((id) => [id, true])),
        });
      })
      .catch(() => undefined);
  };

  /** Связь вернулась: догружаем пропущенное и досылаем неотправленное. */
  const catchUp = async () => {
    try {
      const { messages, reset } = await messengerApi.sync(lastSeq);
      if (reset) {
        const { feeds } = useMessengerStore.getState();
        for (const key of Object.keys(feeds)) {
          const [chatId = '', threadRootId = null] = key.split(':');
          void openFeed(chatId, threadRootId);
        }
      } else {
        for (const message of messages) onMessage(queryClient, message, null);
      }
    } catch {
      // Не получилось — список чатов всё равно перезапросится ниже.
    }
    void queryClient.invalidateQueries({ queryKey: messengerKeys.all });
    resendPending();
  };

  socket.on('connect', () => {
    useMessengerStore.setState({ connected: true });
    loadPresence();
    if (wasConnected) void catchUp();
    wasConnected = true;
  });
  socket.on('disconnect', () => {
    useMessengerStore.setState({ connected: false, typing: {} });
  });

  socket.on(SOCKET_EVENTS.presence, (event: PresenceEvent) => {
    useMessengerStore.setState((state) => ({
      online: { ...state.online, [event.userId]: event.online },
      lastSeen: { ...state.lastSeen, [event.userId]: event.lastSeenAt },
    }));
  });

  socket.on(SOCKET_EVENTS.chatMessage, (event: ChatMessageEvent) => {
    onMessage(queryClient, event.message, navigate);
  });

  socket.on(SOCKET_EVENTS.chatMessageUpdated, (event: ChatMessageEvent) => {
    applyUpdate(event.message);
    void queryClient.invalidateQueries({ queryKey: messengerKeys.pinned(event.chatId) });
    refreshSoon(queryClient, messengerKeys.chat(event.chatId));
    const chat = queryClient
      .getQueryData<ChatDto[]>(messengerKeys.chats)
      ?.find((item) => item.id === event.chatId);
    if (chat?.lastMessage?.id === event.message.id) refreshSoon(queryClient, messengerKeys.chats);
  });

  socket.on(SOCKET_EVENTS.chatRead, (event: ChatReadEvent) => {
    if (event.userId === userId) {
      // Прочитано в другой вкладке или на другом устройстве.
      refreshSoon(queryClient, messengerKeys.chats, 300);
      return;
    }
    patchChats(queryClient, (chats) =>
      chats.map((chat) =>
        chat.id === event.chatId
          ? { ...chat, othersReadSeq: Math.max(chat.othersReadSeq, event.seq) }
          : chat,
      ),
    );
    queryClient.setQueryData<ChatDetail>(messengerKeys.chat(event.chatId), (chat) =>
      chat
        ? {
            ...chat,
            othersReadSeq: Math.max(chat.othersReadSeq, event.seq),
            members: chat.members.map((member) =>
              member.user.id === event.userId
                ? {
                    ...member,
                    lastReadSeq: Math.max(member.lastReadSeq, event.seq),
                    lastReadAt: event.at,
                  }
                : member,
            ),
          }
        : chat,
    );
  });

  socket.on(SOCKET_EVENTS.chatTyping, (event: ChatTypingEvent) => {
    if (event.userId === userId) return;
    setTyping(feedKey(event.chatId, event.threadRootId), {
      userId: event.userId,
      name: event.name,
    });
  });

  socket.on(SOCKET_EVENTS.chatChanged, (event: ChatChangedEvent) => {
    if (event.kind === 'removed') {
      patchChats(queryClient, (chats) => chats.filter((chat) => chat.id !== event.chatId));
      queryClient.removeQueries({ queryKey: messengerKeys.chat(event.chatId) });
      closeFeed(event.chatId);
      queryClient.removeQueries({ queryKey: projectKeys.byChat(event.chatId) });
    } else if (event.chatId) {
      refreshSoon(queryClient, messengerKeys.chat(event.chatId), 200);
      // Чат проекта: его сведения и статус «в архиве» меняются тем же событием.
      const detail = queryClient.getQueryData<ChatDetail>(messengerKeys.chat(event.chatId));
      if (detail?.type === 'project') {
        refreshSoon(queryClient, projectKeys.byChat(event.chatId), 200);
      }
    }
    // Состав проектов пользователя мог измениться — список для форм задач и встреч.
    refreshSoon(queryClient, projectKeys.list, 400);
    refreshSoon(queryClient, messengerKeys.chats, 200);
    refreshSoon(queryClient, messengerKeys.folders, 200);
  });
}
