import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AtSign, ChevronDown, LoaderCircle, MessagesSquare } from 'lucide-react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import type { ChatDetail } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { messengerApi } from './api';
import { loadNewer, loadOlder, openFeed } from './feeds';
import { markChatRead } from './hooks';
import { MessageItem, type MessageActions } from './message-item';
import { feedKey, useMessengerStore, type ViewMessage } from './store';

export interface MessageFeedHandle {
  scrollToBottom: () => void;
  /** Прокрутить к сообщению и подсветить; если оно не загружено — открыть окно вокруг него. */
  jumpTo: (messageId: string) => void;
}

interface MessageFeedProps {
  chat: ChatDetail;
  threadRootId: string | null;
  meId: string;
  selectedIds: ReadonlySet<string>;
  actions: MessageActions;
  /** Сообщение оказалось ответом в обсуждении — открыть это обсуждение. */
  onOpenThread?: (rootId: string, messageId: string) => void;
}

const isReal = (message: ViewMessage) => message.sendState === undefined;

/** Лента сообщений: виртуальный список с подгрузкой в обе стороны. */
export const MessageFeed = forwardRef<MessageFeedHandle, MessageFeedProps>(
  ({ chat, threadRootId, meId, selectedIds, actions, onOpenThread }, ref) => {
    const queryClient = useQueryClient();
    const key = feedKey(chat.id, threadRootId);
    const feed = useMessengerStore((state) => state.feeds[key]);
    const virtuoso = useRef<VirtuosoHandle>(null);
    const [atBottom, setAtBottom] = useState(true);
    const [flashId, setFlashId] = useState<string | null>(null);
    const lastVisibleSeq = useRef(0);
    const main = threadRootId === null;

    const items = feed?.items;
    const ready = feed?.status === 'ready';

    /** Первое непрочитанное чужое сообщение на момент открытия — над ним разделитель. */
    const firstUnreadId = useMemo(() => {
      if (!items || feed?.unreadFromSeq == null) return null;
      const from = feed.unreadFromSeq;
      return (
        items.find((item) => isReal(item) && item.seq > from && item.author?.id !== meId)?.id ??
        null
      );
    }, [items, feed?.unreadFromSeq, meId]);

    const flash = useCallback((id: string) => {
      setFlashId(id);
      window.setTimeout(() => setFlashId((current) => (current === id ? null : current)), 2300);
    }, []);

    // После загрузки окна вокруг сообщения — подсветить его.
    const targetId = feed?.targetId ?? null;
    const epoch = feed?.epoch ?? 0;
    useEffect(() => {
      if (ready && targetId) flash(targetId);
    }, [ready, targetId, epoch, flash]);

    const markVisibleRead = useCallback(() => {
      if (!main || lastVisibleSeq.current === 0) return;
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      markChatRead(queryClient, chat.id, lastVisibleSeq.current);
    }, [chat.id, main, queryClient]);

    // Вернулись на вкладку — то, что на экране, считается прочитанным.
    useEffect(() => {
      const handler = () => window.setTimeout(markVisibleRead, 150);
      document.addEventListener('visibilitychange', handler);
      window.addEventListener('focus', handler);
      return () => {
        document.removeEventListener('visibilitychange', handler);
        window.removeEventListener('focus', handler);
      };
    }, [markVisibleRead]);

    const scrollToBottom = useCallback(() => {
      const current = useMessengerStore.getState().feeds[key];
      if (!current) return;
      if (current.hasAfter) {
        void openFeed(chat.id, threadRootId);
        return;
      }
      window.requestAnimationFrame(() => {
        virtuoso.current?.scrollToIndex({ index: 'LAST', align: 'end', behavior: 'auto' });
      });
    }, [chat.id, key, threadRootId]);

    const jumpTo = useCallback(
      (messageId: string) => {
        const current = useMessengerStore.getState().feeds[key];
        const index = current?.items.findIndex((item) => item.id === messageId) ?? -1;
        if (index >= 0) {
          virtuoso.current?.scrollToIndex({ index, align: 'center', behavior: 'smooth' });
          flash(messageId);
          return;
        }
        void messengerApi
          .message(messageId)
          .then((message) => {
            if (message.chatId !== chat.id) return;
            if (message.threadRootId !== threadRootId) {
              if (message.threadRootId) onOpenThread?.(message.threadRootId, message.id);
              return;
            }
            return openFeed(chat.id, threadRootId, { aroundSeq: message.seq, targetId: messageId });
          })
          .catch(() => undefined);
      },
      [chat.id, flash, key, onOpenThread, threadRootId],
    );

    useImperativeHandle(ref, () => ({ scrollToBottom, jumpTo }), [scrollToBottom, jumpTo]);

    const jumpToMention = () => {
      const from = chat.lastReadSeq;
      const mention = items?.find(
        (item) =>
          isReal(item) &&
          item.seq > from &&
          item.author?.id !== meId &&
          (item.mentionIds.includes(meId) || item.mentionAll),
      );
      if (mention) jumpTo(mention.id);
      else void openFeed(chat.id, null, { aroundSeq: from, unreadFromSeq: from });
    };

    if (!feed || feed.status === 'loading') {
      return (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          <LoaderCircle className="size-6 animate-spin" aria-label="Загрузка сообщений" />
        </div>
      );
    }
    if (feed.status === 'error') {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p className="text-sm text-muted-foreground">Не удалось загрузить сообщения</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void openFeed(chat.id, threadRootId)}
          >
            Повторить
          </Button>
        </div>
      );
    }
    if (feed.items.length === 0) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
          <MessagesSquare className="size-8" strokeWidth={1.5} aria-hidden />
          <p className="text-sm">
            {main ? 'Сообщений пока нет. Напишите первым.' : 'Ответов пока нет'}
          </p>
        </div>
      );
    }

    const list = feed.items;
    const targetIndex = feed.targetId ? list.findIndex((item) => item.id === feed.targetId) : -1;
    const unreadIndex = firstUnreadId ? list.findIndex((item) => item.id === firstUnreadId) : -1;
    const initial =
      targetIndex >= 0
        ? { index: targetIndex, align: 'center' as const }
        : unreadIndex >= 0
          ? { index: unreadIndex, align: 'start' as const }
          : { index: list.length - 1, align: 'end' as const };
    const selecting = selectedIds.size > 0;
    const showDown = !atBottom || feed.hasAfter;

    return (
      <div className="relative h-full">
        <Virtuoso
          key={`${key}:${feed.epoch}`}
          ref={virtuoso}
          className="scrollbar-thin h-full"
          data={list}
          firstItemIndex={feed.firstIndex}
          initialTopMostItemIndex={initial}
          alignToBottom
          atBottomThreshold={60}
          increaseViewportBy={{ top: 700, bottom: 700 }}
          computeItemKey={(_, item) => item.clientId ?? item.id}
          startReached={() => void loadOlder(chat.id, threadRootId)}
          endReached={() => void loadNewer(chat.id, threadRootId)}
          followOutput={(bottom) => (!feed.hasAfter && bottom ? 'auto' : false)}
          atBottomStateChange={setAtBottom}
          rangeChanged={({ endIndex }) => {
            if (!main) return;
            for (let index = endIndex - feed.firstIndex; index >= 0; index -= 1) {
              const item = list[index];
              if (item && isReal(item)) {
                if (item.seq > lastVisibleSeq.current) {
                  lastVisibleSeq.current = item.seq;
                  markVisibleRead();
                }
                break;
              }
            }
          }}
          components={{
            Header: () =>
              feed.loadingBefore ? (
                <div className="flex justify-center py-3 text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                </div>
              ) : (
                <div className="h-2" />
              ),
            Footer: () =>
              feed.loadingAfter ? (
                <div className="flex justify-center py-3 text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                </div>
              ) : (
                <div className="h-3" />
              ),
          }}
          itemContent={(index, item) => (
            <MessageItem
              message={item}
              previous={list[index - feed.firstIndex - 1]}
              chat={chat}
              meId={meId}
              unreadDivider={item.id === firstUnreadId}
              highlighted={item.id === flashId}
              selecting={selecting}
              selected={selectedIds.has(item.id)}
              inThread={!main}
              actions={actions}
            />
          )}
        />

        <div className="pointer-events-none absolute bottom-3 right-3 flex flex-col items-center gap-2">
          {main && chat.unreadMention && (
            <button
              type="button"
              onClick={jumpToMention}
              aria-label="К упоминанию"
              className="glass-strong pointer-events-auto flex size-10 items-center justify-center rounded-full text-accent-text shadow-glass transition hover:scale-105"
            >
              <AtSign className="size-[18px]" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="К последним сообщениям"
            className={cn(
              'glass-strong pointer-events-auto relative flex size-10 items-center justify-center rounded-full text-muted-foreground shadow-glass transition hover:text-foreground',
              showDown ? 'scale-100 opacity-100' : 'pointer-events-none scale-75 opacity-0',
            )}
            tabIndex={showDown ? 0 : -1}
          >
            <ChevronDown className="size-5" aria-hidden />
            {main && chat.unreadCount > 0 && (
              <span className="absolute -top-1.5 left-1/2 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold text-primary-foreground">
                {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
              </span>
            )}
          </button>
        </div>
      </div>
    );
  },
);
MessageFeed.displayName = 'MessageFeed';
