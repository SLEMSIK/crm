import { useCallback } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type {
  NotificationDto,
  NotificationPage,
  NotificationTab,
  NotificationUnreadCounts,
} from '@crm/shared';
import { navApi, navKeys, notificationKeys, notificationsApi } from '@/api/system';
import { getErrorMessage } from '@/lib/errors';

const EMPTY_COUNTS: NotificationUnreadCounts = { all: 0, tasks: 0, payments: 0, calendar: 0 };

export function useUnreadCounts(): NotificationUnreadCounts {
  const query = useQuery({
    queryKey: notificationKeys.unread,
    queryFn: notificationsApi.unreadCount,
  });
  return query.data ?? EMPTY_COUNTS;
}

export function useNavCounters() {
  const query = useQuery({ queryKey: navKeys.counters, queryFn: navApi.counters });
  return query.data;
}

interface ListOptions {
  tab: NotificationTab;
  unreadOnly?: boolean;
  limit?: number;
  enabled?: boolean;
}

/** Лента уведомлений с подгрузкой: следующая страница — по nextBefore. */
export function useNotificationFeed({ tab, unreadOnly = false, limit = 20, enabled }: ListOptions) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list({ tab, unreadOnly, limit }),
    queryFn: ({ pageParam }) =>
      notificationsApi.list({
        tab,
        limit,
        unread: unreadOnly ? 'true' : undefined,
        before: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled,
  });
}

type Feed = InfiniteData<NotificationPage, string | null>;

/** Помечает уведомление прочитанным и ведёт к объекту; «Прочитать все». */
export function useNotificationActions() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
    [queryClient],
  );

  const read = useMutation({
    mutationFn: (id: string) => notificationsApi.read(id),
    onMutate: (id) => {
      // Точка непрочитанного гаснет сразу, не дожидаясь ответа.
      const readAt = new Date().toISOString();
      queryClient.setQueriesData<Feed>({ queryKey: ['notifications', 'list'] }, (feed) =>
        feed
          ? {
              ...feed,
              pages: feed.pages.map((page) => ({
                ...page,
                items: page.items.map((item) =>
                  item.id === id && !item.readAt ? { ...item, readAt } : item,
                ),
              })),
            }
          : feed,
      );
    },
    onSettled: () => void refresh(),
  });

  const readAll = useMutation({
    mutationFn: (tab: NotificationTab) => notificationsApi.readAll(tab),
    onSuccess: () => void refresh(),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось отметить прочитанными')),
  });

  const open = useCallback(
    (notification: Pick<NotificationDto, 'id' | 'link' | 'readAt'>) => {
      if (!notification.readAt) read.mutate(notification.id);
      if (notification.link) void navigate(notification.link);
    },
    [navigate, read],
  );

  return { open, markRead: read.mutate, readAll };
}
