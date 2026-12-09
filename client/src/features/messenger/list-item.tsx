import { memo, useState } from 'react';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  AtSign,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  ChevronRight,
  Ellipsis,
  FolderInput,
  Hash,
  LogOut,
  Mail,
  MailOpen,
  Megaphone,
  Pin,
  PinOff,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  MUTE_OPTIONS,
  MUTE_OPTION_LABELS,
  isMuted,
  type ChatDto,
  type FolderDto,
} from '@crm/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar } from './chat-avatar';
import { listTime, typingLabel } from './format';
import { markChatRead, useChatState, useTyping } from './hooks';

const subItemClasses =
  'relative flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-sm outline-none transition-colors data-[highlighted]:bg-accent/15 data-[state=open]:bg-accent/10 [&_svg]:size-4 [&_svg]:shrink-0';
const subContentClasses =
  'glass-strong z-50 min-w-[11rem] overflow-hidden rounded-lg p-1 text-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0';

const TYPE_ICONS = { group: Users, channel: Megaphone, project: Hash } as const;

/** Текст под названием: черновик, автор и начало последнего сообщения. */
function Preview({ chat, meId, active }: { chat: ChatDto; meId: string; active: boolean }) {
  const typing = useTyping(chat.id);
  if (typing.length > 0) {
    return <span className="text-accent-text">{typingLabel(typing)}</span>;
  }
  if (chat.draft && !active) {
    return (
      <>
        <span className="text-danger-text">Черновик: </span>
        {chat.draft}
      </>
    );
  }
  const last = chat.lastMessage;
  if (!last) {
    return <>{chat.isSelf ? 'Заметки и файлы для себя' : 'Сообщений пока нет'}</>;
  }
  if (last.deleted) return <span className="italic">Сообщение удалено</span>;
  if (last.kind === 'system') return <>{last.text}</>;
  const mine = last.authorId === meId;
  const prefix =
    mine && !chat.isSelf
      ? 'Вы: '
      : !mine && (chat.type === 'group' || chat.type === 'project') && last.authorName
        ? `${last.authorName}: `
        : '';
  return (
    <>
      {prefix && <span className="text-foreground/80">{prefix}</span>}
      {last.text}
    </>
  );
}

interface ChatMenuProps {
  chat: ChatDto;
  folders: FolderDto[];
  onLeave: (chat: ChatDto) => void;
}

