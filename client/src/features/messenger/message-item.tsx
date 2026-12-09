import { memo, useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  CornerUpRight,
  Download,
  Eye,
  FileText,
  MessageSquareText,
  Pin,
  SmilePlus,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  CHAT_IMAGE_MIMES,
  fullName,
  type ChatDetail,
  type MessageAttachment,
  type UserBrief,
} from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';
import { UserAvatar } from './chat-avatar';
import { dayLabel, plural, sameDay, timeOf } from './format';
import { entityLinksOf } from './entity-links';
import { EntityCard, LinkCard } from './link-cards';
import type { ViewMessage } from './store';
import { VoicePlayer } from './voice-player';

export interface MessageActions {
  /** Контекстное меню в точке экрана. */
  openMenu: (message: ViewMessage, x: number, y: number) => void;
  react: (message: ViewMessage, emoji: string) => void;
  pickReaction: (message: ViewMessage) => void;
  reply: (message: ViewMessage) => void;
  openThread: (message: ViewMessage) => void;
  toggleSelect: (message: ViewMessage) => void;
  retry: (message: ViewMessage) => void;
  discard: (message: ViewMessage) => void;
  openMedia: (items: MessageAttachment[], index: number) => void;
  jumpTo: (messageId: string) => void;
}

interface MessageItemProps {
  message: ViewMessage;
  /** Предыдущее сообщение в ленте — для группировки и разделителя дней. */
  previous: ViewMessage | undefined;
  chat: ChatDetail;
  meId: string;
  /** Над сообщением — разделитель «Новые сообщения». */
  unreadDivider: boolean;
  highlighted: boolean;
  selecting: boolean;
  selected: boolean;
  /** Лента обсуждения: без ссылки на тред и закрепления. */
  inThread: boolean;
  actions: MessageActions;
}

const GROUP_GAP_MS = 5 * 60_000;

const isImage = (file: MessageAttachment) => CHAT_IMAGE_MIMES.includes(file.mime);
const isPdf = (file: MessageAttachment) => file.mime === 'application/pdf';

function Separator({ label, accent }: { label: string; accent?: boolean }) {
  return (
    <div className="flex items-center gap-3 px-4 py-2" role="separator">
      <span className={cn('h-px flex-1', accent ? 'bg-accent/40' : 'bg-transparent')} />
      <span
        className={cn(
          'rounded-full px-3 py-1 text-xs font-medium',
          accent ? 'bg-accent/15 text-accent-text' : 'bg-fill/15 text-muted-foreground',
        )}
      >
        {label}
      </span>
      <span className={cn('h-px flex-1', accent ? 'bg-accent/40' : 'bg-transparent')} />
    </div>
  );
}

/** Сетка картинок: одна — крупно, несколько — альбомом. */
function Album({
  images,
  onOpen,
}: {
  images: MessageAttachment[];
  onOpen: (index: number) => void;
}) {
  if (images.length === 1) {
    const image = images[0];
    if (!image) return null;
    const ratio = image.width && image.height ? image.width / image.height : 4 / 3;
    const width = Math.round(Math.min(320, Math.max(140, 260 * Math.min(ratio, 1.4))));
    return (
      <button
        type="button"
        onClick={() => onOpen(0)}
        className="block overflow-hidden rounded-xl bg-fill/15"
        style={{
          width,
          maxWidth: '100%',
          aspectRatio: String(Math.max(0.6, Math.min(ratio, 2.2))),
        }}
        aria-label={`Открыть изображение ${image.originalName}`}
      >
        <img
          src={fileUrl(image.id)}
          alt={image.originalName}
          loading="lazy"
          className="size-full object-cover"
        />
      </button>
    );
  }
  const columns = images.length === 2 || images.length === 4 ? 'grid-cols-2' : 'grid-cols-3';
  return (
    <div className={cn('grid w-[min(70vw,330px)] gap-1 overflow-hidden rounded-xl', columns)}>
      {images.map((image, index) => (
        <button
          key={image.id}
          type="button"
          onClick={() => onOpen(index)}
          className={cn(
            'aspect-square overflow-hidden bg-fill/15',
            images.length === 3 && index === 0 && 'col-span-3 aspect-[2/1]',
          )}
          aria-label={`Открыть изображение ${image.originalName}`}
        >
          <img
            src={fileUrl(image.id)}
            alt={image.originalName}
            loading="lazy"
            className="size-full object-cover"
          />
        </button>
      ))}
    </div>
  );
}

