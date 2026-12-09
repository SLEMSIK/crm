import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  TASK_PRIORITIES,
  TASK_ROLE_FILTERS,
  TASK_SORT_FIELDS,
  TASK_STATUS_GROUPS,
  type TaskListParams,
  type TaskPriority,
  type TaskRoleFilter,
  type TaskSortField,
  type TaskStatusGroup,
} from '@crm/shared';

/**
 * Фильтры страницы «Задачи». Хранятся в адресной строке под теми же именами,
 * что и параметры API, — ссылкой можно поделиться, а другие разделы (аналитика)
 * могут вести сюда с готовым набором фильтров.
 */
export interface TaskFilters {
  role: TaskRoleFilter;
  statusGroup: TaskStatusGroup;
  search: string;
  assigneeId: string | null;
  creatorId: string | null;
  priority: TaskPriority[];
  departmentId: string | null;
  projectId: string | null;
  deadlineFrom: string | null;
  deadlineTo: string | null;
  createdFrom: string | null;
  createdTo: string | null;
  completedFrom: string | null;
  completedTo: string | null;
  hasSubtasks: boolean;
  overdue: boolean;
  unread: boolean;
}

export interface TaskSorting {
  sort: TaskSortField | null;
  order: 'asc' | 'desc';
  page: number;
}

export const DEFAULT_FILTERS: TaskFilters = {
  role: 'all',
  statusGroup: 'active',
  search: '',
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
  overdue: false,
  unread: false,
};

/** Ключи адресной строки, которыми управляет страница задач. */
const FILTER_KEYS = [
  'role',
  'statusGroup',
  'search',
  'assigneeId',
  'creatorId',
  'priority',
  'departmentId',
  'projectId',
  'deadlineFrom',
  'deadlineTo',
  'createdFrom',
  'createdTo',
  'completedFrom',
  'completedTo',
  'hasSubtasks',
  'overdue',
  'unread',
] as const;
const SORT_KEYS = ['sort', 'order', 'page'] as const;

