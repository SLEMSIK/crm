import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Ban } from 'lucide-react';
import { toast } from 'sonner';
import { TASK_STATUSES, TASK_STATUS_LABELS, type TaskListItem, type TaskStatus } from '@crm/shared';
import { taskKeys } from '@/api/tasks';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { requestStatusChange } from '../task-actions';
import { TaskTile, TaskTileSkeleton } from '../task-tile';
import { InfiniteSentinel } from './infinite-sentinel';
import { useOpenTask } from './task-nav';
import { useTaskColumn } from './use-task-column';
import type { TaskViewProps } from './types';

const STATUS_DOT: Record<TaskStatus, string> = {
  new: 'bg-fill/60',
  in_progress: 'bg-accent',
  review: 'bg-warning',
  done: 'bg-success',
};

type ColumnQuery = ReturnType<typeof useTaskColumn>;

/** Карточка, оптимистично перенесённая в другую колонку до ответа сервера. */
interface PendingMove {
  task: TaskListItem;
  to: TaskStatus;
}

function DraggableTile({
  task,
  onOpen,
  isActive,
}: {
  task: TaskListItem;
  onOpen: (id: string) => void;
  isActive: boolean;
}) {
  const { setNodeRef, listeners } = useDraggable({
    id: task.id,
    data: { task },
    disabled: task.permissions.transitions.length === 0,
  });
  return (
    <TaskTile
      ref={setNodeRef}
      task={task}
      onOpen={onOpen}
      dimmed={isActive}
      className="touch-manipulation"
      {...listeners}
    />
  );
}

interface KanbanColumnProps {
  status: TaskStatus;
  query: ColumnQuery;
  items: TaskListItem[];
  activeTask: TaskListItem | null;
  onOpen: (id: string) => void;
}

