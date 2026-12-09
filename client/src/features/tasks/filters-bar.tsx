import { usePriorityLabels } from '@/hooks/useSettings';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClockOff,
  Bookmark,
  CheckCheck,
  ChartGantt,
  Columns3,
  KanbanSquare,
  List,
  MessageSquare,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  TASK_PRIORITIES,
  TASK_ROLE_FILTERS,
  TASK_ROLE_FILTER_LABELS,
  TASK_STATUS_GROUPS,
  TASK_STATUS_GROUP_LABELS,
  TASK_VIEWS,
  TASK_VIEW_LABELS,
  type TaskView,
} from '@crm/shared';
import { departmentsApi } from '@/api';
import { presetsApi, taskKeys, tasksApi } from '@/api/tasks';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SimpleSelect } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';
import { useProjects } from '@/features/projects/api';
import { PRIORITY_BAR_CLASS } from './task-meta';
import { countPanelFilters, serializeFilters, toListParams, type TaskFilters } from './filters';
import { useTaskUi } from './task-ui-store';

const VIEW_ICONS: Record<TaskView, LucideIcon> = {
  list: List,
  deadlines: Columns3,
  kanban: KanbanSquare,
  gantt: ChartGantt,
};

const ALL = 'all';

interface SegmentOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: LucideIcon;
}

/** Сегментированный переключатель в духе macOS. */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  iconOnlyOnMobile,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  iconOnlyOnMobile?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex max-w-full [scrollbar-width:none] gap-0.5 overflow-x-auto rounded-lg bg-fill/15 p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition',
              active
                ? 'bg-surface text-foreground shadow-glass-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="size-4" aria-hidden />}
            <span className={cn(iconOnlyOnMobile && 'hidden sm:inline')}>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-[11px] tabular-nums',
                  active ? 'bg-accent/15 text-accent-text' : 'bg-fill/20',
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function CounterChip({
  icon: Icon,
  label,
  count,
  active,
  tone,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  count: number;
  active: boolean;
  tone: 'danger' | 'success';
  onClick: () => void;
}) {
  const toneClasses =
    tone === 'danger'
      ? 'text-danger-text data-[active=true]:bg-danger/20 hover:bg-danger/15'
      : 'text-success-text data-[active=true]:bg-success/20 hover:bg-success/15';
  return (
    <button
      type="button"
      aria-pressed={active}
      data-active={active}
      onClick={onClick}
      className={cn(
        'flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition',
        count === 0 && !active ? 'text-subtle-foreground hover:bg-fill/15' : toneClasses,
      )}
    >
      <Icon className="size-4" aria-hidden />
      {label}
      <span className="tabular-nums">{count}</span>
    </button>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function FiltersPanel({
  filters,
  setFilters,
}: {
  filters: TaskFilters;
  setFilters: (patch: Partial<TaskFilters>) => void;
}) {
  const priorityLabels = usePriorityLabels();
  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });
  const departmentOptions = [
    { value: ALL, label: 'Все отделы' },
    ...(departments.data ?? []).map((item) => ({ value: item.id, label: item.name })),
  ];

  const projects = useProjects();
  const projectOptions = [
    { value: ALL, label: 'Все проекты' },
    ...(projects.data ?? []).map((item) => ({ value: item.id, label: item.name })),
  ];

  const togglePriority = (priority: (typeof TASK_PRIORITIES)[number]) => {
    const next = filters.priority.includes(priority)
      ? filters.priority.filter((item) => item !== priority)
      : [...filters.priority, priority];
    setFilters({ priority: next });
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Исполнитель" htmlFor="filter-assignee">
        <UserSelect
          id="filter-assignee"
          value={filters.assigneeId}
          onChange={(assigneeId) => setFilters({ assigneeId })}
          placeholder="Любой"
          clearable
        />
      </Field>
      <Field label="Постановщик" htmlFor="filter-creator">
        <UserSelect
          id="filter-creator"
          value={filters.creatorId}
          onChange={(creatorId) => setFilters({ creatorId })}
          placeholder="Любой"
          clearable
        />
      </Field>
      <Field label="Срок от" htmlFor="filter-from">
        <DateTimePicker
          id="filter-from"
          value={filters.deadlineFrom ? new Date(filters.deadlineFrom) : null}
          onChange={(date) => setFilters({ deadlineFrom: date?.toISOString() ?? null })}
          defaultTime="00:00"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Срок до" htmlFor="filter-to">
        <DateTimePicker
          id="filter-to"
          value={filters.deadlineTo ? new Date(filters.deadlineTo) : null}
          onChange={(date) => setFilters({ deadlineTo: date?.toISOString() ?? null })}
          defaultTime="23:59"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Создана от" htmlFor="filter-created-from">
        <DateTimePicker
          id="filter-created-from"
          value={filters.createdFrom ? new Date(filters.createdFrom) : null}
          onChange={(date) => setFilters({ createdFrom: date?.toISOString() ?? null })}
          defaultTime="00:00"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Создана до" htmlFor="filter-created-to">
        <DateTimePicker
          id="filter-created-to"
          value={filters.createdTo ? new Date(filters.createdTo) : null}
          onChange={(date) => setFilters({ createdTo: date?.toISOString() ?? null })}
          defaultTime="23:59"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Завершена от" htmlFor="filter-completed-from">
        <DateTimePicker
          id="filter-completed-from"
          value={filters.completedFrom ? new Date(filters.completedFrom) : null}
          onChange={(date) => setFilters({ completedFrom: date?.toISOString() ?? null })}
          defaultTime="00:00"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Завершена до" htmlFor="filter-completed-to">
        <DateTimePicker
          id="filter-completed-to"
          value={filters.completedTo ? new Date(filters.completedTo) : null}
          onChange={(date) => setFilters({ completedTo: date?.toISOString() ?? null })}
          defaultTime="23:59"
          placeholder="Не важно"
        />
      </Field>
      <Field label="Отдел">
        <SimpleSelect
          aria-label="Отдел"
          value={filters.departmentId ?? ALL}
          onValueChange={(value) => setFilters({ departmentId: value === ALL ? null : value })}
          options={departmentOptions}
        />
      </Field>
      {(projectOptions.length > 1 || filters.projectId) && (
        <Field label="Проект">
          <SimpleSelect
            aria-label="Проект"
            value={filters.projectId ?? ALL}
            onValueChange={(value) => setFilters({ projectId: value === ALL ? null : value })}
            options={projectOptions}
          />
        </Field>
      )}
      <Field label="Важность">
        <div className="flex flex-wrap gap-1.5">
          {TASK_PRIORITIES.map((priority) => {
            const active = filters.priority.includes(priority);
            return (
              <button
                key={priority}
                type="button"
                aria-pressed={active}
                onClick={() => togglePriority(priority)}
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[13px] transition',
                  active
                    ? 'border-accent/50 bg-accent/15 text-foreground'
                    : 'text-muted-foreground hover:bg-fill/15',
                )}
              >
                <span
                  className={cn('size-2 rounded-full', PRIORITY_BAR_CLASS[priority])}
                  aria-hidden
                />
                {priorityLabels[priority]}
              </button>
            );
          })}
        </div>
      </Field>
      <label className="flex items-center gap-2.5 text-sm sm:col-span-2">
        <Checkbox
          checked={filters.hasSubtasks}
          onCheckedChange={(checked) => setFilters({ hasSubtasks: checked === true })}
        />
        Только задачи с подзадачами
      </label>
    </div>
  );
}