const oneOf = <T extends string>(values: readonly T[], value: string | null, fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback;

export function parseFilters(params: URLSearchParams): TaskFilters {
  const priority = (params.get('priority') ?? '')
    .split(',')
    .filter((item): item is TaskPriority => TASK_PRIORITIES.includes(item as TaskPriority));
  return {
    role: oneOf(TASK_ROLE_FILTERS, params.get('role'), 'all'),
    statusGroup: oneOf(TASK_STATUS_GROUPS, params.get('statusGroup'), 'active'),
    search: params.get('search') ?? '',
    assigneeId: params.get('assigneeId'),
    creatorId: params.get('creatorId'),
    priority,
    departmentId: params.get('departmentId'),
    projectId: params.get('projectId'),
    deadlineFrom: params.get('deadlineFrom'),
    deadlineTo: params.get('deadlineTo'),
    createdFrom: params.get('createdFrom'),
    createdTo: params.get('createdTo'),
    completedFrom: params.get('completedFrom'),
    completedTo: params.get('completedTo'),
    hasSubtasks: params.get('hasSubtasks') === 'true',
    overdue: params.get('overdue') === 'true',
    unread: params.get('unread') === 'true',
  };
}

/** Только отличающиеся от умолчаний значения — в виде строк для URL и пресетов. */
export function serializeFilters(filters: TaskFilters): Record<string, string> {
  const result: Record<string, string> = {};
  if (filters.role !== 'all') result.role = filters.role;
  if (filters.statusGroup !== 'active') result.statusGroup = filters.statusGroup;
  if (filters.search) result.search = filters.search;
  if (filters.assigneeId) result.assigneeId = filters.assigneeId;
  if (filters.creatorId) result.creatorId = filters.creatorId;
  if (filters.priority.length > 0) result.priority = filters.priority.join(',');
  if (filters.departmentId) result.departmentId = filters.departmentId;
  if (filters.projectId) result.projectId = filters.projectId;
  if (filters.deadlineFrom) result.deadlineFrom = filters.deadlineFrom;
  if (filters.deadlineTo) result.deadlineTo = filters.deadlineTo;
  if (filters.createdFrom) result.createdFrom = filters.createdFrom;
  if (filters.createdTo) result.createdTo = filters.createdTo;
  if (filters.completedFrom) result.completedFrom = filters.completedFrom;
  if (filters.completedTo) result.completedTo = filters.completedTo;
  if (filters.hasSubtasks) result.hasSubtasks = 'true';
  if (filters.overdue) result.overdue = 'true';
  if (filters.unread) result.unread = 'true';
  return result;
}

/** Фильтры → параметры запроса списка. */
export function toListParams(filters: TaskFilters): TaskListParams {
  return {
    role: filters.role,
    statusGroup: filters.statusGroup,
    search: filters.search.trim() || undefined,
    assigneeId: filters.assigneeId ?? undefined,
    creatorId: filters.creatorId ?? undefined,
    priority: filters.priority.length > 0 ? filters.priority.join(',') : undefined,
    departmentId: filters.departmentId ?? undefined,
    projectId: filters.projectId ?? undefined,
    deadlineFrom: filters.deadlineFrom ?? undefined,
    deadlineTo: filters.deadlineTo ?? undefined,
    createdFrom: filters.createdFrom ?? undefined,
    createdTo: filters.createdTo ?? undefined,
    completedFrom: filters.completedFrom ?? undefined,
    completedTo: filters.completedTo ?? undefined,
    hasSubtasks: filters.hasSubtasks ? 'true' : undefined,
    overdue: filters.overdue ? 'true' : undefined,
    unread: filters.unread ? 'true' : undefined,
  };
}

/** Сколько фильтров из выпадающей панели сейчас активно (для бейджа на кнопке). */
export function countPanelFilters(filters: TaskFilters): number {
  return [
    filters.assigneeId,
    filters.creatorId,
    filters.priority.length > 0,
    filters.departmentId,
    filters.projectId,
    filters.deadlineFrom,
    filters.deadlineTo,
    filters.createdFrom,
    filters.createdTo,
    filters.completedFrom,
    filters.completedTo,
    filters.hasSubtasks,
  ].filter(Boolean).length;
}

export function useTaskFilters() {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => parseFilters(searchParams), [searchParams]);

  const sorting = useMemo<TaskSorting>(() => {
    const sort = searchParams.get('sort');
    const page = Number(searchParams.get('page'));
    return {
      sort: TASK_SORT_FIELDS.includes(sort as TaskSortField) ? (sort as TaskSortField) : null,
      order: searchParams.get('order') === 'desc' ? 'desc' : 'asc',
      page: Number.isInteger(page) && page > 0 ? page : 1,
    };
  }, [searchParams]);

  /** Меняет часть фильтров; страница списка сбрасывается на первую. */
  const setFilters = useCallback(
    (patch: Partial<TaskFilters>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          const merged = serializeFilters({ ...parseFilters(current), ...patch });
          for (const key of FILTER_KEYS) next.delete(key);
          for (const [key, value] of Object.entries(merged)) next.set(key, value);
          next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  /** Заменяет все фильтры разом (пресет или сброс). */
  const replaceFilters = useCallback(
    (values: Record<string, string>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const key of FILTER_KEYS) next.delete(key);
          const normalized = serializeFilters(parseFilters(new URLSearchParams(values)));
          for (const [key, value] of Object.entries(normalized)) next.set(key, value);
          next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const setSorting = useCallback(
    (patch: Partial<TaskSorting>) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          const merged = {
            sort: patch.sort === undefined ? current.get('sort') : patch.sort,
            order: patch.order ?? current.get('order') ?? 'asc',
            page:
              patch.page ??
              (patch.sort !== undefined || patch.order ? 1 : Number(current.get('page')) || 1),
          };
          for (const key of SORT_KEYS) next.delete(key);
          if (merged.sort) {
            next.set('sort', merged.sort);
            if (merged.order === 'desc') next.set('order', 'desc');
          }
          if (merged.page > 1) next.set('page', String(merged.page));
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  return { filters, sorting, setFilters, replaceFilters, setSorting };
}
