import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  Copy,
  Forward,
  PanelRight,
  Pin,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  PROJECT_TABS,
  PROJECT_TAB_LABELS,
  fullName,
  isMuted,
  type ChatDetail,
  type ProjectTab,
} from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { useProjectByChat } from '@/features/projects/api';
import {
  ProjectFilesTab,
  ProjectMeetingsTab,
  ProjectMembersTab,
  ProjectTasksTab,
} from '@/features/projects/project-tabs';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar } from './chat-avatar';
import { ChatSearchBar } from './chat-search';
import { Composer, type ComposerHandle } from './composer';
import { closeFeed, openFeed } from './feeds';
import { chatSubtitle, plural, typingLabel } from './format';
import { usePeerStatus, useTyping } from './hooks';
import { MessageFeed, type MessageFeedHandle } from './message-feed';
import { feedKey, useMessengerStore } from './store';
import { useMessageActions } from './use-message-actions';

interface ChatWindowProps {
  chat: ChatDetail;
  meId: string;
  /** Сообщение из адреса (?m=…): прокрутить к нему и подсветить. */
  targetMessageId: string | null;
  onTargetHandled: () => void;
  infoOpen: boolean;
  onToggleInfo: () => void;
  onOpenThread: (rootId: string) => void;
  /** Телефон: кнопка «назад» к списку чатов. */
  onBack?: () => void;
}

export function TypingLine({ feed }: { feed: string }) {
  const typing = useTyping(feed);
  if (typing.length === 0) return null;
  return (
    <p className="flex h-5 items-center gap-1.5 px-4 text-xs text-accent-text" aria-live="polite">
      <span className="flex items-center gap-0.5" aria-hidden>
        <span className="msg-typing-dot" />
        <span className="msg-typing-dot" />
        <span className="msg-typing-dot" />
      </span>
      {typingLabel(typing)}
    </p>
  );
}

function HeaderStatus({ chat }: { chat: ChatDetail }) {
  const typing = useTyping(feedKey(chat.id));
  const connected = useMessengerStore((state) => state.connected);
  const peerStatus = usePeerStatus(chat.type === 'direct' && !chat.isSelf ? chat.peer : null);
  if (!connected) return <span className="text-warning-text">Подключение…</span>;
  if (typing.length > 0) return <span className="text-accent-text">{typingLabel(typing)}</span>;
  if (chat.type === 'direct' && !chat.isSelf && chat.peer) {
    if (chat.peer.status !== 'active') return <span>заблокирован</span>;
    return <span className={cn(peerStatus === 'в сети' && 'text-success-text')}>{peerStatus}</span>;
  }
  return <span>{chatSubtitle(chat)}</span>;
}

/** Полоса закреплённых сообщений: показывает по одному, клик листает к следующему. */
function PinnedBar({ chat, onOpen }: { chat: ChatDetail; onOpen: (messageId: string) => void }) {
  const [position, setPosition] = useState(0);
  const { data } = useQuery({
    queryKey: messengerKeys.pinned(chat.id),
    queryFn: () => messengerApi.pinned(chat.id),
    enabled: chat.pinnedCount > 0,
  });
  if (!data || data.length === 0) return null;
  const current = data[position % data.length];
  if (!current) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(current.id);
        setPosition((value) => (value + 1) % data.length);
      }}
      className="flex w-full shrink-0 items-center gap-2.5 border-b bg-surface/40 px-4 py-1.5 text-left transition hover:bg-surface/70"
    >
      <Pin className="size-4 shrink-0 text-accent-text" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-accent-text">
          {data.length > 1
            ? `Закреплённое сообщение ${(position % data.length) + 1} из ${data.length}`
            : 'Закреплённое сообщение'}
        </span>
        <span className="block truncate text-[13px] text-muted-foreground">
          {current.author ? `${fullName(current.author)}: ` : ''}
          {current.text || 'Вложение'}
        </span>
      </span>
    </button>
  );
}