function PresetsMenu({
  filters,
  replaceFilters,
}: {
  filters: TaskFilters;
  replaceFilters: (values: Record<string, string>) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const presets = useQuery({ queryKey: taskKeys.presets, queryFn: presetsApi.list });
  const current = serializeFilters(filters);
  const canSave = Object.keys(current).length > 0;

  const create = useMutation({
    mutationFn: () => presetsApi.create({ name: name.trim(), filters: current }),
    onSuccess: () => {
      setName('');
      void queryClient.invalidateQueries({ queryKey: taskKeys.presets });
      toast.success('Пресет сохранён');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить пресет')),
  });
  const remove = useMutation({
    mutationFn: presetsApi.remove,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: taskKeys.presets }),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить пресет')),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && canSave) create.mutate();
  };

  const apply = (stored: Record<string, unknown>) => {
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(stored)) {
      if (typeof value === 'string') values[key] = value;
    }
    replaceFilters(values);
  };

  return (
    <DropdownMenu>
      <Tooltip label="Сохранённые фильтры">
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="icon" aria-label="Сохранённые фильтры">
            <Bookmark />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Сохранённые фильтры</DropdownMenuLabel>
        {presets.data?.length === 0 && (
          <p className="px-2.5 py-2 text-[13px] text-muted-foreground">
            Пока нет пресетов. Настройте фильтры и сохраните их под именем.
          </p>
        )}
        {presets.data?.map((preset) => (
          <div key={preset.id} className="flex items-center gap-1">
            <DropdownMenuItem className="min-w-0 flex-1" onSelect={() => apply(preset.filters)}>
              <span className="truncate">{preset.name}</span>
            </DropdownMenuItem>
            <button
              type="button"
              aria-label={`Удалить пресет «${preset.name}»`}
              className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-danger/15 hover:text-danger-text"
              onClick={() => remove.mutate(preset.id)}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        ))}
        <DropdownMenuItem onSelect={() => replaceFilters({})}>
          <X aria-hidden />
          Сбросить фильтры
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <form
          onSubmit={submit}
          className="flex gap-2 p-1.5"
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={canSave ? 'Название пресета' : 'Сначала задайте фильтры'}
            aria-label="Название пресета"
            maxLength={60}
            disabled={!canSave}
            className="h-9"
          />
          <Button
            type="submit"
            size="sm"
            className="h-9"
            disabled={!canSave || !name.trim()}
            loading={create.isPending}
          >
            Сохранить
          </Button>
        </form>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface TaskFiltersBarProps {
  filters: TaskFilters;
  setFilters: (patch: Partial<TaskFilters>) => void;
  replaceFilters: (values: Record<string, string>) => void;
  view: TaskView;
  onViewChange: (view: TaskView) => void;
}

/** Верхняя панель страницы «Задачи». */
export function TaskFiltersBar({
  filters,
  setFilters,
  replaceFilters,
  view,
  onViewChange,
}: TaskFiltersBarProps) {
  const queryClient = useQueryClient();
  const openCreate = useTaskUi((state) => state.openCreate);

  // Поиск: поле отвечает мгновенно, в адресную строку значение уходит с задержкой.
  const [search, setSearch] = useState(filters.search);
  const debouncedSearch = useDebounce(search.trim(), 300);
  useEffect(() => {
    if (debouncedSearch !== filters.search) setFilters({ search: debouncedSearch });
    // Реагируем только на ввод: внешняя смена фильтров обрабатывается ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);
  useEffect(() => {
    setSearch((current) => (current.trim() === filters.search ? current : filters.search));
  }, [filters.search]);

  const counterParams = toListParams(filters);
  const counters = useQuery({
    queryKey: taskKeys.counters(counterParams),
    queryFn: () => tasksApi.counters(counterParams),
    placeholderData: (previous) => previous,
  });

  const markAllRead = useMutation({
    mutationFn: tasksApi.markAllRead,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      toast.success('Все комментарии отмечены прочитанными');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось отметить прочитанным')),
  });

  const panelCount = countPanelFilters(filters);
  const roleOptions = TASK_ROLE_FILTERS.map((value) => ({
    value,
    label: TASK_ROLE_FILTER_LABELS[value],
    count: counters.data?.roles[value],
  }));
  const statusOptions = TASK_STATUS_GROUPS.map((value) => ({
    value,
    label: TASK_STATUS_GROUP_LABELS[value],
  }));
  const viewOptions = TASK_VIEWS.map((value) => ({
    value,
    label: TASK_VIEW_LABELS[value],
    icon: VIEW_ICONS[value],
  }));
  const hasAnyFilter = Object.keys(serializeFilters(filters)).length > 0;

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold sm:text-[28px]">Задачи</h1>
          <Button
            size="sm"
            className="border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25"
            onClick={() => openCreate()}
          >
            <Plus aria-hidden />
            Создать
          </Button>
        </div>
        <Segmented
          label="Вид отображения"
          options={viewOptions}
          value={view}
          onChange={onViewChange}
          iconOnlyOnMobile
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Моя роль в задаче"
          options={roleOptions}
          value={filters.role}
          onChange={(role) => setFilters({ role })}
        />
        <Segmented
          label="Статус"
          options={statusOptions}
          value={filters.statusGroup}
          onChange={(statusGroup) => setFilters({ statusGroup })}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Поиск по названию и описанию"
            aria-label="Поиск задач"
            leftIcon={<Search aria-hidden />}
            className="min-w-0 flex-1"
          />
          <Popover>
            <Tooltip label="Фильтры">
              <PopoverTrigger asChild>
                <Button variant="secondary" size="icon" aria-label="Фильтры" className="relative">
                  <SlidersHorizontal />
                  {panelCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {panelCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent align="end" className="w-[min(92vw,560px)] p-4">
              <FiltersPanel filters={filters} setFilters={setFilters} />
              <div className="mt-4 flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={panelCount === 0}
                  onClick={() =>
                    setFilters({
                      assigneeId: null,
                      creatorId: null,
                      priority: [],
                      departmentId: null,
                      projectId: null,
                      deadlineFrom: null,
                      deadlineTo: null,
                      createdFrom: null,
                      createdTo: null,
                      completedFrom: null,
                      completedTo: null,
                      hasSubtasks: false,
                    })
                  }
                >
                  Очистить
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <PresetsMenu filters={filters} replaceFilters={replaceFilters} />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <CounterChip
            icon={AlarmClockOff}
            label="Просрочены"
            tone="danger"
            count={counters.data?.overdue ?? 0}
            active={filters.overdue}
            onClick={() => setFilters({ overdue: !filters.overdue })}
          />
          <CounterChip
            icon={MessageSquare}
            label="Комментарии"
            tone="success"
            count={counters.data?.unreadComments ?? 0}
            active={filters.unread}
            onClick={() => setFilters({ unread: !filters.unread })}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={!counters.data?.unreadComments}
            loading={markAllRead.isPending}
            onClick={() => markAllRead.mutate()}
          >
            <CheckCheck aria-hidden />
            Прочитать всё
          </Button>
          {hasAnyFilter && (
            <Button variant="ghost" size="sm" onClick={() => replaceFilters({})}>
              <X aria-hidden />
              Сбросить
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
