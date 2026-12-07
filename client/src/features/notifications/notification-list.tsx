import { Bell, CalendarDays, Receipt, SquareCheckBig, type LucideIcon } from 'lucide-react';
import { fullName, startOfMoscowDay, type NotificationDto } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { formatDateTime, formatTime, toMoscow } from '@/lib/dates';
import { cn } from '@/lib/utils';

const ENTITY_ICONS: Record<string, LucideIcon> = {
  task: SquareCheckBig,
  payment: Receipt,
  event: CalendarDays,
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** «только что», «5 мин назад», «2 ч назад», «вчера, 14:05», дальше — дата и время. */
function formatRelativeTime(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  const diff = now.getTime() - date.getTime();
  if (diff < MINUTE) return 'только что';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} мин назад`;
  const today = startOfMoscowDay(now).getTime();
  if (date.getTime() >= today) return `${Math.floor(diff / HOUR)} ч назад`;
  if (date.getTime() >= today - DAY) return `вчера, ${formatTime(toMoscow(date))}`;
  return formatDateTime(date);
}

interface NotificationGroups {
  today: NotificationDto[];
  earlier: NotificationDto[];
}

function groupByDay(items: NotificationDto[], now: Date = new Date()): NotificationGroups {
  const boundary = startOfMoscowDay(now).getTime();
  const groups: NotificationGroups = { today: [], earlier: [] };
  for (const item of items) {
    (new Date(item.createdAt).getTime() >= boundary ? groups.today : groups.earlier).push(item);
  }
  return groups;
}

interface NotificationItemProps {
  notification: NotificationDto;
  onOpen: (notification: NotificationDto) => void;
  /** Плотная строка — для выпадающей панели. */
  compact?: boolean;
}

export function NotificationItem({ notification, onOpen, compact }: NotificationItemProps) {
  const unread = !notification.readAt;
  const Icon = ENTITY_ICONS[notification.entityType ?? ''] ?? Bell;
  const author = notification.actor ? fullName(notification.actor) : 'Система';

  return (
    <button
      type="button"
      onClick={() => onOpen(notification)}
      aria-label={`${unread ? 'Непрочитанное: ' : ''}${notification.title}. ${notification.body}`}
      className={cn(
        'group flex w-full items-start gap-3 rounded-lg text-left transition-colors hover:bg-fill/10 focus-visible:bg-fill/10',
        compact ? 'px-2.5 py-2' : 'px-3 py-3',
        unread && 'bg-accent/[0.06]',
      )}
    >
      {notification.actor ? (
        <Avatar user={notification.actor} size={compact ? 'sm' : 'md'} className="mt-0.5" />
      ) : (
        <span
          className={cn(
            'mt-0.5 flex shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent-text',
            compact ? 'size-8' : 'size-10',
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-2">
          <span
            className={cn(
              'min-w-0 flex-1 text-sm leading-snug',
              unread ? 'font-semibold' : 'font-medium',
            )}
          >
            {notification.title}
          </span>
          {notification.count > 1 && (
            <span className="mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent/15 px-1.5 text-[11px] font-semibold text-accent-text">
              {notification.count > 99 ? '99+' : notification.count}
            </span>
          )}
        </span>
        {notification.body && (
          <span
            className={cn(
              'mt-0.5 block text-[13px] text-muted-foreground',
              compact ? 'line-clamp-2' : 'line-clamp-3',
            )}
          >
            {notification.body}
          </span>
        )}
        <span className="mt-1 block truncate text-xs text-subtle-foreground">
          {author} · {formatRelativeTime(notification.createdAt)}
        </span>
      </span>
      <span
        className={cn('mt-2 size-2 shrink-0 rounded-full', unread ? 'bg-accent' : 'bg-transparent')}
        aria-hidden
      />
    </button>
  );
}

interface NotificationGroupsListProps {
  items: NotificationDto[];
  onOpen: (notification: NotificationDto) => void;
  compact?: boolean;
}

/** Список, разбитый на «Сегодня» и «Ранее». */
export function NotificationGroupsList({ items, onOpen, compact }: NotificationGroupsListProps) {
  const groups = groupByDay(items);
  const sections = [
    { key: 'today', title: 'Сегодня', items: groups.today },
    { key: 'earlier', title: 'Ранее', items: groups.earlier },
  ].filter((section) => section.items.length > 0);

  return (
    <div className="flex flex-col gap-2">
      {sections.map((section) => (
        <section key={section.key} aria-label={section.title}>
          <h3
            className={cn(
              'pb-1 text-xs font-medium uppercase tracking-wide text-subtle-foreground',
              compact ? 'px-2.5' : 'px-3',
            )}
          >
            {section.title}
          </h3>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => (
              <li key={item.id}>
                <NotificationItem notification={item} onOpen={onOpen} compact={compact} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
