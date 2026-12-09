import { usePriorityLabels } from '@/hooks/useSettings';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  CheckCheck,
  ChevronRight,
  Flag,
  FolderKanban,
  ListTodo,
  SearchX,
  UserRound,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  TASK_PRIORITIES,
  formatMinutes,
  fullName,
  shortName,
  type TaskBulkInput,
  type TaskBulkResult,
  type TaskListItem,
  type TaskListParams,
  type TaskSortField,
} from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserSelect } from '@/components/common/user-select';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { formatDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import type { TaskSorting } from '../filters';
import { DeadlineChip, PriorityBadge, StatusBadge } from '../task-bits';
import { PRIORITY_BAR_CLASS } from '../task-meta';
import { TaskQuickMenu, TaskTile, TaskTileSkeleton } from '../task-tile';
import { useOpenTask } from './task-nav';
import type { TaskViewProps } from './types';

const PAGE_SIZE = 25;
const COLUMNS = 10;
const MAX_ASSIGNEES = 3;

interface ListViewProps extends TaskViewProps {
  sorting: TaskSorting;
  setSorting: (patch: Partial<TaskSorting>) => void;
}

function SortableTh({
  field,
  sorting,
  setSorting,
  children,
}: {
  field: TaskSortField;
  sorting: TaskSorting;
  setSorting: (patch: Partial<TaskSorting>) => void;
  children: string;
}) {
  const active = sorting.sort === field;
  const toggle = () => {
    if (!active) setSorting({ sort: field, order: 'asc' });
    else if (sorting.order === 'asc') setSorting({ sort: field, order: 'desc' });
    else setSorting({ sort: null, order: 'asc' });
  };
  return (
    <Th aria-sort={active ? (sorting.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={toggle}
        className={cn(
          'group -mx-1.5 flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:text-foreground',
          active && 'text-foreground',
        )}
      >
        {children}
        {active && sorting.order === 'desc' ? (
          <ArrowDown className="size-3.5" aria-hidden />
        ) : (
          <ArrowUp
            className={cn('size-3.5', !active && 'opacity-0 group-hover:opacity-50')}
            aria-hidden
          />
        )}
      </button>
    </Th>
  );
}

interface RowProps {
  task: TaskListItem;
  depth: number;
  selected: Map<string, string>;
  onToggle: (task: TaskListItem, checked: boolean) => void;
  onOpen: (id: string) => void;
}

function SubtaskRows({
  parent,
  depth,
  ...rest
}: Omit<RowProps, 'task'> & { parent: TaskListItem }) {
  const params: TaskListParams = { parentId: parent.id, statusGroup: 'all', limit: 100 };
  const subtasks = useQuery({
    queryKey: taskKeys.list(params),
    queryFn: () => tasksApi.list(params),
  });

  if (subtasks.isPending) {
    return (
      <Tr>
        <Td colSpan={COLUMNS} className="py-2 text-[13px] text-muted-foreground">
          <span style={{ paddingLeft: depth * 24 + 36 }}>Загрузка подзадач…</span>
        </Td>
      </Tr>
    );
  }
  if (subtasks.isError) {
    return (
      <Tr>
        <Td colSpan={COLUMNS} className="py-2 text-[13px] text-danger-text">
          {getErrorMessage(subtasks.error, 'Не удалось загрузить подзадачи')}
        </Td>
      </Tr>
    );
  }
  return (
    <>
      {subtasks.data.items.map((task) => (
        <TaskRow key={task.id} task={task} depth={depth} {...rest} />
      ))}
    </>
  );
}

function TaskRow({ task, depth, selected, onToggle, onOpen }: RowProps) {
  const [expanded, setExpanded] = useState(false);
  const hasSubtasks = task.subtasksCount > 0;
  const extra = task.assignees.length - MAX_ASSIGNEES;

  return (
    <>
      <Tr
        className={cn('cursor-pointer', selected.has(task.id) && 'bg-accent/10')}
        onClick={() => onOpen(task.id)}
      >
        <Td className="w-10 pr-0" onClick={(event) => event.stopPropagation()}>
          <Checkbox
            checked={selected.has(task.id)}
            onCheckedChange={(checked) => onToggle(task, checked === true)}
            aria-label={`Выбрать задачу «${task.title}»`}
          />
        </Td>
        <Td className="min-w-[260px] max-w-[420px]">
          <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 24 }}>
            {hasSubtasks ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={expanded ? 'Свернуть подзадачи' : 'Показать подзадачи'}
                className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition hover:bg-fill/20 hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation();
                  setExpanded((value) => !value);
                }}
              >
                <ChevronRight
                  className={cn('size-4 transition-transform', expanded && 'rotate-90')}
                  aria-hidden
                />
              </button>
            ) : (
              <span className="size-6 shrink-0" aria-hidden />
            )}
            <span
              className={cn('h-5 w-1 shrink-0 rounded-full', PRIORITY_BAR_CLASS[task.priority])}
              aria-hidden
            />
            <button
              type="button"
              className={cn(
                'min-w-0 truncate text-left font-medium hover:underline',
                task.status === 'done' && 'text-muted-foreground line-through',
              )}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(task.id);
              }}
            >
              {task.title}
            </button>
            {task.project && (
              <span
                title={`Проект: ${task.project.name}`}
                className="flex max-w-[10rem] shrink-0 items-center gap-1 rounded-full bg-fill/10 px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                <FolderKanban className="size-3 shrink-0" aria-hidden />
                <span className="truncate">{task.project.name}</span>
              </span>
            )}
            {task.unreadComments > 0 && (
              <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-success px-1.5 text-[11px] font-semibold text-background">
                {task.unreadComments}
                <span className="sr-only"> непрочитанных комментариев</span>
              </span>
            )}
          </div>
        </Td>
        <Td>
          <PriorityBadge priority={task.priority} />
        </Td>
        <Td>
          <StatusBadge status={task.status} />
        </Td>
        <Td className="whitespace-nowrap">
          <DeadlineChip deadline={task.deadline} status={task.status} />
        </Td>
        <Td>
          <span className="flex items-center gap-2 whitespace-nowrap">
            <Avatar user={task.creator} size="xs" />
            {shortName(task.creator)}
          </span>
        </Td>
        <Td>
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="flex -space-x-1.5" title={task.assignees.map(fullName).join(', ')}>
              {task.assignees.slice(0, MAX_ASSIGNEES).map((assignee) => (
                <span key={assignee.id} className="flex rounded-full ring-2 ring-surface">
                  <Avatar user={assignee} size="xs" />
                </span>
              ))}
            </span>
            {task.assignees.length === 1 && task.assignees[0] && shortName(task.assignees[0])}
            {extra > 0 && <span className="text-xs text-muted-foreground">+{extra}</span>}
          </span>
        </Td>
        <Td className="whitespace-nowrap text-muted-foreground">{formatDate(task.createdAt)}</Td>
        <Td className="whitespace-nowrap tabular-nums">
          <span
            className={cn(
              task.estimateMinutes !== null &&
                task.spentMinutes > task.estimateMinutes &&
                'text-danger-text',
            )}
          >
            {formatMinutes(task.spentMinutes)}
          </span>
          <span className="text-muted-foreground">
            {' / '}
            {task.estimateMinutes !== null ? formatMinutes(task.estimateMinutes) : '—'}
          </span>
        </Td>
        <Td className="w-10 pl-0" onClick={(event) => event.stopPropagation()}>
          <TaskQuickMenu task={task} />
        </Td>
      </Tr>
      {expanded && (
        <SubtaskRows
          parent={task}
          depth={depth + 1}
          selected={selected}
          onToggle={onToggle}
          onOpen={onOpen}
        />
      )}
    </>
  );
}

