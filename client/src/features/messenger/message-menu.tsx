import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  CornerUpLeft,
  Eye,
  Forward,
  Link2,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from 'lucide-react';
import { QUICK_REACTIONS, fullName, type ChatDetail } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Modal } from '@/components/ui/modal';
import { formatDateTime } from '@/lib/dates';
import { messengerApi, messengerKeys } from './api';
import type { ViewMessage } from './store';

export interface MenuState {
  message: ViewMessage;
  x: number;
  y: number;
}

export interface MenuHandlers {
  react: (message: ViewMessage, emoji: string) => void;
  pickReaction: (message: ViewMessage) => void;
  reply: (message: ViewMessage) => void;
  openThread: (message: ViewMessage) => void;
  forward: (message: ViewMessage) => void;
  copyText: (message: ViewMessage) => void;
  copyLink: (message: ViewMessage) => void;
  pin: (message: ViewMessage, pinned: boolean) => void;
  edit: (message: ViewMessage) => void;
  select: (message: ViewMessage) => void;
  readers: (message: ViewMessage) => void;
  remove: (message: ViewMessage) => void;
}

interface MessageMenuProps {
  state: MenuState | null;
  chat: ChatDetail;
  meId: string;
  inThread: boolean;
  onClose: () => void;
  handlers: MenuHandlers;
}

/** Меню действий с сообщением: открывается в точке правого клика или у кнопки «⋯». */
export function MessageMenu({ state, chat, meId, inThread, onClose, handlers }: MessageMenuProps) {
  if (!state) return null;
  const { message } = state;
  const own = message.author?.id === meId;
  const canDelete = own || chat.can.manage;
  const canEdit =
    own && message.kind === 'text' && message.content !== null && !message.forwardedFrom;
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <DropdownMenu open onOpenChange={(open) => !open && onClose()}>
      {/* Якорь — в body: внутри страницы есть transform, и fixed считался бы от неё. */}
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed size-px"
            style={{
              left: Math.min(state.x, window.innerWidth - 8),
              top: Math.min(state.y, window.innerHeight - 8),
            }}
          />
        </DropdownMenuTrigger>,
        document.body,
      )}
      <DropdownMenuContent align="start" sideOffset={2} collisionPadding={8} className="w-60">
        <div className="flex items-center justify-between gap-0.5 px-1 pb-1 pt-0.5">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`Реакция ${emoji}`}
              className="flex size-8 items-center justify-center rounded-full text-lg transition hover:scale-110 hover:bg-fill/15"
              onClick={run(() => handlers.react(message, emoji))}
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            aria-label="Другая реакция"
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
            onClick={run(() => handlers.pickReaction(message))}
          >
            <Plus className="size-4" aria-hidden />
          </button>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={run(() => handlers.reply(message))}>
          <CornerUpLeft aria-hidden />
          Ответить
        </DropdownMenuItem>
        {!inThread && (
          <DropdownMenuItem onSelect={run(() => handlers.openThread(message))}>
            <MessageSquareText aria-hidden />
            {chat.type === 'channel' ? 'Комментировать' : 'Обсудить в треде'}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={run(() => handlers.forward(message))}>
          <Forward aria-hidden />
          Переслать
        </DropdownMenuItem>
        {message.text && (
          <DropdownMenuItem onSelect={run(() => handlers.copyText(message))}>
            <Copy aria-hidden />
            Копировать текст
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={run(() => handlers.copyLink(message))}>
          <Link2 aria-hidden />
          Копировать ссылку
        </DropdownMenuItem>
        {!inThread && chat.can.pin && (
          <DropdownMenuItem onSelect={run(() => handlers.pin(message, !message.pinned))}>
            {message.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
            {message.pinned ? 'Открепить' : 'Закрепить'}
          </DropdownMenuItem>
        )}
        {canEdit && (
          <DropdownMenuItem onSelect={run(() => handlers.edit(message))}>
            <Pencil aria-hidden />
            Изменить
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={run(() => handlers.select(message))}>
          <CheckCircle2 aria-hidden />
          Выбрать
        </DropdownMenuItem>
        {own && (chat.type === 'group' || chat.type === 'project') && (
          <DropdownMenuItem onSelect={run(() => handlers.readers(message))}>
            <Eye aria-hidden />
            Кто прочитал
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={run(() => handlers.remove(message))}>
              <Trash2 aria-hidden />
              Удалить у всех
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Кто прочитал сообщение в группе. */
export function ReadersModal({
  messageId,
  onClose,
}: {
  messageId: string | null;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: messengerKeys.readers(messageId ?? ''),
    queryFn: () => messengerApi.readers(messageId ?? ''),
    enabled: messageId !== null,
    staleTime: 0,
  });
  return (
    <Modal
      open={messageId !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Кто прочитал"
      size="sm"
    >
      {query.isPending ? (
        <div className="flex justify-center py-8 text-muted-foreground">
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
        </div>
      ) : !query.data || query.data.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Пока никто не прочитал</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {query.data.map((reader) => (
            <li key={reader.user.id} className="flex items-center gap-3 rounded-md px-1 py-1.5">
              <Avatar user={reader.user} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {fullName(reader.user)}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {reader.readAt ? formatDateTime(reader.readAt) : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

const EmojiPanel = lazy(() => import('./emoji-panel'));

/** Полный набор эмодзи для реакции. */
export function ReactionPickerModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (emoji: string) => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()} title="Реакция" size="sm">
      <div className="flex min-h-[360px] justify-center">
        <Suspense
          fallback={
            <LoaderCircle className="mt-24 size-5 animate-spin text-muted-foreground" aria-hidden />
          }
        >
          {open && <EmojiPanel onSelect={onSelect} />}
        </Suspense>
      </div>
    </Modal>
  );
}
