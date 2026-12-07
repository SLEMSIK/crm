import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { TaskListItem, TaskListParams } from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';

const DEFAULT_PAGE_SIZE = 20;

/** Список задач с подгрузкой по мере прокрутки: колонка доски, канбана, Гант. */
export function useTaskColumn(params: TaskListParams, pageSize = DEFAULT_PAGE_SIZE) {
  const query = useInfiniteQuery({
    queryKey: taskKeys.list({ ...params, limit: pageSize, scope: 'infinite' }),
    queryFn: ({ pageParam }) => tasksApi.list({ ...params, page: pageParam, limit: pageSize }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });

  const items = useMemo<TaskListItem[]>(() => {
    // При сдвиге страниц (задача переехала между запросами) возможны дубли — убираем.
    const seen = new Set<string>();
    const result: TaskListItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }, [query.data]);

  return { ...query, items, total: query.data?.pages[0]?.total ?? 0 };
}
