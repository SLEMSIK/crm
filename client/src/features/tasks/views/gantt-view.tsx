import { useSettings } from '@/hooks/useSettings';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarOff, ChartGantt, SearchX } from 'lucide-react';
import {
  DAY_MS,
  addDays,
  daysInMonth,
  moscowParts,
  startOfMoscowDay,
  startOfMoscowWeek,
  type TaskListItem,
} from '@crm/shared';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { formatDate, formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { StatusBadge } from '../task-bits';
import { PRIORITY_BAR_CLASS } from '../task-meta';
import { useOpenTask } from './task-nav';
import { useTaskColumn } from './use-task-column';
import type { TaskViewProps } from './types';

type Scale = 'day' | 'week' | 'month';

const SCALES: { value: Scale; label: string; pxPerDay: number }[] = [
  { value: 'day', label: 'День', pxPerDay: 44 },
  { value: 'week', label: 'Неделя', pxPerDay: 18 },
  { value: 'month', label: 'Месяц', pxPerDay: 6 },
];

const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 56;
/** Диаграмма не уходит дальше года в обе стороны от сегодняшнего дня. */
const MAX_SPAN_DAYS = 365;

interface GanttRow {
  task: TaskListItem;
  depth: number;
  start: Date;
  end: Date;
}

/** Подзадачи идут сразу под родителем, если родитель тоже есть на диаграмме. */
function buildRows(tasks: TaskListItem[]): GanttRow[] {
  const ids = new Set(tasks.map((task) => task.id));
  const children = new Map<string, TaskListItem[]>();
  const roots: TaskListItem[] = [];
  for (const task of tasks) {
    if (task.parentId && ids.has(task.parentId)) {
      const list = children.get(task.parentId) ?? [];
      list.push(task);
      children.set(task.parentId, list);
    } else {
      roots.push(task);
    }
  }

  const rows: GanttRow[] = [];
  const visit = (task: TaskListItem, depth: number) => {
    if (!task.deadline) return;
    const end = new Date(task.deadline);
    const rawStart = new Date(task.startDate ?? task.createdAt);
    // Задача, созданная после своего срока, рисуется короткой полосой у срока.
    const start =
      rawStart.getTime() < end.getTime() ? rawStart : new Date(end.getTime() - DAY_MS / 4);
    rows.push({ task, depth, start, end });
    for (const child of children.get(task.id) ?? []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  return rows;
}

interface HeaderCell {
  key: string;
  label: string;
  width: number;
  muted?: boolean;
}

function buildHeader(
  rangeStart: Date,
  totalDays: number,
  scale: Scale,
  pxPerDay: number,
  workDays: number[],
) {
  const months: HeaderCell[] = [];
  const units: HeaderCell[] = [];

  let cursor = rangeStart;
  let remaining = totalDays;
  while (remaining > 0) {
    const { year, month, day } = moscowParts(cursor);
    const span = Math.min(daysInMonth(year, month) - day + 1, remaining);
    months.push({
      key: `${year}-${month}`,
      label:
        span * pxPerDay >= 90
          ? `${MONTHS[month - 1]} ${year}`
          : (MONTHS[month - 1] ?? '').slice(0, 3),
      width: span * pxPerDay,
    });
    cursor = addDays(cursor, span);
    remaining -= span;
  }

  if (scale === 'day') {
    for (let index = 0; index < totalDays; index += 1) {
      const parts = moscowParts(addDays(rangeStart, index));
      units.push({
        key: `d${index}`,
        label: String(parts.day),
        width: pxPerDay,
        muted: !workDays.includes(parts.weekday),
      });
    }
  } else if (scale === 'week') {
    for (let index = 0; index < totalDays; index += 7) {
      const parts = moscowParts(addDays(rangeStart, index));
      units.push({
        key: `w${index}`,
        label: `${String(parts.day).padStart(2, '0')}.${String(parts.month).padStart(2, '0')}`,
        width: Math.min(7, totalDays - index) * pxPerDay,
      });
    }
  }
  return { months, units };
}

/** Вид «Гант»: только просмотр, сроки меняются в карточке задачи. */
export function GanttView({ params, onOrder }: TaskViewProps) {
  const openTask = useOpenTask();
  const isMobile = useIsMobile();
  const [scale, setScale] = useState<Scale>('week');
  const scrollRef = useRef<HTMLDivElement>(null);
  const { workDays } = useSettings().tasks;

  const query = useTaskColumn({ ...params, sort: 'deadline', order: 'asc' }, 100);
  const { items } = query;

  const rows = useMemo(() => buildRows(items.filter((task) => task.deadline)), [items]);
  const undated = useMemo(() => items.filter((task) => !task.deadline), [items]);

  const order = useMemo(
    () => [...rows.map((row) => row.task.id), ...undated.map((task) => task.id)],
    [rows, undated],
  );
  useEffect(() => onOrder(order), [order, onOrder]);

  const pxPerDay = SCALES.find((item) => item.value === scale)?.pxPerDay ?? 18;
  const leftWidth = isMobile ? 132 : 280;

  // «Сегодня» фиксируется на время жизни вида: линия не должна прыгать при перерисовках.
  const [now] = useState(() => new Date());

  const { rangeStart, totalDays } = useMemo(() => {
    const today = startOfMoscowDay(now).getTime();
    const limitStart = today - MAX_SPAN_DAYS * DAY_MS;
    const limitEnd = today + MAX_SPAN_DAYS * DAY_MS;
    let min = today;
    let max = today;
    for (const row of rows) {
      min = Math.min(min, row.start.getTime());
      max = Math.max(max, row.end.getTime());
    }
    const start = startOfMoscowWeek(new Date(Math.max(min, limitStart) - 7 * DAY_MS));
    const end = Math.min(max, limitEnd) + 21 * DAY_MS;
    // Целое число недель — сетка недельного масштаба совпадает с понедельниками.
    const days = Math.ceil((end - start.getTime()) / DAY_MS / 7) * 7;
    return { rangeStart: start, totalDays: days };
  }, [rows, now]);

  const totalWidth = totalDays * pxPerDay;
  const offset = useCallback(
    (date: Date) =>
      Math.max(
        0,
        Math.min(totalWidth, ((date.getTime() - rangeStart.getTime()) / DAY_MS) * pxPerDay),
      ),
    [rangeStart, pxPerDay, totalWidth],
  );
  const header = useMemo(
    () => buildHeader(rangeStart, totalDays, scale, pxPerDay, workDays),
    [rangeStart, totalDays, scale, pxPerDay, workDays],
  );
  const todayOffset = offset(now);

  const scrollToToday = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ left: Math.max(0, todayOffset - (node.clientWidth - leftWidth) / 3) });
  }, [todayOffset, leftWidth]);

  const hasRows = rows.length > 0;
  useEffect(() => {
    if (hasRows) scrollToToday();
  }, [hasRows, scale, scrollToToday]);

  if (query.isPending) {
    return (
      <GlassPanel className="space-y-3 p-4">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-8 w-full" />
        ))}
      </GlassPanel>
    );
  }
  if (query.isError) {
    return (
      <GlassPanel>
        <EmptyState
          icon={SearchX}
          title="Не удалось загрузить задачи"
          description={getErrorMessage(query.error)}
          action={<Button onClick={() => void query.refetch()}>Повторить</Button>}
        />
      </GlassPanel>
    );
  }
  if (items.length === 0) {
    return (
      <GlassPanel>
        <EmptyState
          icon={ChartGantt}
          title="Задач не найдено"
          description="Измените фильтры или создайте новую задачу."
          className="py-16"
        />
      </GlassPanel>
    );
  }

  const gridUnit = scale === 'day' ? pxPerDay : scale === 'week' ? pxPerDay * 7 : 0;

  return (
    <div className="space-y-4">
      <GlassPanel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2.5">
          <div
            role="group"
            aria-label="Масштаб"
            className="flex gap-0.5 rounded-lg bg-fill/15 p-0.5"
          >
            {SCALES.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={scale === item.value}
                onClick={() => setScale(item.value)}
                className={cn(
                  'h-7 rounded-md px-3 text-[13px] font-medium transition',
                  scale === item.value
                    ? 'bg-surface text-foreground shadow-glass-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <Button variant="secondary" size="sm" onClick={scrollToToday} disabled={!hasRows}>
            Сегодня
          </Button>
        </div>

        {hasRows ? (
          <div
            ref={scrollRef}
            className="scrollbar-thin max-h-[calc(100dvh-22rem)] min-h-[240px] overflow-auto"
            role="region"
            aria-label="Диаграмма Ганта"
            tabIndex={0}
          >
            <div className="relative" style={{ width: leftWidth + totalWidth }}>
              {/* Шапка */}
              <div className="sticky top-0 z-20 flex" style={{ height: HEADER_HEIGHT }}>
                <div
                  className="sticky left-0 z-30 flex shrink-0 items-end border-b border-r bg-surface px-3 pb-2 text-xs font-medium text-subtle-foreground"
                  style={{ width: leftWidth }}
                >
                  Задача
                </div>
                <div className="flex flex-col border-b bg-surface" style={{ width: totalWidth }}>
                  <div className="flex h-7">
                    {header.months.map((cell) => (
                      <div
                        key={cell.key}
                        className="shrink-0 truncate border-r px-2 pt-1.5 text-xs font-medium"
                        style={{ width: cell.width }}
                      >
                        {cell.label}
                      </div>
                    ))}
                  </div>
                  <div className="flex h-7">
                    {header.units.map((cell) => (
                      <div
                        key={cell.key}
                        className={cn(
                          'shrink-0 truncate border-r pt-1 text-center text-[11px] tabular-nums text-muted-foreground',
                          cell.muted && 'bg-fill/10 text-subtle-foreground',
                        )}
                        style={{ width: cell.width }}
                      >
                        {cell.label}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Строки */}
              {rows.map(({ task, depth, start, end }) => {
                const left = offset(start);
                const width = Math.max(6, offset(end) - left);
                return (
                  <div key={task.id} className="group flex" style={{ height: ROW_HEIGHT }}>
                    <div
                      className="sticky left-0 z-10 flex shrink-0 items-center border-b border-r bg-surface px-3"
                      style={{ width: leftWidth }}
                    >
                      <button
                        type="button"
                        onClick={() => openTask(task.id)}
                        className={cn(
                          'min-w-0 truncate text-left text-[13px] font-medium hover:underline',
                          task.status === 'done' && 'text-muted-foreground line-through',
                        )}
                        style={{ paddingLeft: depth * (isMobile ? 8 : 16) }}
                        title={task.title}
                      >
                        {task.title}
                      </button>
                    </div>
                    <div
                      className="relative border-b transition-colors group-hover:bg-fill/5"
                      style={{
                        width: totalWidth,
                        backgroundImage: gridUnit
                          ? `repeating-linear-gradient(to right, rgb(var(--border) / 0.07) 0 1px, transparent 1px ${gridUnit}px)`
                          : undefined,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => openTask(task.id)}
                        aria-label={`${task.title}: ${formatDate(start)} — ${formatDateTime(end)}`}
                        title={`${formatDate(start)} — ${formatDateTime(end)}`}
                        className={cn(
                          'absolute top-2.5 h-5 rounded-md shadow-glass-sm transition hover:brightness-110',
                          PRIORITY_BAR_CLASS[task.priority],
                          task.status === 'done' && 'opacity-40',
                        )}
                        style={{ left, width }}
                      />
                    </div>
                  </div>
                );
              })}

              {/* Линия «сегодня» */}
              <div
                className="pointer-events-none absolute bottom-0 z-10 w-0.5 bg-danger"
                style={{ left: leftWidth + todayOffset, top: HEADER_HEIGHT - 6 }}
                aria-hidden
              >
                <span className="absolute -left-[3px] -top-1 size-2 rounded-full bg-danger" />
              </div>
            </div>
          </div>
        ) : (
          <EmptyState
            icon={CalendarOff}
            title="Нет задач со сроком"
            description="На диаграмме показываются задачи с крайним сроком. Задачи без срока — в списке ниже."
            className="py-12"
          />
        )}

        {query.hasNextPage && (
          <div className="flex justify-center border-t p-2.5">
            <Button
              variant="secondary"
              size="sm"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Загрузить ещё ({items.length} из {query.total})
            </Button>
          </div>
        )}
      </GlassPanel>

      {undated.length > 0 && (
        <GlassPanel className="overflow-hidden">
          <h2 className="border-b px-4 py-3 text-sm font-semibold">
            Без срока <span className="font-normal text-muted-foreground">{undated.length}</span>
          </h2>
          <ul>
            {undated.map((task) => (
              <li key={task.id} className="border-b last:border-b-0">
                <button
                  type="button"
                  onClick={() => openTask(task.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-fill/10"
                >
                  <span
                    className={cn(
                      'h-5 w-1 shrink-0 rounded-full',
                      PRIORITY_BAR_CLASS[task.priority],
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{task.title}</span>
                  <StatusBadge status={task.status} className="shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}
    </div>
  );
}
