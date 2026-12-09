import type {
  ActiveTimerDto,
  ChecklistItemDto,
  CommentCreateInput,
  CommentDto,
  CreateTaskInput,
  DeadlineBoardCounts,
  FileDto,
  HistoryEntryDto,
  Paginated,
  RecurringRuleDto,
  RecurringRuleUpdateInput,
  RichTextInput,
  TaskBulkInput,
  TaskBulkResult,
  TaskCounters,
  TaskDetail,
  TaskListItem,
  TaskListParams,
  TaskPresetDto,
  TaskPresetInput,
  TaskStatusChangeInput,
  TimeEntryCreateInput,
  TimeEntryDto,
  TimeEntryUpdateInput,
  UpdateTaskInput,
} from '@crm/shared';
import { del, get, patch, post, put } from '@/lib/http';

/** Убирает пустые значения из параметров запроса. */
function clean(params: object): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number') result[key] = value;
    else if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const tasksApi = {
  list: (params: TaskListParams) =>
    get<Paginated<TaskListItem>>('/tasks', { params: clean(params) }),
  /** Счётчики фильтра по ролям, «Просрочены» и «Комментарии». Роль и колонка в params игнорируются. */
  counters: (params: TaskListParams) =>
    get<TaskCounters>('/tasks/counters', { params: clean(params) }),
  /** Число задач в каждой колонке вида «Сроки» с учётом фильтров. */
  boardCounts: (params: TaskListParams) =>
    get<DeadlineBoardCounts>('/tasks/board-counts', { params: clean(params) }),
  get: (id: string) => get<TaskDetail>(`/tasks/${id}`),
  create: (input: CreateTaskInput) => post<TaskDetail>('/tasks', input),
  update: (id: string, input: UpdateTaskInput) => patch<TaskDetail>(`/tasks/${id}`, input),
  remove: (id: string) => del(`/tasks/${id}`),
  /** Смена статуса по правилам жизненного цикла. */
  setStatus: (id: string, input: TaskStatusChangeInput) =>
    post<TaskDetail>(`/tasks/${id}/status`, input),
  /** Помечает комментарии задачи прочитанными. */
  markRead: (id: string) => post<void>(`/tasks/${id}/read`),
  markAllRead: () => post<void>('/tasks/read-all'),
  bulk: (input: TaskBulkInput) => post<TaskBulkResult>('/tasks/bulk', input),

  // Чек-лист: каждый вызов возвращает актуальный список целиком.
  addChecklistItem: (taskId: string, text: string) =>
    post<ChecklistItemDto[]>(`/tasks/${taskId}/checklist`, { text }),
  updateChecklistItem: (taskId: string, itemId: string, input: { text?: string; done?: boolean }) =>
    patch<ChecklistItemDto[]>(`/tasks/${taskId}/checklist/${itemId}`, input),
  removeChecklistItem: (taskId: string, itemId: string) =>
    post<ChecklistItemDto[]>(`/tasks/${taskId}/checklist/${itemId}/delete`),
  reorderChecklist: (taskId: string, ids: string[]) =>
    put<ChecklistItemDto[]>(`/tasks/${taskId}/checklist/order`, { ids }),

  // Вложения: файл сначала загружается через POST /files, затем прикрепляется.
  attachFile: (taskId: string, fileId: string) =>
    post<FileDto[]>(`/tasks/${taskId}/attachments`, { fileId }),
  detachFile: (taskId: string, fileId: string) =>
    post<FileDto[]>(`/tasks/${taskId}/attachments/${fileId}/delete`),

  history: (taskId: string) => get<HistoryEntryDto[]>(`/tasks/${taskId}/history`),
};

export const commentsApi = {
  /** Все комментарии задачи в хронологическом порядке (ответы — по parentId). */
  list: (taskId: string) => get<CommentDto[]>(`/tasks/${taskId}/comments`),
  create: (taskId: string, input: CommentCreateInput) =>
    post<CommentDto>(`/tasks/${taskId}/comments`, input),
  update: (commentId: string, body: RichTextInput) =>
    patch<CommentDto>(`/comments/${commentId}`, { body }),
  remove: (commentId: string) => del(`/comments/${commentId}`),
  /** Ставит реакцию или снимает свою такую же. */
  react: (commentId: string, emoji: string) =>
    post<CommentDto>(`/comments/${commentId}/reactions`, { emoji }),
};

export const timeApi = {
  list: (taskId: string) => get<TimeEntryDto[]>(`/tasks/${taskId}/time`),
  addManual: (taskId: string, input: TimeEntryCreateInput) =>
    post<TimeEntryDto>(`/tasks/${taskId}/time`, input),
  update: (entryId: string, input: TimeEntryUpdateInput) =>
    patch<TimeEntryDto>(`/time-entries/${entryId}`, input),
  remove: (entryId: string) => del(`/time-entries/${entryId}`),
  /** Идущий таймер текущего пользователя или null. */
  active: () => get<ActiveTimerDto | null>('/timer'),
  /** Запускает таймер по задаче; уже идущий таймер по другой задаче останавливается. */
  start: (taskId: string) => post<ActiveTimerDto>(`/tasks/${taskId}/timer/start`),
  stop: () => post<void>('/timer/stop'),
};

export const recurringApi = {
  get: (id: string) => get<RecurringRuleDto>(`/recurring-rules/${id}`),
  update: (id: string, input: RecurringRuleUpdateInput) =>
    patch<RecurringRuleDto>(`/recurring-rules/${id}`, input),
  remove: (id: string) => del(`/recurring-rules/${id}`),
};

export const presetsApi = {
  list: () => get<TaskPresetDto[]>('/task-presets'),
  create: (input: TaskPresetInput) => post<TaskPresetDto>('/task-presets', input),
  remove: (id: string) => del(`/task-presets/${id}`),
};

/**
 * Ключи запросов задач. Всё, что зависит от задач, начинается с 'tasks' —
 * событие task:changed инвалидирует префикс целиком.
 */
export const taskKeys = {
  all: ['tasks'] as const,
  list: (params: unknown) => ['tasks', 'list', params] as const,
  counters: (params: unknown) => ['tasks', 'counters', params] as const,
  boardCounts: (params: unknown) => ['tasks', 'board-counts', params] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  comments: (id: string) => ['tasks', 'detail', id, 'comments'] as const,
  history: (id: string) => ['tasks', 'detail', id, 'history'] as const,
  time: (id: string) => ['tasks', 'detail', id, 'time'] as const,
  timer: ['timer'] as const,
  recurringRule: (id: string) => ['recurring-rule', id] as const,
  presets: ['task-presets'] as const,
};