interface BulkBarProps {
  selected: Map<string, string>;
  onClear: () => void;
}

/** Панель групповых действий. Права проверяются сервером по каждой задаче отдельно. */
function BulkBar({ selected, onClear }: BulkBarProps) {
  const priorityLabels = usePriorityLabels();
  const queryClient = useQueryClient();
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [openPanel, setOpenPanel] = useState<'assignees' | 'deadline' | null>(null);
  const [failed, setFailed] = useState<TaskBulkResult['failed']>([]);

  const bulk = useMutation({
    mutationFn: (action: TaskBulkInput['action']) =>
      tasksApi.bulk({ ids: [...selected.keys()], action }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      setOpenPanel(null);
      if (result.failed.length === 0) {
        toast.success(`Обновлено задач: ${result.updated.length}`);
        onClear();
      } else {
        toast.warning(`Обновлено: ${result.updated.length}, не удалось: ${result.failed.length}`);
        setFailed(result.failed);
      }
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось выполнить действие')),
  });

  return (
    <div
      role="toolbar"
      aria-label="Групповые действия"
      className="glass-strong sticky bottom-20 z-20 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center gap-1.5 rounded-2xl p-2 md:bottom-4"
    >
      <span className="px-2 text-sm font-medium">Выбрано: {selected.size}</span>

      <Popover
        open={openPanel === 'assignees'}
        onOpenChange={(open) => setOpenPanel(open ? 'assignees' : null)}
      >
        <PopoverTrigger asChild>
          <Button variant="secondary" size="sm">
            <UserRound aria-hidden />
            Исполнитель
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 space-y-3" side="top">
          <UserSelect
            multiple
            value={assigneeIds}
            onChange={setAssigneeIds}
            placeholder="Выберите исполнителей"
          />
          <Button
            size="sm"
            className="w-full"
            disabled={assigneeIds.length === 0}
            loading={bulk.isPending}
            onClick={() => bulk.mutate({ type: 'assignees', assigneeIds })}
          >
            Назначить
          </Button>
        </PopoverContent>
      </Popover>

      <Popover
        open={openPanel === 'deadline'}
        onOpenChange={(open) => setOpenPanel(open ? 'deadline' : null)}
      >
        <PopoverTrigger asChild>
          <Button variant="secondary" size="sm">
            <CalendarClock aria-hidden />
            Срок
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 space-y-3" side="top">
          <DateTimePicker value={deadline} onChange={setDeadline} placeholder="Новый срок" />
          <div className="flex gap-2">
            <Button
              size="sm"
              className="flex-1"
              disabled={!deadline}
              loading={bulk.isPending}
              onClick={() =>
                deadline && bulk.mutate({ type: 'deadline', deadline: deadline.toISOString() })
              }
            >
              Установить
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={bulk.isPending}
              onClick={() => bulk.mutate({ type: 'deadline', deadline: null })}
            >
              Без срока
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm">
            <Flag aria-hidden />
            Важность
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          {TASK_PRIORITIES.map((priority) => (
            <DropdownMenuItem
              key={priority}
              onSelect={() => bulk.mutate({ type: 'priority', priority })}
            >
              <span
                className={cn('size-2 rounded-full', PRIORITY_BAR_CLASS[priority])}
                aria-hidden
              />
              {priorityLabels[priority]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        variant="secondary"
        size="sm"
        loading={bulk.isPending}
        onClick={() => bulk.mutate({ type: 'complete' })}
      >
        <CheckCheck aria-hidden />
        Завершить
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Снять выделение" onClick={onClear}>
        <X />
      </Button>

      <Modal
        open={failed.length > 0}
        onOpenChange={(open) => {
          if (!open) setFailed([]);
        }}
        title="Не все задачи обновлены"
        description="Действие не применено к задачам, на которые у вас нет прав или где оно недопустимо."
        footer={<Button onClick={() => setFailed([])}>Понятно</Button>}
      >
        <ul className="space-y-2">
          {failed.map((item) => (
            <li key={item.id} className="rounded-lg bg-fill/10 px-3 py-2 text-sm">
              <p className="truncate font-medium">{selected.get(item.id) ?? 'Задача'}</p>
              <p className="text-[13px] text-danger-text">{item.reason}</p>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}

/** Вид «Список»: таблица с сортировкой, подзадачами под родителем и групповыми действиями. */
export function ListView({ params, onOrder, sorting, setSorting }: ListViewProps) {
  const openTask = useOpenTask();
  // id → название: названия нужны в сводке групповых действий.
  const [selected, setSelected] = useState<Map<string, string>>(new Map());

  const listParams: TaskListParams = {
    ...params,
    parentId: 'root',
    sort: sorting.sort ?? undefined,
    order: sorting.sort ? sorting.order : undefined,
    page: sorting.page,
    limit: PAGE_SIZE,
  };
  const tasks = useQuery({
    queryKey: taskKeys.list(listParams),
    queryFn: () => tasksApi.list(listParams),
    placeholderData: keepPreviousData,
  });

  const items = useMemo(() => tasks.data?.items ?? [], [tasks.data]);
  useEffect(() => onOrder(items.map((item) => item.id)), [items, onOrder]);

  const toggle = (task: TaskListItem, checked: boolean) =>
    setSelected((current) => {
      const next = new Map(current);
      if (checked) next.set(task.id, task.title);
      else next.delete(task.id);
      return next;
    });

  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id));
  const someSelected = items.some((item) => selected.has(item.id));
  const toggleAll = (checked: boolean) =>
    setSelected((current) => {
      const next = new Map(current);
      for (const item of items) {
        if (checked) next.set(item.id, item.title);
        else next.delete(item.id);
      }
      return next;
    });

  if (tasks.isError) {
    return (
      <GlassPanel>
        <EmptyState
          icon={SearchX}
          title="Не удалось загрузить задачи"
          description={getErrorMessage(tasks.error)}
          action={<Button onClick={() => void tasks.refetch()}>Повторить</Button>}
        />
      </GlassPanel>
    );
  }

  if (tasks.isSuccess && items.length === 0) {
    return (
      <GlassPanel>
        <EmptyState
          icon={ListTodo}
          title="Задач не найдено"
          description="Измените фильтры или создайте новую задачу."
          className="py-16"
        />
      </GlassPanel>
    );
  }

  const sortProps = { sorting, setSorting };

  return (
    <>
      {/* Десктоп и планшет — таблица */}
      <GlassPanel className="hidden overflow-hidden md:block">
        <TableContainer>
          <Table className={cn(tasks.isPlaceholderData && 'opacity-60 transition-opacity')}>
            <thead>
              <tr>
                <Th className="w-10 pr-0">
                  <Checkbox
                    checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                    onCheckedChange={(checked) => toggleAll(checked === true)}
                    aria-label="Выбрать все задачи на странице"
                  />
                </Th>
                <SortableTh field="title" {...sortProps}>
                  Название
                </SortableTh>
                <SortableTh field="priority" {...sortProps}>
                  Важность
                </SortableTh>
                <SortableTh field="status" {...sortProps}>
                  Статус
                </SortableTh>
                <SortableTh field="deadline" {...sortProps}>
                  Срок
                </SortableTh>
                <SortableTh field="creator" {...sortProps}>
                  Постановщик
                </SortableTh>
                <Th>Исполнители</Th>
                <SortableTh field="createdAt" {...sortProps}>
                  Создана
                </SortableTh>
                <SortableTh field="spent" {...sortProps}>
                  Время (факт / план)
                </SortableTh>
                <Th className="w-10 pl-0">
                  <span className="sr-only">Действия</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {tasks.isPending ? (
                <TableSkeleton columns={COLUMNS} />
              ) : (
                items.map((task) => (
                  <Fragment key={task.id}>
                    <TaskRow
                      task={task}
                      depth={0}
                      selected={selected}
                      onToggle={toggle}
                      onOpen={openTask}
                    />
                  </Fragment>
                ))
              )}
            </tbody>
          </Table>
        </TableContainer>
      </GlassPanel>

      {/* Телефон — карточки */}
      <div className="space-y-2 md:hidden">
        {tasks.isPending ? (
          <>
            <TaskTileSkeleton />
            <TaskTileSkeleton />
            <TaskTileSkeleton />
          </>
        ) : (
          items.map((task) => <TaskTile key={task.id} task={task} onOpen={openTask} />)
        )}
      </div>

      {tasks.data && (
        <div className="mt-3">
          <Pagination
            page={tasks.data.page}
            limit={tasks.data.limit}
            total={tasks.data.total}
            onPageChange={(page) => setSorting({ page })}
          />
        </div>
      )}

      {selected.size > 0 && <BulkBar selected={selected} onClear={() => setSelected(new Map())} />}
    </>
  );
}
