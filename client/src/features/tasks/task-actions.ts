import { toast } from 'sonner';
import type { TaskListItem, TaskTransition } from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { getErrorMessage } from '@/lib/errors';
import { queryClient } from '@/lib/queryClient';
import { useTaskUi } from './task-ui-store';

/**
 * Смена статуса задачи. Если переход требует комментария — сначала диалог
 * (его рисует TaskHosts). true — статус сменён, false — отмена или ошибка.
 */
export async function requestStatusChange(
  task: Pick<TaskListItem, 'id' | 'title'>,
  transition: TaskTransition,
): Promise<boolean> {
  let comment: string | undefined;

  if (transition.commentRequired) {
    const answer = await new Promise<string | null>((resolve) => {
      useTaskUi.getState().askStatusComment({ task, transition, resolve });
    });
    useTaskUi.getState().closeStatusComment();
    if (answer === null) return false;
    comment = answer;
  }

  try {
    const updated = await tasksApi.setStatus(task.id, { status: transition.to, comment });
    queryClient.setQueryData(taskKeys.detail(task.id), updated);
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    return true;
  } catch (error) {
    toast.error(getErrorMessage(error, 'Не удалось сменить статус'));
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    return false;
  }
}