/** Окно чата: шапка, закреплённые, лента, поле ввода. */
export function ChatWindow({
  chat,
  meId,
  targetMessageId,
  onTargetHandled,
  infoOpen,
  onToggleInfo,
  onOpenThread,
  onBack,
}: ChatWindowProps) {
  const feedRef = useRef<MessageFeedHandle>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  // Чат проекта: вкладки с задачами, встречами, файлами и участниками.
  const isProject = chat.type === 'project';
  const project = useProjectByChat(isProject ? chat.id : null).data;
  const [tab, setTab] = useState<ProjectTab>('chat');
  /** Сообщение, к которому нужно перейти после возврата на вкладку «Чат». */
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  const onChatTab = !isProject || tab === 'chat';

  const {
    actions,
    overlays,
    replyTo,
    cancelReply,
    editing,
    cancelEdit,
    editLast,
    selectedIds,
    selection,
  } = useMessageActions({
    chat,
    threadRootId: null,
    meId,
    feedRef,
    composerRef,
    onOpenThread,
  });

  // Открытие чата: с первого непрочитанного, а если их нет — с конца.
  useEffect(() => {
    useMessengerStore.setState({ activeChatId: chat.id });
    if (!targetMessageId) {
      void openFeed(
        chat.id,
        null,
        chat.unreadCount > 0
          ? { aroundSeq: chat.lastReadSeq, unreadFromSeq: chat.lastReadSeq }
          : { unreadFromSeq: null },
      );
    }
    return () => {
      useMessengerStore.setState((state) =>
        state.activeChatId === chat.id ? { activeChatId: null } : state,
      );
      // Лента с неотправленными сообщениями остаётся, чтобы их можно было дослать.
      const feed = useMessengerStore.getState().feeds[chat.id];
      if (!feed?.items.some((item) => item.sendState)) closeFeed(chat.id);
    };
    // Счётчики берутся на момент открытия: дальше они меняются сами.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.id]);

  // Переход по ссылке на сообщение, из поиска или из уведомления.
  useEffect(() => {
    if (!targetMessageId) return;
    setTab('chat');
    void messengerApi
      .message(targetMessageId)
      .then((message) => {
        if (message.chatId !== chat.id) return openFeed(chat.id, null);
        if (message.threadRootId) {
          onOpenThread(message.threadRootId);
          const feed = useMessengerStore.getState().feeds[chat.id];
          return feed ? undefined : openFeed(chat.id, null);
        }
        return openFeed(chat.id, null, { aroundSeq: message.seq, targetId: message.id });
      })
      .catch(() => openFeed(chat.id, null))
      .finally(onTargetHandled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetMessageId, chat.id]);

  const jumpTo = useCallback((messageId: string) => feedRef.current?.jumpTo(messageId), []);

  // «Показать в чате» с другой вкладки: лента появляется на следующей отрисовке.
  const openInChat = useCallback((messageId: string) => {
    setTab('chat');
    setPendingJump(messageId);
  }, []);
  useEffect(() => {
    if (!pendingJump || !onChatTab) return;
    const timer = window.setTimeout(() => {
      feedRef.current?.jumpTo(pendingJump);
      setPendingJump(null);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [pendingJump, onChatTab]);
  const openThreadWith = useCallback((rootId: string) => onOpenThread(rootId), [onOpenThread]);

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  const selecting = selection.count > 0;

  return (
    <section
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col"
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(event) => {
        if (hasFiles(event)) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        composerRef.current?.addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {selecting ? (
        <header className="pt-safe flex h-14 shrink-0 items-center gap-1 border-b px-2 sm:px-3">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Снять выделение"
            onClick={selection.clear}
          >
            <X aria-hidden />
          </Button>
          <p className="min-w-0 flex-1 truncate px-1 text-sm font-semibold">
            Выбрано: {selection.count}{' '}
            {plural(selection.count, ['сообщение', 'сообщения', 'сообщений'])}
          </p>
          <Tooltip label="Копировать">
            <Button variant="ghost" size="icon-sm" aria-label="Копировать" onClick={selection.copy}>
              <Copy aria-hidden />
            </Button>
          </Tooltip>
          <Tooltip label="Переслать">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Переслать"
              onClick={selection.forward}
            >
              <Forward aria-hidden />
            </Button>
          </Tooltip>
          {selection.canDelete && (
            <Tooltip label="Удалить">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Удалить"
                className="text-danger-text"
                onClick={selection.remove}
              >
                <Trash2 aria-hidden />
              </Button>
            </Tooltip>
          )}
        </header>
      ) : (
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
          {onBack && (
            <Button variant="ghost" size="icon-sm" aria-label="К списку чатов" onClick={onBack}>
              <ArrowLeft className="!size-5" aria-hidden />
            </Button>
          )}
          <button
            type="button"
            onClick={onToggleInfo}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1 py-1 text-left transition hover:bg-fill/10"
            aria-label="Информация о чате"
          >
            <ChatAvatar chat={chat} size="md" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold">{chat.title}</span>
                {isMuted(chat.mutedUntil) && (
                  <span className="shrink-0 text-xs text-muted-foreground">без звука</span>
                )}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                <HeaderStatus chat={chat} />
              </span>
            </span>
          </button>
          <Tooltip label="Поиск в чате">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Поиск в чате"
              aria-pressed={searchOpen}
              onClick={() => {
                setTab('chat');
                setSearchOpen((value) => !value || !onChatTab);
              }}
            >
              <Search aria-hidden />
            </Button>
          </Tooltip>
          <Tooltip label="Информация">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Информация"
              aria-pressed={infoOpen}
              className={cn(infoOpen && 'bg-accent/15 text-accent-text')}
              onClick={onToggleInfo}
            >
              <PanelRight aria-hidden />
            </Button>
          </Tooltip>
        </header>
      )}

      {isProject && !selecting && (
        <div
          role="tablist"
          aria-label="Разделы проекта"
          className="flex shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden gap-1 overflow-x-auto border-b px-2 py-1.5 sm:px-3"
        >
          {PROJECT_TABS.map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium transition',
                tab === value
                  ? 'bg-accent/15 text-accent-text'
                  : 'text-muted-foreground hover:bg-fill/10 hover:text-foreground',
              )}
            >
              {PROJECT_TAB_LABELS[value]}
            </button>
          ))}
        </div>
      )}

      {onChatTab ? (
        <>
          {project?.status === 'archived' && (
            <p className="flex shrink-0 items-center justify-center gap-2 border-b bg-warning/15 px-4 py-2 text-[13px] font-medium text-warning-text">
              <Archive className="size-4 shrink-0" aria-hidden />
              Проект в архиве — только чтение
            </p>
          )}
          {searchOpen && (
            <ChatSearchBar
              chat={chat}
              onClose={() => setSearchOpen(false)}
              onOpenMessage={jumpTo}
            />
          )}
          {!searchOpen && <PinnedBar chat={chat} onOpen={jumpTo} />}

          <div className="relative min-h-0 flex-1">
            <MessageFeed
              ref={feedRef}
              chat={chat}
              threadRootId={null}
              meId={meId}
              selectedIds={selectedIds}
              actions={actions}
              onOpenThread={openThreadWith}
            />
            {dragging && (
              <div className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-surface/80 text-accent-text backdrop-blur-sm">
                <Upload className="size-7" aria-hidden />
                <p className="text-sm font-medium">Отпустите, чтобы прикрепить файлы</p>
              </div>
            )}
          </div>

          <TypingLine feed={feedKey(chat.id)} />
          <Composer
            key={chat.id}
            ref={composerRef}
            chat={chat}
            threadRootId={null}
            replyTo={replyTo}
            onCancelReply={cancelReply}
            editing={editing}
            onCancelEdit={cancelEdit}
            onEditLast={editLast}
            onSent={() => feedRef.current?.scrollToBottom()}
          />
        </>
      ) : !project ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Загрузка проекта…
        </div>
      ) : tab === 'tasks' ? (
        <ProjectTasksTab project={project} />
      ) : tab === 'meetings' ? (
        <ProjectMeetingsTab project={project} chat={chat} meId={meId} />
      ) : tab === 'files' ? (
        <ProjectFilesTab project={project} chat={chat} onOpenMessage={openInChat} />
      ) : (
        <ProjectMembersTab project={project} chat={chat} />
      )}
      {overlays}
    </section>
  );
}
