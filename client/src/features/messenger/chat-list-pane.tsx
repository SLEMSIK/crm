import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { MessagesSquare, Search, SearchX, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  CHAT_LIST_FILTERS,
  CHAT_LIST_FILTER_LABELS,
  type ChatDto,
  type ChatListFilter,
  type FolderDto,
} from '@crm/shared';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChannelCatalogModal } from './channel-catalog-modal';
import { ProjectFormModal } from '@/features/projects/project-form-modal';
import { CompareModal } from './compare-modal';
import { CreateChatModal } from './create-chat-modal';
import { CreateMenu, type CreateKind } from './create-menu';
import { DirectPickerModal } from './direct-picker-modal';
import { FolderModal } from './folder-modal';
import { countsAsUnread, useChats, useFolders } from './hooks';
import { FolderTabs, type ListTab } from './list-folders';
import { ChatListItem } from './list-item';
import { ListSearch } from './list-search';

export interface ChatListPaneProps {
  /** Открытый чат — подсвечивается в списке. */
  activeChatId: string | null;
  /** Открыть чат; messageId — перейти к сообщению (из поиска). */
  onOpenChat: (chatId: string, messageId?: string) => void;
}

const TAB_STORAGE_KEY = 'crm-messenger-tab';
const NO_FOLDERS: FolderDto[] = [];
const NO_CHATS: ChatDto[] = [];

function storedTab(): ListTab {
  try {
    return window.localStorage.getItem(TAB_STORAGE_KEY) ?? 'all';
  } catch {
    return 'all';
  }
}

const matchesFilter = (chat: ChatDto, filter: ChatListFilter): boolean =>
  filter === 'unread' ? chat.unreadCount > 0 || chat.markedUnread : chat.type === filter;

