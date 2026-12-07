import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  DEADLINE_BUCKETS,
  DEADLINE_BUCKET_LABELS,
  defaultDeadlineForBucket,
  type DeadlineBucket,
  type TaskListParams,
} from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { TaskTile, TaskTileSkeleton } from '../task-tile';
import { useTaskUi } from '../task-ui-store';
import { InfiniteSentinel } from './infinite-sentinel';
import { useOpenTask } from './task-nav';
import { useTaskColumn } from './use-task-column';
import type { TaskViewProps } from './types';

/** Цвета заголовков-стрелок: только токены темы. */
const BUCKET_STYLE: Record<DeadlineBucket, string> = {
  overdue: 'bg-danger/20 text-danger-text',
  today: 'bg-success/25 text-success-text',
  week: 'bg-accent/15 text-accent-text',
  next_week: 'bg-gradient-to-r from-success/20 to-accent/25 text-accent-text',
  none: 'bg-fill/20 text-muted-foreground',
  later: 'bg-primary/25 text-accent-text',
  done: 'bg-fill/10 text-subtle-foreground',
};

/** В эти колонки задачу нельзя создать кнопкой «+». */
const NO_CREATE: readonly DeadlineBucket[] = ['overdue', 'done'];

const ARROW_CLIP =
  '[clip-path:polygon(0_0,calc(100%-12px)_0,100%_50%,calc(100%-12px)_100%,0_100%,12px_50%)]';
const FIRST_ARROW_CLIP =
  '[clip-path:polygon(0_0,calc(100%-12px)_0,100%_50%,calc(100%-12px)_100%,0_100%)]';

interface ColumnProps {
  bucket: DeadlineBucket;
  first: boolean;
  params: TaskListParams;
  count: number | undefined;
  onItems: (bucket: DeadlineBucket, ids: string[]) => void;
}

function DeadlineColumn({ bucket, first, params, count, onItems }: ColumnProps) {
  const column = useTaskColumn({ ...params, bucket });
  const openTask = useOpenTask();
  const openCreate = useTaskUi((state) => state.openCreate);
  const label = DEADLINE_BUCKET_LABELS[bucket];
  const total = count ?? column.total;

  const ids = useMemo(() => column.items.map((item) => item.id), [column.items]);
  useEffect(() => onItems(bucket, ids), [bucket, ids, onItems]);

  const create = () => {
    const deadline = defaultDeadlineForBucket(bucket, new Date());
    openCreate({ deadline: deadline ? deadline.toISOString() : null });
  };

  return (
    <section
      aria-label={`${label}: ${total}`}
      className="flex h-full w-[82vw] max-w-[300px] shrink-0 snap-start flex-col sm:w-[272px]"
    >
      <header
        className={cn(
          'flex h-10 shrink-0 items-center justify-between gap-2 pl-5 pr-6 text-[13px] font-semibold',
          BUCKET_STYLE[bucket],
          first ? cn(FIRST_ARROW_CLIP, 'rounded-l-lg pl-3.5') : ARROW_CLIP,
        )}
      >
        <span className="truncate">{label}</span>
        <span className="tabular-nums">{total}</span>
      </header>

      {!NO_CREATE.includes(bucket) ? (
        <button
          type="button"
          onClick={create}
          aria-label={`Создать задачу: ${label}`}
          className="mt-2 flex h-8 shrink-0 items-center justify-center rounded-lg border border-dashed text-muted-foreground transition hover:border-accent/50 hover:bg-accent/10 hover:text-accent-text"
        >
          <Plus className="size-4" aria-hidden />
        </button>
      ) : (
        <div className="mt-2 h-8 shrink-0" aria-hidden />
      )}

      <div className="scrollbar-thin -mr-1 mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pb-2 pr-1 pt-0.5">
        {column.isPending && (
          <>
            <TaskTileSkeleton />
            <TaskTileSkeleton />
          </>
        )}
        {column.isError && (
          <p className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger-text">
            {getErrorMessage(column.error, 'Не удалось загрузить задачи')}
          </p>
        )}
        {column.isSuccess && column.items.length === 0 && (
          <p className="px-2 py-6 text-center text-[13px] text-subtle-foreground">Нет задач</p>
        )}
        {column.items.map((task) => (
          <TaskTile key={task.id} task={task} onOpen={openTask} dimmed={bucket === 'done'} />
        ))}
        <InfiniteSentinel
          hasMore={column.hasNextPage}
          loading={column.isFetchingNextPage}
          onReach={() => void column.fetchNextPage()}
        />
      </div>
    </section>
  );
}

/** Вид «Сроки»: колонки вычисляются по крайнему сроку относительно текущего момента. */
export function DeadlinesView({ params, onOrder }: TaskViewProps) {
  const queryClient = useQueryClient();

  const counts = useQuery({
    queryKey: taskKeys.boardCounts(params),
    queryFn: () => tasksApi.boardCounts(params),
    placeholderData: (previous) => previous,
  });

  // Карточки переезжают сами: раз в минуту (сегодня → просрочено) и ровно в начале
  // новой минуты — значит, и в московскую полночь — данные доски запрашиваются заново.
  useEffect(() => {
    let interval: number | undefined;
    const refresh = () => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === 'tasks' &&
          (query.queryKey[1] === 'list' || query.queryKey[1] === 'board-counts'),
      });
    };
    const timeout = window.setTimeout(
      () => {
        refresh();
        interval = window.setInterval(refresh, 60_000);
      },
      60_000 - (Date.now() % 60_000) + 500,
    );
    return () => {
      window.clearTimeout(timeout);
      if (interval) window.clearInterval(interval);
    };
  }, [queryClient]);

  // Порядок задач для стрелок «предыдущая / следующая» в карточке: колонка за колонкой.
  const order = useMemo(() => new Map<DeadlineBucket, string[]>(), []);
  const handleItems = useMemo(
    () => (bucket: DeadlineBucket, ids: string[]) => {
      order.set(bucket, ids);
      onOrder(DEADLINE_BUCKETS.flatMap((item) => order.get(item) ?? []));
    },
    [order, onOrder],
  );

  return (
    <div
      className="scrollbar-thin -mx-4 flex h-[calc(100dvh-21rem)] min-h-[420px] snap-x snap-mandatory gap-1.5 overflow-x-auto px-4 pb-2 md:mx-0 md:h-[calc(100dvh-17rem)] md:snap-none md:px-0"
      role="region"
      aria-label="Задачи по срокам"
    >
      {DEADLINE_BUCKETS.map((bucket, index) => (
        <DeadlineColumn
          key={bucket}
          bucket={bucket}
          first={index === 0}
          params={params}
          count={counts.data?.[bucket]}
          onItems={handleItems}
        />
      ))}
    </div>
  );
}