function FileTile({ file, onPreview }: { file: MessageAttachment; onPreview?: () => void }) {
  const body = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
        <FileText className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13px] font-medium">{file.originalName}</span>
        <span className="block text-xs text-muted-foreground">{formatFileSize(file.size)}</span>
      </span>
    </>
  );
  return (
    <div className="flex w-[min(68vw,300px)] items-center gap-2.5 rounded-xl bg-fill/10 p-2">
      {onPreview ? (
        <button
          type="button"
          onClick={onPreview}
          className="flex min-w-0 flex-1 items-center gap-2.5"
        >
          {body}
        </button>
      ) : (
        <a
          href={fileUrl(file.id, 'download')}
          download={file.originalName}
          className="flex min-w-0 flex-1 items-center gap-2.5"
        >
          {body}
        </a>
      )}
      <a
        href={fileUrl(file.id, 'download')}
        download={file.originalName}
        aria-label={`Скачать ${file.originalName}`}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/20 hover:text-foreground"
      >
        <Download className="size-4" aria-hidden />
      </a>
    </div>
  );
}

function MessageBody({ html }: { html: string }) {
  const navigate = useNavigate();
  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    let url: URL;
    try {
      url = new URL(href, window.location.origin);
    } catch {
      return;
    }
    // Ссылки внутри системы открываются без перезагрузки страницы.
    if (url.origin === window.location.origin && !url.pathname.startsWith('/api/')) {
      event.preventDefault();
      void navigate(`${url.pathname}${url.search}`);
    }
  };
  return (
    // Разметка сообщений проходит очистку на сервере (sanitize-html, белый список тегов).
    <div className="msg-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
  );
}

function ThreadLink({
  count,
  users,
  channel,
  onOpen,
}: {
  count: number;
  users: UserBrief[];
  channel: boolean;
  onOpen: () => void;
}) {
  if (count === 0 && !channel) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-1 flex items-center gap-1.5 rounded-full px-1.5 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/10"
    >
      {count > 0 ? (
        <>
          <span className="flex -space-x-1.5">
            {users.slice(0, 3).map((user) => (
              <Avatar key={user.id} user={user} size="xs" className="size-5 ring-2 ring-surface" />
            ))}
          </span>
          {count} {plural(count, ['ответ', 'ответа', 'ответов'])}
        </>
      ) : (
        <>
          <MessageSquareText className="size-3.5" aria-hidden />
          Комментировать
        </>
      )}
    </button>
  );
}

function Status({ message, read }: { message: ViewMessage; read: boolean }) {
  if (message.sendState === 'sending') {
    return <Clock className="size-3.5" aria-label="Отправляется" />;
  }
  if (message.sendState === 'failed') {
    return <AlertCircle className="size-3.5 text-danger-text" aria-label="Не отправлено" />;
  }
  return read ? (
    <CheckCheck className="size-4 text-accent-text" aria-label="Прочитано" />
  ) : (
    <Check className="size-4" aria-label="Доставлено" />
  );
}

