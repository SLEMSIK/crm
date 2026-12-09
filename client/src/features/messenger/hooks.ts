import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  MESSENGER_CLIENT_EVENTS,
  MUTE_FOREVER_MS,
  isMuted,
  messageLink,
  type ChatDto,
  type ChatStateInput,
  type ChatUser,
} from '@crm/shared';
import { useCurrentUser } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import { getSocket } from '@/lib/socket';
import { messengerApi, messengerKeys } from './api';
import { lastSeenLabel } from './format';
import { noteSeq, patchChat } from './realtime';
import { useMessengerStore, type TypingUser } from './store';

/** Список чатов пользователя: целиком, порядок и счётчики обновляются по событиям сокета. */
export function useChats() {
  return useQuery({
    queryKey: messengerKeys.chats,
    queryFn: async () => {
      const chats = await messengerApi.chats();
      for (const chat of chats) if (chat.lastMessage) noteSeq(chat.lastMessage.seq);
      return chats;
    },
    staleTime: 60_000,
  });
}

export function useChatDetail(chatId: string | null) {
  return useQuery({
    queryKey: messengerKeys.chat(chatId ?? ''),
    queryFn: () => messengerApi.chat(chatId ?? ''),
    enabled: chatId !== null,
    retry: false,
  });
}

export function useFolders() {
  return useQuery({ queryKey: messengerKeys.folders, queryFn: messengerApi.folders });
}

/** Чат считается непрочитанным в общем счётчике, если он не в архиве и не без звука. */
export const countsAsUnread = (chat: ChatDto): boolean =>
  (chat.unreadCount > 0 || chat.markedUnread) && !chat.archived && !isMuted(chat.mutedUntil);

/** Число чатов с непрочитанным — для пункта меню и заголовка вкладки. */
export function useUnreadChatsCount(): number {
  const { data } = useChats();
  return useMemo(() => (data ?? []).filter(countsAsUnread).length, [data]);
}

/** Текущий пользователь в виде участника переписки — для своих ещё не доставленных сообщений. */
export function useMe(): ChatUser {
  const user = useCurrentUser();
  return useMemo(
    () => ({
      id: user.id,
      email: user.email,
      lastName: user.lastName,
      firstName: user.firstName,
      middleName: user.middleName,
      avatarFileId: user.avatarFileId,
      position: user.position,
      departmentName: user.departmentName,
      status: user.status,
    }),
    [user],
  );
}

export function useOnline(userId: string | null | undefined): boolean {
  return useMessengerStore((state) => (userId ? state.online[userId] === true : false));
}

/** «в сети» / «был(а) …» для собеседника; свежие данные из сокета важнее загруженных. */
export function usePeerStatus(peer: { id: string; lastSeenAt: string | null } | null): string {
  const online = useOnline(peer?.id);
  const seen = useMessengerStore((state) => (peer ? state.lastSeen[peer.id] : undefined));
  if (!peer) return '';
  return lastSeenLabel(online, seen ?? peer.lastSeenAt);
}

const NO_TYPING: TypingUser[] = [];

export function useTyping(key: string): TypingUser[] {
  return useMessengerStore((state) => state.typing[key] ?? NO_TYPING);
}

let lastTypingAt = 0;
let lastTypingKey = '';

/** Сообщает «печатает…» не чаще раза в две секунды. */
export function emitTyping(chatId: string, threadRootId: string | null): void {
  const key = `${chatId}:${threadRootId ?? ''}`;
  const now = Date.now();
  if (key === lastTypingKey && now - lastTypingAt < 2000) return;
  lastTypingAt = now;
  lastTypingKey = key;
  getSocket()?.emit(MESSENGER_CLIENT_EVENTS.typing, { chatId, threadRootId });
}

const readTimers = new Map<string, ReturnType<typeof setTimeout>>();
const readTargets = new Map<string, number>();

/** Отмечает чат прочитанным до сообщения seq: счётчик гаснет сразу, запрос уходит с задержкой. */
export function markChatRead(queryClient: QueryClient, chatId: string, seq: number): void {
  const chat = queryClient
    .getQueryData<ChatDto[]>(messengerKeys.chats)
    ?.find((item) => item.id === chatId);
  if (chat && seq <= chat.lastReadSeq && chat.unreadCount === 0 && !chat.markedUnread) return;
  if ((readTargets.get(chatId) ?? 0) >= seq && readTimers.has(chatId)) return;
  readTargets.set(chatId, Math.max(readTargets.get(chatId) ?? 0, seq));
  const readAll = !chat?.lastMessage || seq >= chat.lastMessage.seq;
  patchChat(queryClient, chatId, (item) => ({
    ...item,
    lastReadSeq: Math.max(item.lastReadSeq, seq),
    unreadCount: readAll ? 0 : item.unreadCount,
    unreadMention: readAll ? false : item.unreadMention,
    markedUnread: false,
  }));
  if (readTimers.has(chatId)) return;
  readTimers.set(
    chatId,
    setTimeout(() => {
      readTimers.delete(chatId);
      const target = readTargets.get(chatId) ?? seq;
      void messengerApi
        .read(chatId, target)
        .catch(() => undefined)
        .finally(() => {
          const current = queryClient
            .getQueryData<ChatDto[]>(messengerKeys.chats)
            ?.find((item) => item.id === chatId);
          if (current && current.unreadCount > 0) {
            void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
          }
        });
    }, 400),
  );
}

/** Закрепить, заархивировать, отключить звук, пометить непрочитанным. */
export function useChatState() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, input }: { chatId: string; input: ChatStateInput }) =>
      messengerApi.setState(chatId, input),
    onMutate: ({ chatId, input }) => {
      patchChat(queryClient, chatId, (chat) => ({
        ...chat,
        pinned: input.pinned ?? chat.pinned,
        archived: input.archived ?? chat.archived,
        markedUnread: input.markedUnread ?? chat.markedUnread,
        mutedUntil:
          input.mute === undefined
            ? chat.mutedUntil
            : input.mute === null
              ? null
              : new Date(MUTE_FOREVER_MS).toISOString(),
      }));
    },
    onSuccess: (chat) => patchChat(queryClient, chat.id, (current) => ({ ...current, ...chat })),
    onError: (error) => {
      toast.error(getErrorMessage(error, 'Не удалось изменить чат'));
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    },
  });
}

/** Открывает личный чат с сотрудником (создаёт, если его ещё нет) и переходит в него. */
export function useOpenDirect() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useCallback(
    async (userId: string) => {
      try {
        const chat = await messengerApi.openDirect(userId);
        queryClient.setQueryData(messengerKeys.chat(chat.id), chat);
        void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
        void navigate(messageLink(chat.id));
      } catch (error) {
        toast.error(getErrorMessage(error, 'Не удалось открыть чат'));
      }
    },
    [navigate, queryClient],
  );
}
