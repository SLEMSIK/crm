import { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import type { NotificationTab } from '@crm/shared';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { NotificationGroupsList } from '@/features/notifications/notification-list';
import { NotificationTabs } from '@/features/notifications/notification-tabs';
import {
  useNotificationActions,
  useNotificationFeed,
  useUnreadCounts,
} from '@/features/notifications/use-notifications';
import { InfiniteSentinel } from '@/features/tasks/views/infinite-sentinel';

export default function NotificationsPage() {
  const [tab, setTab] = useState<NotificationTab>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const counts = useUnreadCounts();
  const feed = useNotificationFeed({ tab, unreadOnly, limit: 30 });
  const { open, readAll } = useNotificationActions();
  const items = feed.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <PageHeader
        title="Уведомления"
        actions={
          <Button
            variant="secondary"
            size="sm"
            disabled={counts[tab] === 0}
            loading={readAll.isPending}
            onClick={() => readAll.mutate(tab)}
          >
            <CheckCheck aria-hidden />
            Прочитать все
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <NotificationTabs value={tab} onChange={setTab} counts={counts} />
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted-foreground">
          <Switch checked={unreadOnly} onCheckedChange={setUnreadOnly} />
          Только непрочитанные
        </label>
      </div>

      <GlassPanel className="mx-auto max-w-3xl p-2 sm:p-3">
        {feed.isPending ? (
          <div className="flex flex-col gap-4 p-3" aria-busy>
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="flex gap-3">
                <Skeleton className="size-10 shrink-0 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : feed.isError ? (
          <EmptyState
            icon={Bell}
            title="Не удалось загрузить уведомления"
            action={
              <Button variant="secondary" onClick={() => void feed.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={unreadOnly ? 'Непрочитанных нет' : 'Пока тихо'}
            description={
              unreadOnly
                ? 'Все уведомления в этом разделе прочитаны.'
                : 'Здесь появятся уведомления о задачах, счетах и событиях.'
            }
          />
        ) : (
          <>
            <NotificationGroupsList items={items} onOpen={open} />
            <InfiniteSentinel
              hasMore={feed.hasNextPage}
              loading={feed.isFetchingNextPage}
              onReach={() => void feed.fetchNextPage()}
            />
          </>
        )}
      </GlassPanel>
    </>
  );
}
