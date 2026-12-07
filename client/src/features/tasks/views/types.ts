import type { TaskListParams } from '@crm/shared';

export interface TaskViewProps {
  /** Фильтры страницы в виде параметров запроса списка. */
  params: TaskListParams;
  /**
   * Вид сообщает странице порядок загруженных задач — по нему работают
   * стрелки «предыдущая / следующая» в карточке задачи.
   */
  onOrder: (ids: string[]) => void;
}