function KanbanColumn({ status, query, items, activeTask, onOpen }: KanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const label = TASK_STATUS_LABELS[status];

  const isSource = activeTask?.status === status;
  const allowed =
    activeTask !== null &&
    !isSource &&
    activeTask.permissions.transitions.some((transition) => transition.to === status);
  const blocked = activeTask !== null && !isSource && !allowed;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${label}: ${query.total}`}
      aria-disabled={blocked || undefined}
      className={cn(
        'glass-subtle relative flex h-full w-[82vw] max-w-[320px] shrink-0 snap-start flex-col rounded-2xl p-2 transition sm:w-[288px] xl:w-auto xl:max-w-none xl:flex-1',
        allowed && 'ring-2 ring-accent/40',
        allowed && isOver && 'bg-accent/10 ring-accent',
        blocked && 'cursor-not-allowed opacity-45',
      )}
    >
      <header className="flex h-9 shrink-0 items-center gap-2 px-2 text-[13px] font-semibold">
        <span className={cn('size-2 rounded-full', STATUS_DOT[status])} aria-hidden />
        <span className="truncate">{label}</span>
        <span className="rounded-full bg-fill/20 px-1.5 text-[11px] tabular-nums text-muted-foreground">
          {query.total}
        </span>
        {blocked && (
          <span className="ml-auto flex items-center gap-1 text-xs font-normal text-muted-foreground">
            <Ban className="size-3.5" aria-hidden />
            Недоступно
          </span>
        )}
      </header>

      <div className="scrollbar-thin mt-1 min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {query.isPending && (
          <>
            <TaskTileSkeleton />
            <TaskTileSkeleton />
          </>
        )}
        {query.isError && (
          <p className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger-text">
            {getErrorMessage(query.error, 'Не удалось загрузить задачи')}
          </p>
        )}
        {query.isSuccess && items.length === 0 && (
          <p className="px-2 py-8 text-center text-[13px] text-subtle-foreground">
            {allowed ? 'Перетащите сюда' : 'Нет задач'}
          </p>
        )}
        {items.map((task) => (
          <DraggableTile
            key={task.id}
            task={task}
            onOpen={onOpen}
            isActive={activeTask?.id === task.id}
          />
        ))}
        <InfiniteSentinel
          hasMore={query.hasNextPage}
          loading={query.isFetchingNextPage}
          onReach={() => void query.fetchNextPage()}
        />
      </div>
    </section>
  );
}

/** Вид «Канбан»: колонки по статусам, перетаскивание меняет статус по правилам жизненного цикла. */
export function KanbanView({ params, onOrder }: TaskViewProps) {
  const queryClient = useQueryClient();
  const openTask = useOpenTask();
  const [activeTask, setActiveTask] = useState<TaskListItem | null>(null);
  const [moves, setMoves] = useState<Record<string, PendingMove>>({});

  // Число колонок фиксировано, поэтому хуки вызываются явно.
  const columnNew = useTaskColumn({ ...params, status: 'new' });
  const columnInProgress = useTaskColumn({ ...params, status: 'in_progress' });
  const columnReview = useTaskColumn({ ...params, status: 'review' });
  const columnDone = useTaskColumn({ ...params, status: 'done' });
  const queries = useMemo<Record<TaskStatus, ColumnQuery>>(
    () => ({
      new: columnNew,
      in_progress: columnInProgress,
      review: columnReview,
      done: columnDone,
    }),
    [columnNew, columnInProgress, columnReview, columnDone],
  );

  const itemsByStatus = useMemo(() => {
    const result = {} as Record<TaskStatus, TaskListItem[]>;
    for (const status of TASK_STATUSES) {
      const base = queries[status].items.filter((task) => {
        const move = moves[task.id];
        return !move || move.to === status;
      });
      const baseIds = new Set(base.map((task) => task.id));
      const movedIn = Object.values(moves)
        .filter((move) => move.to === status && !baseIds.has(move.task.id))
        .map((move) => ({ ...move.task, status }));
      result[status] = [...movedIn, ...base];
    }
    return result;
  }, [queries, moves]);

  const order = useMemo(
    () => TASK_STATUSES.flatMap((status) => itemsByStatus[status].map((task) => task.id)),
    [itemsByStatus],
  );
  const orderKey = order.join(',');
  useEffect(() => {
    onOrder(order);
    // Порядок сравнивается по содержимому, а не по ссылке на массив.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey, onOrder]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );

  const clearMove = (taskId: string) =>
    setMoves((current) => {
      const { [taskId]: _removed, ...rest } = current;
      return rest;
    });

  const handleDragStart = (event: DragStartEvent) => {
    const task = event.active.data.current?.task as TaskListItem | undefined;
    setActiveTask(task ?? null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const task = activeTask;
    setActiveTask(null);
    const target = event.over?.id;
    if (!task || typeof target !== 'string' || target === task.status) return;

    const transition = task.permissions.transitions.find((item) => item.to === target);
    if (!transition) {
      toast.error(`Нельзя перевести задачу в статус «${TASK_STATUS_LABELS[target as TaskStatus]}»`);
      return;
    }

    // Оптимистично переносим карточку; при отмене или ошибке она вернётся на место.
    setMoves((current) => ({ ...current, [task.id]: { task, to: transition.to } }));
    const changed = await requestStatusChange(task, transition);
    if (changed) await queryClient.invalidateQueries({ queryKey: taskKeys.all });
    clearMove(task.id);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={(event) => void handleDragEnd(event)}
      onDragCancel={() => setActiveTask(null)}
    >
      <div
        className="scrollbar-thin -mx-4 flex h-[calc(100dvh-21rem)] min-h-[420px] snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:h-[calc(100dvh-17rem)] md:snap-none md:px-0"
        role="region"
        aria-label="Канбан задач"
      >
        {TASK_STATUSES.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            query={queries[status]}
            items={itemsByStatus[status]}
            activeTask={activeTask}
            onOpen={openTask}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {activeTask && <TaskTile task={activeTask} dragging className="w-[272px]" />}
      </DragOverlay>
    </DndContext>
  );
}
