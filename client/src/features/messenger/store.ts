import { create } from 'zustand';
import type { MessageDto, SendMessageInput } from '@crm/shared';

/** Сообщение в ленте: настоящее или ещё не доставленное своё. */
export interface ViewMessage extends MessageDto {
  /** sending — часики, failed — «Не отправлено» с кнопкой «Повторить». */
  sendState?: 'sending' | 'failed';
  /** Сервер отказал (нет прав, лимит) — сам по себе повтор не поможет. */
  rejected?: boolean;
  /** Что отправлялось — для повтора. */
  outgoing?: SendMessageInput;
}

export interface Feed {
  status: 'loading' | 'ready' | 'error';
  items: ViewMessage[];
  hasBefore: boolean;
  hasAfter: boolean;
  loadingBefore: boolean;
  loadingAfter: boolean;
  /** Индекс первого элемента для виртуального списка: уменьшается при подгрузке вверх. */
  firstIndex: number;
  /** Меняется при полной перезагрузке окна — список пересоздаётся. */
  epoch: number;
  /** К какому сообщению прокрутить после загрузки и подсветить. */
  targetId: string | null;
  /** Граница «Новые сообщения»: всё, что позже этого номера, было непрочитано при открытии. */
  unreadFromSeq: number | null;
}

export interface TypingUser {
  userId: string;
  name: string;
}

interface MessengerState {
  feeds: Record<string, Feed>;
  online: Record<string, boolean>;
  lastSeen: Record<string, string | null>;
  typing: Record<string, TypingUser[]>;
  connected: boolean;
  /** Чат, открытый на экране: о сообщениях в нём не уведомляем, пока вкладка на виду. */
  activeChatId: string | null;
}

export const useMessengerStore = create<MessengerState>()(() => ({
  feeds: {},
  online: {},
  lastSeen: {},
  typing: {},
  connected: true,
  activeChatId: null,
}));

export const feedKey = (chatId: string, threadRootId: string | null = null) =>
  threadRootId ? `${chatId}:${threadRootId}` : chatId;

export const FEED_START_INDEX = 1_000_000;
/** Номер для ещё не доставленных сообщений: всегда в конце ленты. */
export const PENDING_SEQ = Number.MAX_SAFE_INTEGER;

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** «Печатает…» гаснет само через 5 секунд без новых событий. */
export function setTyping(key: string, user: TypingUser): void {
  const timerKey = `${key}|${user.userId}`;
  const previous = typingTimers.get(timerKey);
  if (previous) clearTimeout(previous);
  typingTimers.set(
    timerKey,
    setTimeout(() => clearTyping(key, user.userId), 5000),
  );
  useMessengerStore.setState((state) => {
    const list = state.typing[key] ?? [];
    if (list.some((item) => item.userId === user.userId)) return state;
    return { typing: { ...state.typing, [key]: [...list, user] } };
  });
}

export function clearTyping(key: string, userId: string): void {
  const timerKey = `${key}|${userId}`;
  const timer = typingTimers.get(timerKey);
  if (timer) clearTimeout(timer);
  typingTimers.delete(timerKey);
  useMessengerStore.setState((state) => {
    const list = state.typing[key];
    if (!list?.some((item) => item.userId === userId)) return state;
    return { typing: { ...state.typing, [key]: list.filter((item) => item.userId !== userId) } };
  });
}
