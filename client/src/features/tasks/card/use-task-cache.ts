import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { TaskDetail } from '@crm/shared';
import { taskKeys } from '@/api/tasks';
import { getErrorMessage } from '@/lib/errors';

/** Точечное обновление кэша карточки и обновление списков после изменений. */
export function useTaskCache(taskId: string) {
  const queryClient = useQueryClient();

  const patchDetail = useCallback(
    (changes: Partial<TaskDetail>) => {
      queryClient.setQueryData<TaskDetail>(taskKeys.detail(taskId), (current) =>
        current ? { ...current, ...changes } : current,
      );
    },
    [queryClient, taskId],
  );

  const setDetail = useCallback(
    (task: TaskDetail) => queryClient.setQueryData(taskKeys.detail(taskId), task),
    [queryClient, taskId],
  );

  /** Перезапрашивает всё, что зависит от задач: списки, счётчики, саму карточку. */
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
    [queryClient],
  );

  const fail = useCallback(
    (error: unknown, fallback: string) => {
      toast.error(getErrorMessage(error, fallback));
      void refresh();
    },
    [refresh],
  );

  return { patchDetail, setDetail, refresh, fail };
}