function ChatMenuItems({ chat, folders, onLeave }: ChatMenuProps) {
  const queryClient = useQueryClient();
  const state = useChatState();
  const muted = isMuted(chat.mutedUntil);
  const unread = chat.unreadCount > 0 || chat.markedUnread;

  const folderToggle = useMutation({
    mutationFn: ({ folderId, add }: { folderId: string; add: boolean }) =>
      messengerApi.setFolderChat(folderId, chat.id, add),
    onSuccess: (next) => {
      queryClient.setQueryData(messengerKeys.folders, next);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось изменить папку')),
  });

  const toggleRead = () => {
    if (!unread) {
      state.mutate({ chatId: chat.id, input: { markedUnread: true } });
      return;
    }
    if (chat.unreadCount > 0 && chat.lastMessage) {
      markChatRead(queryClient, chat.id, chat.lastMessage.seq);
    }
    if (chat.markedUnread) state.mutate({ chatId: chat.id, input: { markedUnread: false } });
  };

  return (
    <>
      <DropdownMenuItem
        onSelect={() => state.mutate({ chatId: chat.id, input: { pinned: !chat.pinned } })}
      >
        {chat.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
        {chat.pinned ? 'Открепить' : 'Закрепить'}
      </DropdownMenuItem>
      {muted ? (
        <DropdownMenuItem onSelect={() => state.mutate({ chatId: chat.id, input: { mute: null } })}>
          <BellRing aria-hidden />
          Включить звук
        </DropdownMenuItem>
      ) : (
        <DropdownPrimitive.Sub>
          <DropdownPrimitive.SubTrigger className={subItemClasses}>
            <BellOff aria-hidden />
            <span className="flex-1">Без звука</span>
            <ChevronRight className="text-subtle-foreground" aria-hidden />
          </DropdownPrimitive.SubTrigger>
          <DropdownPrimitive.Portal>
            <DropdownPrimitive.SubContent className={subContentClasses} sideOffset={6}>
              {MUTE_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option}
                  onSelect={() => state.mutate({ chatId: chat.id, input: { mute: option } })}
                >
                  {MUTE_OPTION_LABELS[option]}
                </DropdownMenuItem>
              ))}
            </DropdownPrimitive.SubContent>
          </DropdownPrimitive.Portal>
        </DropdownPrimitive.Sub>
      )}
      <DropdownMenuItem onSelect={toggleRead}>
        {unread ? <MailOpen aria-hidden /> : <Mail aria-hidden />}
        {unread ? 'Пометить прочитанным' : 'Пометить непрочитанным'}
      </DropdownMenuItem>
      {folders.length > 0 && (
        <DropdownPrimitive.Sub>
          <DropdownPrimitive.SubTrigger className={subItemClasses}>
            <FolderInput aria-hidden />
            <span className="flex-1">В папку</span>
            <ChevronRight className="text-subtle-foreground" aria-hidden />
          </DropdownPrimitive.SubTrigger>
          <DropdownPrimitive.Portal>
            <DropdownPrimitive.SubContent className={subContentClasses} sideOffset={6}>
              {folders.map((folder) => {
                const inside = chat.folderIds.includes(folder.id);
                return (
                  <DropdownMenuItem
                    key={folder.id}
                    onSelect={(event) => {
                      event.preventDefault();
                      folderToggle.mutate({ folderId: folder.id, add: !inside });
                    }}
                  >
                    <span aria-hidden>{folder.emoji}</span>
                    <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                    {inside && <Check className="text-accent-text" aria-label="В папке" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownPrimitive.SubContent>
          </DropdownPrimitive.Portal>
        </DropdownPrimitive.Sub>
      )}
      <DropdownMenuItem
        onSelect={() => state.mutate({ chatId: chat.id, input: { archived: !chat.archived } })}
      >
        {chat.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
        {chat.archived ? 'Из архива' : 'В архив'}
      </DropdownMenuItem>
      {chat.type !== 'direct' && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => onLeave(chat)}>
            <LogOut aria-hidden />
            {chat.type === 'channel'
              ? 'Покинуть канал'
              : chat.type === 'project'
                ? 'Покинуть проект'
                : 'Покинуть чат'}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

interface ChatListItemProps extends ChatMenuProps {
  meId: string;
  active: boolean;
  onOpen: (chatId: string) => void;
}

/** Строка списка чатов с контекстным меню (правый клик или кнопка «…»). */
export const ChatListItem = memo(function ChatListItem({
  chat,
  folders,
  meId,
  active,
  onOpen,
  onLeave,
}: ChatListItemProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const muted = isMuted(chat.mutedUntil);
  const TypeIcon = chat.type === 'direct' ? null : TYPE_ICONS[chat.type];
  const last = chat.lastMessage;
  const ownTicks =
    chat.type === 'direct' && !chat.isSelf && last && last.authorId === meId && !last.deleted;

  return (
    <div
      className={cn(
        'group relative rounded-xl transition-colors',
        active ? 'bg-accent/15' : 'hover:bg-fill/10',
        menuOpen && !active && 'bg-fill/10',
      )}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        onClick={() => onOpen(chat.id)}
        aria-current={active ? 'true' : undefined}
        className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <ChatAvatar chat={chat} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {TypeIcon && (
              <TypeIcon className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{chat.title}</span>
            {muted && (
              <BellOff
                className="size-3.5 shrink-0 text-subtle-foreground"
                aria-label="Без звука"
              />
            )}
            {ownTicks &&
              (chat.othersReadSeq >= last.seq ? (
                <CheckCheck className="size-4 shrink-0 text-accent-text" aria-label="Прочитано" />
              ) : (
                <Check className="size-4 shrink-0 text-subtle-foreground" aria-label="Доставлено" />
              ))}
            <span
              className={cn(
                'shrink-0 text-xs',
                chat.unreadCount > 0 && !muted ? 'text-accent-text' : 'text-subtle-foreground',
              )}
            >
              {listTime(chat.activityAt)}
            </span>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
              <Preview chat={chat} meId={meId} active={active} />
            </span>
            {chat.unreadMention && (
              <span
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-primary-foreground"
                aria-label="Вас упомянули"
              >
                <AtSign className="size-3" strokeWidth={2.5} aria-hidden />
              </span>
            )}
            {chat.unreadCount > 0 ? (
              <span
                className={cn(
                  'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold',
                  muted ? 'bg-fill/30 text-muted-foreground' : 'bg-accent text-primary-foreground',
                )}
                aria-label={`Непрочитанных: ${chat.unreadCount}`}
              >
                {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
              </span>
            ) : chat.markedUnread ? (
              <span
                className={cn('size-2.5 shrink-0 rounded-full', muted ? 'bg-fill/40' : 'bg-accent')}
                aria-label="Помечен непрочитанным"
              />
            ) : chat.pinned ? (
              <Pin className="size-3.5 shrink-0 text-subtle-foreground" aria-label="Закреплён" />
            ) : null}
          </span>
        </span>
      </button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Действия с чатом «${chat.title}»`}
            className={cn(
              'glass-strong absolute right-2 top-1.5 flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:text-foreground focus-visible:opacity-100',
              menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
          >
            <Ellipsis className="size-4" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <ChatMenuItems chat={chat} folders={folders} onLeave={onLeave} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});
