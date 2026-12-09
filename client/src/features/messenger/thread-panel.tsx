import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle, X } from 'lucide-react';
import { fullName, type ChatDetail } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/dates';
import { messengerApi } from './api';
import { TypingLine } from './chat-window';
import { Composer, type ComposerHandle } from './composer';
import { closeFeed, openFeed } from './feeds';
import { plural } from './format';
import { MessageFeed, type MessageFeedHandle } from './message-feed';
import { feedKey, useMessengerStore } from './store';
import { useMessageActions } from './use-message-actions';

interface ThreadPanelProps {
  chat: ChatDetail;
  rootId: string;
  meId: string;
  onClose: () => void;
  /** Показать исходное сообщение в основной ленте. */
  onShowRoot: (messageId: string) => void;
}

/** Обсуждение сообщения: ответы не засоряют основную ленту. */
export function ThreadPanel({ chat, rootId, meId, onClose, onShowRoot }: ThreadPanelProps) {
  const feedRef = useRef<MessageFeedHandle>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const key = feedKey(chat.id, rootId);

  // Исходное сообщение: из основной ленты, а если она его не держит — с сервера.
  const fromFeed = useMessengerStore((state) =>
    state.feeds[chat.id]?.items.find((item) => item.id === rootId),
  );
  const fetched = useQuery({
    queryKey: ['messenger', 'message', rootId],
    queryFn: () => messengerApi.message(rootId),
    enabled: !fromFeed,
    retry: false,
  });
  const root = fromFeed ?? fetched.data;

  const noThread = () => undefined;
  const { actions, overlays, replyTo, cancelReply, editing, cancelEdit, editLast, selectedIds } =
    useMessageActions({
      chat,
      threadRootId: rootId,
      meId,
      feedRef,
      composerRef,
      onOpenThread: noThread,
    });

  useEffect(() => {
    void openFeed(chat.id, rootId);
    return () => {
      const feed = useMessengerStore.getState().feeds[key];
      if (!feed?.items.some((item) => item.sendState)) closeFeed(key);
    };
  }, [chat.id, rootId, key]);

  const count = root?.threadCount ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">
            {chat.type === 'channel' ? 'Комментарии' : 'Обсуждение'}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {count > 0 ? `${count} ${plural(count, ['ответ', 'ответа', 'ответов'])}` : chat.title}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Закрыть обсуждение" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </header>

      <div className="shrink-0 border-b bg-surface/40 px-4 py-2.5">
        {root ? (
          <button
            type="button"
            className="block w-full text-left"
            onClick={() => onShowRoot(root.id)}
          >
            <span className="flex items-baseline gap-2">
              <span className="truncate text-[13px] font-semibold text-accent-text">
                {root.author ? fullName(root.author) : 'Сообщение'}
              </span>
              <span className="shrink-0 text-[11px] text-muted-foreground">
                {formatDateTime(root.createdAt)}
              </span>
            </span>
            <span className="mt-0.5 line-clamp-4 block text-sm">
              {root.deleted ? 'Сообщение удалено' : root.text || 'Вложение'}
            </span>
          </button>
        ) : fetched.isError ? (
          <p className="text-sm text-muted-foreground">Сообщение недоступно</p>
        ) : (
          <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />
        )}
      </div>

      <div className="min-h-0 flex-1">
        <MessageFeed
          ref={feedRef}
          chat={chat}
          threadRootId={rootId}
          meId={meId}
          selectedIds={selectedIds}
          actions={actions}
        />
      </div>
      <TypingLine feed={key} />
      <Composer
        key={key}
        ref={composerRef}
        chat={chat}
        threadRootId={rootId}
        replyTo={replyTo}
        onCancelReply={cancelReply}
        editing={editing}
        onCancelEdit={cancelEdit}
        onEditLast={editLast}
        onSent={() => feedRef.current?.scrollToBottom()}
      />
      {overlays}
    </div>
  );
}