/** Одно сообщение ленты вместе с разделителями над ним. */
export const MessageItem = memo(function MessageItem({
  message,
  previous,
  chat,
  meId,
  unreadDivider,
  highlighted,
  selecting,
  selected,
  inThread,
  actions,
}: MessageItemProps) {
  const own = message.author?.id === meId;
  const newDay = !previous || !sameDay(previous.createdAt, message.createdAt);
  const grouped =
    !newDay &&
    !unreadDivider &&
    previous !== undefined &&
    previous.kind !== 'system' &&
    previous.author?.id === message.author?.id &&
    new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() < GROUP_GAP_MS;

  const images = useMemo(() => message.attachments.filter(isImage), [message.attachments]);
  const voice = message.kind === 'voice' ? message.attachments[0] : undefined;
  const files = useMemo(
    () => (voice ? [] : message.attachments.filter((file) => !isImage(file))),
    [message.attachments, voice],
  );
  const entityLinks = useMemo(
    () => (message.content && !message.deleted ? entityLinksOf(message.content.html) : []),
    [message.content, message.deleted],
  );

  const separators = (
    <>
      {newDay && <Separator label={dayLabel(message.createdAt)} />}
      {unreadDivider && <Separator label="Новые сообщения" accent />}
    </>
  );

  if (message.kind === 'system') {
    return (
      <div data-message-id={message.id}>
        {separators}
        <p className="mx-auto my-1 w-fit max-w-[85%] rounded-full bg-fill/10 px-3 py-1 text-center text-xs text-muted-foreground">
          {message.text}
        </p>
      </div>
    );
  }

  const showAuthor = !own && chat.type !== 'direct' && !grouped;
  const showAvatar = !own && chat.type !== 'direct';
  const channelPost = chat.type === 'channel' && !inThread;
  const read = chat.othersReadSeq >= message.seq;
  const pending = message.sendState !== undefined;
  const blocked = message.author !== null && message.author.status !== 'active';
  const mentioned = !own && (message.mentionIds.includes(meId) || message.mentionAll);

  const openMenu = (event: ReactMouseEvent) => {
    if (message.deleted || pending) return;
    event.preventDefault();
    actions.openMenu(message, event.clientX, event.clientY);
  };

  return (
    <div data-message-id={message.id} className={cn(highlighted && 'msg-flash')}>
      {separators}
      <div
        className={cn(
          'group/message relative flex items-end gap-2 px-3 sm:px-4',
          grouped ? 'pt-0.5' : 'pt-2',
          own ? 'flex-row-reverse' : 'flex-row',
          selected && 'bg-accent/10',
          selecting && 'cursor-pointer',
        )}
        onClick={
          selecting && !message.deleted && !pending
            ? () => actions.toggleSelect(message)
            : undefined
        }
        onContextMenu={openMenu}
      >
        {selecting && (
          <span
            className={cn(
              'mb-2 flex size-5 shrink-0 items-center justify-center rounded-full border',
              selected ? 'border-accent bg-accent text-primary-foreground' : 'border-border/40',
            )}
            aria-hidden
          >
            {selected && <Check className="size-3.5" strokeWidth={3} />}
          </span>
        )}
        {showAvatar &&
          (grouped || !message.author ? (
            <span className="w-8 shrink-0" aria-hidden />
          ) : (
            <UserAvatar user={message.author} size="sm" className="mb-0.5" />
          ))}

        <div
          className={cn(
            'flex min-w-0 max-w-[min(82%,560px)] flex-col',
            own ? 'items-end' : 'items-start',
            selecting && 'pointer-events-none',
          )}
        >
          <div
            className={cn(
              'relative min-w-0 max-w-full rounded-2xl px-3 py-2 shadow-glass-sm',
              own ? 'bg-accent/20' : 'bg-surface/80',
              mentioned && 'ring-1 ring-accent/50',
              message.deleted && 'bg-fill/10 shadow-none',
            )}
          >
            {showAuthor && message.author && (
              <p className="mb-0.5 flex items-center gap-1.5 text-[13px] font-semibold text-accent-text">
                <span className="truncate">{fullName(message.author)}</span>
                {blocked && (
                  <span className="shrink-0 rounded-full bg-fill/15 px-1.5 text-[10px] font-medium text-muted-foreground">
                    заблокирован
                  </span>
                )}
              </p>
            )}

            {message.deleted ? (
              <p className="text-sm italic text-muted-foreground">Сообщение удалено</p>
            ) : (
              <>
                {message.forwardedFrom && (
                  <p className="mb-1 flex items-center gap-1 text-xs font-medium text-accent-text">
                    <CornerUpRight className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">
                      Переслано от {message.forwardedFrom.authorName}
                      {message.forwardedFrom.chatTitle
                        ? ` · ${message.forwardedFrom.chatTitle}`
                        : ''}
                    </span>
                  </p>
                )}
                {message.replyTo && (
                  <button
                    type="button"
                    onClick={() => message.replyTo && actions.jumpTo(message.replyTo.id)}
                    className="mb-1 block w-full max-w-full rounded-lg border-l-[3px] border-accent/60 bg-fill/10 px-2 py-1 text-left transition hover:bg-fill/15"
                  >
                    <span className="block truncate text-xs font-semibold text-accent-text">
                      {message.replyTo.authorName || 'Сообщение'}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {message.replyTo.deleted ? 'Сообщение удалено' : message.replyTo.text}
                    </span>
                  </button>
                )}
                {images.length > 0 && (
                  <div className="mb-1">
                    <Album images={images} onOpen={(index) => actions.openMedia(images, index)} />
                  </div>
                )}
                {voice && <VoicePlayer message={message} file={voice} own={own} />}
                {files.length > 0 && (
                  <div className="mb-1 flex flex-col gap-1">
                    {files.map((file) => (
                      <FileTile
                        key={file.id}
                        file={file}
                        onPreview={isPdf(file) ? () => actions.openMedia([file], 0) : undefined}
                      />
                    ))}
                  </div>
                )}
                {message.content && <MessageBody html={message.content.html} />}
                {message.linkPreview && <LinkCard preview={message.linkPreview} />}
                {entityLinks.map((link) => (
                  <EntityCard key={link.id} link={link} />
                ))}
              </>
            )}

            <p className="mt-0.5 flex select-none items-center justify-end gap-1 text-[11px] leading-4 text-muted-foreground">
              {message.pinned && <Pin className="size-3" aria-label="Закреплено" />}
              {message.editedAt && !message.deleted && <span>изменено</span>}
              {channelPost && !pending && (
                <span className="flex items-center gap-0.5" title="Просмотры">
                  <Eye className="size-3.5" aria-hidden />
                  {message.views}
                </span>
              )}
              <time dateTime={message.createdAt}>{timeOf(message.createdAt)}</time>
              {own && !message.deleted && chat.type !== 'channel' && (
                <Status message={message} read={read} />
              )}
              {own && pending && chat.type === 'channel' && (
                <Status message={message} read={false} />
              )}
            </p>

            {!message.deleted && !pending && !selecting && (
              <div
                className={cn(
                  'absolute -top-3 hidden items-center gap-0.5 rounded-full border bg-surface p-0.5 shadow-glass-sm group-hover/message:flex',
                  own ? 'left-0 -translate-x-1/3' : 'right-0 translate-x-1/3',
                )}
              >
                <button
                  type="button"
                  aria-label="Добавить реакцию"
                  onClick={() => actions.pickReaction(message)}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                >
                  <SmilePlus className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Ответить"
                  onClick={() => actions.reply(message)}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                >
                  <CornerUpRight className="size-4 -scale-x-100" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Действия с сообщением"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    actions.openMenu(message, rect.left, rect.bottom + 4);
                  }}
                  className="flex size-7 items-center justify-center rounded-full text-base leading-none text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                >
                  ⋯
                </button>
              </div>
            )}
          </div>

          {message.reactions.length > 0 && !message.deleted && (
            <div className={cn('mt-1 flex flex-wrap gap-1', own && 'justify-end')}>
              {message.reactions.map((reaction) => {
                const mine = reaction.users.some((user) => user.id === meId);
                return (
                  <button
                    key={reaction.emoji}
                    type="button"
                    title={reaction.users.map((user) => user.name).join(', ')}
                    onClick={() => actions.react(message, reaction.emoji)}
                    className={cn(
                      'flex h-7 items-center gap-1 rounded-full border px-2 text-[13px] transition',
                      mine
                        ? 'border-accent/50 bg-accent/15 text-accent-text'
                        : 'bg-surface/70 text-muted-foreground hover:bg-fill/15',
                    )}
                  >
                    <span>{reaction.emoji}</span>
                    <span className="text-xs font-semibold tabular-nums">
                      {reaction.users.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {!inThread && !message.deleted && !pending && (
            <ThreadLink
              count={message.threadCount}
              users={message.threadUsers}
              channel={chat.type === 'channel'}
              onOpen={() => actions.openThread(message)}
            />
          )}

          {message.sendState === 'failed' && message.clientId && (
            <p className="mt-1 flex items-center gap-2 text-xs text-danger-text">
              Не отправлено
              <button
                type="button"
                className="font-semibold underline underline-offset-2"
                onClick={() => actions.retry(message)}
              >
                Повторить
              </button>
              <button
                type="button"
                className="text-muted-foreground underline underline-offset-2"
                onClick={() => actions.discard(message)}
              >
                Удалить
              </button>
            </p>
          )}
        </div>
      </div>
    </div>
  );
});