/** Левая колонка мессенджера: поиск, создание, папки, фильтры и список чатов. */
export function ChatListPane({ activeChatId, onOpenChat }: ChatListPaneProps) {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const chatsQuery = useChats();
  const foldersQuery = useFolders();
  const chats = chatsQuery.data ?? NO_CHATS;
  const folders = foldersQuery.data ?? NO_FOLDERS;

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 300);
  const searching = debouncedSearch.length >= 2;

  const [tab, setTabState] = useState<ListTab>(storedTab);
  const [filter, setFilter] = useState<ChatListFilter | null>(null);
  const [modal, setModal] = useState<CreateKind | null>(null);
  const [chatType, setChatType] = useState<'group' | 'channel'>('group');
  const [folderModal, setFolderModal] = useState<{ folder: FolderDto | null } | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderDto | null>(null);
  const [leaving, setLeaving] = useState<ChatDto | null>(null);

  const setTab = useCallback((next: ListTab) => {
    setTabState(next);
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, next);
    } catch {
      // Хранилище недоступно — вкладка просто не запомнится.
    }
  }, []);

  // Папку удалили (в том числе в другой вкладке браузера) — возвращаемся ко всем чатам.
  useEffect(() => {
    if (tab === 'all' || tab === 'archive' || !foldersQuery.isSuccess) return;
    if (!folders.some((folder) => folder.id === tab)) setTab('all');
  }, [tab, folders, foldersQuery.isSuccess, setTab]);

  const archivedCount = useMemo(() => chats.filter((chat) => chat.archived).length, [chats]);
  const unreadAll = useMemo(() => chats.filter(countsAsUnread).length, [chats]);
  const unreadByFolder = useMemo(() => {
    const result: Record<string, number> = {};
    for (const chat of chats) {
      if (!countsAsUnread(chat)) continue;
      for (const folderId of chat.folderIds) result[folderId] = (result[folderId] ?? 0) + 1;
    }
    return result;
  }, [chats]);

  const visible = useMemo(() => {
    const scoped = chats.filter((chat) => {
      if (tab === 'archive') return chat.archived;
      if (chat.archived) return false;
      return tab === 'all' || chat.folderIds.includes(tab);
    });
    const filtered = filter ? scoped.filter((chat) => matchesFilter(chat, filter)) : scoped;
    return filtered.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.activityAt.localeCompare(a.activityAt);
    });
  }, [chats, tab, filter]);

  const reorder = useMutation({
    mutationFn: (ids: string[]) => messengerApi.reorderFolders(ids),
    onMutate: (ids) => {
      queryClient.setQueryData<FolderDto[]>(messengerKeys.folders, (current) =>
        current
          ? ids.flatMap((id, position) => {
              const folder = current.find((item) => item.id === id);
              return folder ? [{ ...folder, position }] : [];
            })
          : current,
      );
    },
    onSuccess: (next) => queryClient.setQueryData(messengerKeys.folders, next),
    onError: (error) => {
      toast.error(getErrorMessage(error, 'Не удалось изменить порядок папок'));
      void queryClient.invalidateQueries({ queryKey: messengerKeys.folders });
    },
  });

  const removeFolder = useMutation({
    mutationFn: (id: string) => messengerApi.deleteFolder(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<FolderDto[]>(messengerKeys.folders, (current) =>
        current?.filter((folder) => folder.id !== id),
      );
      void queryClient.invalidateQueries({ queryKey: messengerKeys.folders });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      setDeletingFolder(null);
      if (tab === id) setTab('all');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить папку')),
  });

  const leave = useMutation({
    mutationFn: (chat: ChatDto) => messengerApi.leave(chat.id),
    onSuccess: (_result, chat) => {
      queryClient.setQueryData<ChatDto[]>(messengerKeys.chats, (current) =>
        current?.filter((item) => item.id !== chat.id),
      );
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      setLeaving(null);
      if (chat.id === activeChatId) void navigate('/messenger');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось покинуть чат')),
  });

  const pick = (kind: CreateKind) => {
    if (kind === 'folder') {
      setFolderModal({ folder: null });
      return;
    }
    if (kind === 'group' || kind === 'channel') setChatType(kind);
    setModal(kind);
  };

  const openFromSearch = (chatId: string, messageId?: string) => {
    onOpenChat(chatId, messageId);
    if (!messageId) setSearch('');
  };

  const openChat = useCallback((chatId: string) => onOpenChat(chatId), [onOpenChat]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Поиск"
            aria-label="Поиск по чатам и сообщениям"
            leftIcon={<Search aria-hidden />}
            className="h-9"
            rightSlot={
              search ? (
                <button
                  type="button"
                  aria-label="Очистить поиск"
                  onClick={() => setSearch('')}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                >
                  <X className="size-4" aria-hidden />
                </button>
              ) : undefined
            }
          />
          <CreateMenu onPick={pick} />
        </div>
        {!searching && (
          <>
            <FolderTabs
              folders={folders}
              tab={tab}
              onTabChange={setTab}
              unreadByFolder={unreadByFolder}
              unreadAll={unreadAll}
              archivedCount={archivedCount}
              onReorder={(ids) => reorder.mutate(ids)}
              onEdit={(folder) => setFolderModal({ folder })}
              onDelete={setDeletingFolder}
            />
            <div
              className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="group"
              aria-label="Быстрые фильтры"
            >
              {CHAT_LIST_FILTERS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  onClick={() => setFilter(filter === item ? null : item)}
                  className={cn(
                    'h-7 shrink-0 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition',
                    filter === item
                      ? 'border-accent/40 bg-accent/15 text-accent-text'
                      : 'border-border/15 text-muted-foreground hover:bg-fill/15 hover:text-foreground',
                  )}
                >
                  {CHAT_LIST_FILTER_LABELS[item]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {searching ? (
          <ListSearch query={debouncedSearch} onOpenChat={openFromSearch} />
        ) : chatsQuery.isPending ? (
          <div className="flex flex-col gap-1 px-1">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="flex items-center gap-3 px-1.5 py-2">
                <Skeleton className="size-12 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-3.5 w-1/2" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : chatsQuery.isError ? (
          <EmptyState
            icon={MessagesSquare}
            title="Не удалось загрузить чаты"
            action={
              <Button variant="secondary" size="sm" onClick={() => void chatsQuery.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : chats.length === 0 ? (
          <EmptyState
            icon={MessagesSquare}
            title="Пока нет чатов"
            description="Напишите коллеге или создайте групповой чат."
            action={<CreateMenu onPick={pick} />}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={
              filter
                ? 'Ничего не подходит под фильтр'
                : tab === 'archive'
                  ? 'Архив пуст'
                  : 'В этой папке пока нет чатов'
            }
            description={
              filter
                ? undefined
                : tab === 'archive'
                  ? undefined
                  : 'Добавьте чаты через меню чата «В папку» или в настройках папки.'
            }
            action={
              filter ? (
                <Button variant="secondary" size="sm" onClick={() => setFilter(null)}>
                  Сбросить фильтр
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-0.5" role="list" aria-label="Чаты">
            {visible.map((chat) => (
              <div role="listitem" key={chat.id}>
                <ChatListItem
                  chat={chat}
                  folders={folders}
                  meId={me.id}
                  active={chat.id === activeChatId}
                  onOpen={openChat}
                  onLeave={setLeaving}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <DirectPickerModal
        open={modal === 'direct'}
        onOpenChange={(open) => !open && setModal(null)}
      />
      <CreateChatModal
        open={modal === 'group' || modal === 'channel'}
        onOpenChange={(open) => !open && setModal(null)}
        type={chatType}
        onCreated={(chatId) => onOpenChat(chatId)}
      />
      <ProjectFormModal
        open={modal === 'project'}
        onOpenChange={(open) => !open && setModal(null)}
        onSaved={(project) => onOpenChat(project.chatId)}
      />
      <CompareModal open={modal === 'compare'} onOpenChange={(open) => !open && setModal(null)} />
      <ChannelCatalogModal
        open={modal === 'catalog'}
        onOpenChange={(open) => !open && setModal(null)}
        onOpenChat={(chatId) => onOpenChat(chatId)}
      />
      <FolderModal
        open={folderModal !== null}
        onOpenChange={(open) => !open && setFolderModal(null)}
        folder={folderModal?.folder ?? null}
        chats={chats}
        onDeleted={(id) => {
          if (tab === id) setTab('all');
        }}
      />
      <ConfirmDialog
        open={deletingFolder !== null}
        onOpenChange={(open) => !open && setDeletingFolder(null)}
        title="Удалить папку?"
        description={`Папка «${deletingFolder?.name ?? ''}» исчезнет, чаты останутся в общем списке.`}
        confirmLabel="Удалить"
        destructive
        loading={removeFolder.isPending}
        onConfirm={() => deletingFolder && removeFolder.mutate(deletingFolder.id)}
      />
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title={
          leaving?.type === 'channel'
            ? 'Покинуть канал?'
            : leaving?.type === 'project'
              ? 'Покинуть проект?'
              : 'Покинуть чат?'
        }
        description={`Вы перестанете видеть «${leaving?.title ?? ''}» и его сообщения.`}
        confirmLabel="Покинуть"
        destructive
        loading={leave.isPending}
        onConfirm={() => leaving && leave.mutate(leaving)}
      />
    </div>
  );
}
