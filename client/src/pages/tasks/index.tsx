import { useCallback, useMemo, useRef } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { TaskView } from '@crm/shared';
import { profileApi } from '@/api';
import { toListParams, useTaskFilters } from '@/features/tasks/filters';
import { TaskFiltersBar } from '@/features/tasks/filters-bar';
import { TaskCardModal } from '@/features/tasks/task-card-modal';
import { DeadlinesView } from '@/features/tasks/views/deadlines-view';
import { GanttView } from '@/features/tasks/views/gantt-view';
import { KanbanView } from '@/features/tasks/views/kanban-view';
import { ListView } from '@/features/tasks/views/list-view';
import { useCurrentUser, useSetCurrentUser } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';

export default function TasksPage() {
  const user = useCurrentUser();
  const setCurrentUser = useSetCurrentUser();
  const navigate = useNavigate();
  const location = useLocation();
  const { taskId } = useParams<{ taskId?: string }>();
  const { filters, sorting, setFilters, replaceFilters, setSorting } = useTaskFilters();

  // Вид запоминается за пользователем: меняем сразу, сохраняем на сервере в фоне.
  const view = user.tasksView;
  const saveView = useMutation({
    mutationFn: (tasksView: TaskView) => profileApi.update({ tasksView }),
    onSuccess: setCurrentUser,
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить вид')),
  });
  const changeView = (next: TaskView) => {
    if (next === view) return;
    setCurrentUser({ ...user, tasksView: next });
    saveView.mutate(next);
  };

  const filtersKey = JSON.stringify(filters);
  const params = useMemo(
    () => toListParams(filters),
    // Параметры пересчитываются только при реальной смене фильтров.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtersKey],
  );

  // Порядок задач активного вида — для стрелок «предыдущая / следующая» в карточке.
  const orderRef = useRef<string[]>([]);
  const handleOrder = useCallback((ids: string[]) => {
    orderRef.current = ids;
  }, []);

  const openTask = useCallback(
    (id: string) =>
      navigate({ pathname: `/tasks/${id}`, search: location.search }, { replace: true }),
    [navigate, location.search],
  );
  const closeTask = useCallback(
    () => navigate({ pathname: '/tasks', search: location.search }),
    [navigate, location.search],
  );
  const step = (delta: 1 | -1) => {
    if (!taskId) return;
    const index = orderRef.current.indexOf(taskId);
    const next = index === -1 ? undefined : orderRef.current[index + delta];
    if (next) openTask(next);
  };

  const viewProps = { params, onOrder: handleOrder };

  return (
    <>
      <TaskFiltersBar
        filters={filters}
        setFilters={setFilters}
        replaceFilters={replaceFilters}
        view={view}
        onViewChange={changeView}
      />

      {view === 'deadlines' && <DeadlinesView {...viewProps} />}
      {view === 'kanban' && <KanbanView {...viewProps} />}
      {view === 'list' && <ListView {...viewProps} sorting={sorting} setSorting={setSorting} />}
      {view === 'gantt' && <GanttView {...viewProps} />}

      {taskId && (
        <TaskCardModal
          taskId={taskId}
          onClose={closeTask}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
        />
      )}
    </>
  );
}
