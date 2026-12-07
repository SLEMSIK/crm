import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import type { NotificationTab } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { NotificationGroupsList } from './notification-list';
import { NotificationTabs } from './notification-tabs';
import { useNotificationActions, useNotificationFeed, useUnreadCounts } from './use-notifications';

const PANEL_LIMIT = 15;

/** Колокольчик в шапке: счётчик непрочитанных и выпадающая панель последних уведомлений. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<NotificationTab>('all');
  const counts = useUnreadCounts();
  const feed = useNotificationFeed({ tab, limit: PANEL_LIMIT, enabled: open });
  const { open: openNotification, readAll } = useNotificationActions();
  const items = feed.data?.pages[0]?.items ?? [];
  const unread = counts.all;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={unread > 0 ? `Уведомления, непрочитанных: ${unread}` : 'Уведомления'}
        >
          <Bell className="!size-[18px]" aria-hidden />
          {unread > 0 && (
            <span
              className="absolute right-1 top-1 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-primary-foreground ring-2 ring-surface/60"
              aria-hidden
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="flex max-h-[min(72dvh,620px)] w-[min(400px,calc(100vw-1rem))] flex-col p-0"
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
          <h2 className="text-[15px] font-semibold">Уведомления</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={counts[tab] === 0}
            loading={readAll.isPending}
            onClick={() => readAll.mutate(tab)}
          >
            <CheckCheck aria-hidden />
            Прочитать все
          </Button>
        </div>
        <div className="px-3 pb-2">
          <NotificationTabs value={tab} onChange={setTab} counts={counts} />
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          {feed.isPending ? (
            <div className="flex flex-col gap-3 p-2.5" aria-busy>
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="flex gap-3">
                  <Skeleton className="size-8 shrink-0 rounded-full" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : feed.isError ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              Не удалось загрузить уведомления
            </p>
          ) : items.length === 0 ? (
            <div className="px-5 py-9 text-center">
              <Bell className="mx-auto mb-2 size-6 text-accent-text" aria-hidden />
              <p className="text-sm font-medium">Пока тихо</p>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Здесь появятся уведомления о задачах, счетах и событиях.
              </p>
            </div>
          ) : (
            <NotificationGroupsList
              items={items}
              compact
              onOpen={(notification) => {
                setOpen(false);
                openNotification(notification);
              }}
            />
          )}
        </div>
        <div className="border-t px-3 py-2 text-center">
          <Button variant="link" size="sm" asChild>
            <Link to="/notifications" onClick={() => setOpen(false)}>
              Все уведомления
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
