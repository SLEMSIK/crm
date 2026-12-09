import { z } from 'zod';
import { TASK_VIEW_VALUES, type Role } from './constants';
import { idSchema, paginationSchema } from './schemas';
import {
  addDays,
  atMoscowTime,
  daysInMonth,
  moscowDate,
  moscowParts,
  parseTime,
  startOfMoscowDay,
  startOfMoscowWeek,
} from './time';
import type { MessageReaction } from './messenger';
import type { FileDto, IsoDate, UserBrief } from './types';

// ───── Справочники ─────

export const TASK_PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Низкая',
  normal: 'Обычная',
  high: 'Высокая',
  critical: 'Критическая',
};
/** Вес для сортировки по важности. */
export const TASK_PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  low: 0,
  normal: 1,
  high: 2,
  critical: 3,
};

export const TASK_STATUSES = ['new', 'in_progress', 'review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  new: 'Новая',
  in_progress: 'В работе',
  review: 'На проверке',
  done: 'Завершена',
};

export const TASK_VIEWS = TASK_VIEW_VALUES;
export type TaskView = (typeof TASK_VIEWS)[number];
export const TASK_VIEW_LABELS: Record<TaskView, string> = {
  list: 'Список',
  deadlines: 'Сроки',
  kanban: 'Канбан',
  gantt: 'Гант',
};

/** Фильтр «по роли» на странице задач. */
export const TASK_ROLE_FILTERS = ['all', 'doing', 'assigned', 'observing'] as const;
export type TaskRoleFilter = (typeof TASK_ROLE_FILTERS)[number];
export const TASK_ROLE_FILTER_LABELS: Record<TaskRoleFilter, string> = {
  all: 'Все роли',
  doing: 'Делаю',
  assigned: 'Поручил',
  observing: 'Наблюдаю',
};

export const TASK_STATUS_GROUPS = ['active', 'done', 'all'] as const;
export type TaskStatusGroup = (typeof TASK_STATUS_GROUPS)[number];
export const TASK_STATUS_GROUP_LABELS: Record<TaskStatusGroup, string> = {
  active: 'В работе',
  done: 'Завершённые',
  all: 'Все',
};

// ───── Колонки вида «Сроки» ─────

export const DEADLINE_BUCKETS = [
  'overdue',
  'today',
  'week',
  'next_week',
  'none',
  'later',
  'done',
] as const;
export type DeadlineBucket = (typeof DEADLINE_BUCKETS)[number];
export const DEADLINE_BUCKET_LABELS: Record<DeadlineBucket, string> = {
  overdue: 'Просрочены',
  today: 'На сегодня',
  week: 'На этой неделе',
  next_week: 'На следующей неделе',
  none: 'Без срока',
  later: 'Больше двух недель',
  done: 'Завершены',
};

export interface DeadlineBoundaries {
  now: Date;
  /** Конец сегодняшнего дня (00:00 завтра) по Москве. */
  todayEnd: Date;
  /** Конец текущей недели (00:00 следующего понедельника). */
  weekEnd: Date;
  /** Конец следующей недели. */
  nextWeekEnd: Date;
}

export function deadlineBoundaries(now: Date): DeadlineBoundaries {
  const weekStart = startOfMoscowWeek(now);
  return {
    now,
    todayEnd: addDays(startOfMoscowDay(now), 1),
    weekEnd: addDays(weekStart, 7),
    nextWeekEnd: addDays(weekStart, 14),
  };
}

/**
 * Колонка вида «Сроки». Границы — полуинтервалы [от, до):
 * просрочено — срок раньше текущего момента; сегодня — до конца суток;
 * эта неделя — до конца воскресенья; следующая — до конца следующего воскресенья.
 */
export function getDeadlineBucket(
  task: { status: TaskStatus; deadline: IsoDate | Date | null },
  now: Date,
): DeadlineBucket {
  if (task.status === 'done') return 'done';
  if (!task.deadline) return 'none';
  const deadline = new Date(task.deadline).getTime();
  const bounds = deadlineBoundaries(now);
  if (deadline < bounds.now.getTime()) return 'overdue';
  if (deadline < bounds.todayEnd.getTime()) return 'today';
  if (deadline < bounds.weekEnd.getTime()) return 'week';
  if (deadline < bounds.nextWeekEnd.getTime()) return 'next_week';
  return 'later';
}

/** Срок по умолчанию для кнопки «+» в колонке. */
export function defaultDeadlineForBucket(
  bucket: DeadlineBucket,
  now: Date,
  time = '19:00',
): Date | null {
  const bounds = deadlineBoundaries(now);
  const today = atMoscowTime(now, time);
  switch (bucket) {
    case 'today':
      // Если 19:00 уже прошло — конец суток, чтобы задача не родилась просроченной.
      return today.getTime() > now.getTime() ? today : new Date(bounds.todayEnd.getTime() - 60_000);
    case 'week': {
      // Пятница этой недели, а если она уже позади — последний день недели.
      const friday = atMoscowTime(addDays(startOfMoscowWeek(now), 4), time);
      const sunday = atMoscowTime(addDays(startOfMoscowWeek(now), 6), time);
      const tomorrow = atMoscowTime(addDays(now, 1), time);
      if (tomorrow.getTime() >= bounds.weekEnd.getTime())
        return today.getTime() > now.getTime()
          ? today
          : new Date(bounds.todayEnd.getTime() - 60_000);
      return friday.getTime() >= tomorrow.getTime() ? friday : sunday;
    }
    case 'next_week':
      return atMoscowTime(addDays(startOfMoscowWeek(now), 11), time);
    case 'later':
      return atMoscowTime(addDays(startOfMoscowWeek(now), 14), time);
    default:
      return null;
  }
}

// ───── Жизненный цикл ─────

export type TaskAction = 'start' | 'complete' | 'accept' | 'return' | 'reopen' | 'move';

export interface TaskTransition {
  to: TaskStatus;
  action: TaskAction;
  label: string;
  commentRequired: boolean;
}

export interface TaskActorContext {
  role: Role;
  /** Постановщик, либо менеджер-участник (редактирует как постановщик). */
  isManagerOfTask: boolean;
  isAssignee: boolean;
  /** Постановщик — единственный исполнитель: «Завершить» сразу закрывает задачу. */
  creatorIsSoleAssignee: boolean;
}

const ACTION_LABELS: Record<TaskAction, string> = {
  start: 'Начать',
  complete: 'Завершить',
  accept: 'Принять',
  return: 'Вернуть в работу',
  reopen: 'Возобновить',
  move: 'Перевести',
};

/** Какие смены статуса доступны пользователю. Единственный источник правил — и для сервера, и для UI. */
export function getTaskTransitions(status: TaskStatus, actor: TaskActorContext): TaskTransition[] {
  const result = new Map<TaskStatus, TaskTransition>();
  const add = (to: TaskStatus, action: TaskAction, commentRequired = false) => {
    if (to === status || result.has(to)) return;
    result.set(to, {
      to,
      action,
      label:
        action === 'move'
          ? `${ACTION_LABELS.move}: ${TASK_STATUS_LABELS[to]}`
          : ACTION_LABELS[action],
      commentRequired,
    });
  };

  if (actor.isAssignee) {
    if (status === 'new') add('in_progress', 'start');
    if (status === 'in_progress') {
      add(actor.creatorIsSoleAssignee ? 'done' : 'review', 'complete');
    }
  }
  if (actor.isManagerOfTask) {
    if (status === 'review') {
      add('done', 'accept');
      add('in_progress', 'return', true);
    }
    if (status === 'done') add('in_progress', 'reopen');
  }
  if (actor.role === 'admin') {
    if (status === 'done') add('in_progress', 'reopen');
    if (status === 'review') add('in_progress', 'return', true);
    for (const to of TASK_STATUSES) add(to, 'move');
  }
  return [...result.values()];
}

// ───── Регулярные задачи ─────

export const RECURRENCE_FREQUENCIES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];
export const RECURRENCE_FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  daily: 'Ежедневно',
  weekdays: 'По будням',
  weekly: 'Еженедельно',
  monthly: 'Ежемесячно',
  yearly: 'Ежегодно',
};
export const WEEKDAY_SHORT_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

export const RECURRENCE_END_TYPES = ['never', 'date', 'count'] as const;
export type RecurrenceEndType = (typeof RECURRENCE_END_TYPES)[number];

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ');
const isoDateSchema = z.string().datetime({ offset: true, message: 'Некорректная дата' });

export const recurrenceSchema = z
  .object({
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    /** Дни недели 1–7 (пн–вс) — для еженедельного повтора. */
    weekDays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    /** Число месяца 1–31 или 'last' — для ежемесячного. */
    monthDay: z.union([z.number().int().min(1).max(31), z.literal('last')]).default(1),
    /** Месяц и день — для ежегодного. По умолчанию — день создания правила. */
    yearMonth: z.number().int().min(1).max(12).optional(),
    yearDay: z.number().int().min(1).max(31).optional(),
    /** Время создания экземпляра (Москва). */
    time: timeSchema.default('09:00'),
    /** Срок экземпляра: через сколько дней после создания и в какое время. null — без срока. */
    deadlineOffsetDays: z.number().int().min(0).max(365).nullable().default(1),
    deadlineTime: timeSchema.default('18:00'),
    endType: z.enum(RECURRENCE_END_TYPES).default('never'),
    endDate: isoDateSchema.nullable().default(null),
    endCount: z.number().int().min(1).max(1000).nullable().default(null),
  })
  .superRefine((value, ctx) => {
    if (value.frequency === 'weekly' && value.weekDays.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['weekDays'], message: 'Выберите дни недели' });
    }
    if (value.endType === 'date' && !value.endDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Укажите дату окончания' });
    }
    if (value.endType === 'count' && !value.endCount) {
      ctx.addIssue({ code: 'custom', path: ['endCount'], message: 'Укажите число повторов' });
    }
  });
export type RecurrenceInput = z.infer<typeof recurrenceSchema>;

export interface RecurrenceSchedule {
  frequency: RecurrenceFrequency;
  weekDays: number[];
  monthDay: number | 'last';
  yearMonth: number;
  yearDay: number;
  time: string;
  /** Рабочие дни для «по будням» (1–7); по умолчанию пн–пт. */
  workDays?: number[];
}

function matchesSchedule(schedule: RecurrenceSchedule, year: number, month: number, day: number) {
  const weekday = moscowParts(moscowDate(year, month, day, 12)).weekday;
  const lastDay = daysInMonth(year, month);
  switch (schedule.frequency) {
    case 'daily':
      return true;
    case 'weekdays':
      return schedule.workDays ? schedule.workDays.includes(weekday) : weekday <= 5;
    case 'weekly':
      return schedule.weekDays.includes(weekday);
    case 'monthly':
      return schedule.monthDay === 'last'
        ? day === lastDay
        : day === Math.min(schedule.monthDay, lastDay);
    case 'yearly':
      return month === schedule.yearMonth && day === Math.min(schedule.yearDay, lastDay);
  }
}

/** Ближайший момент создания экземпляра строго после `after`. */
export function nextOccurrence(schedule: RecurrenceSchedule, after: Date): Date | null {
  const { hours, minutes } = parseTime(schedule.time);
  let cursor = startOfMoscowDay(after);
  // 4 года + запас: ежегодное правило на 29 февраля.
  for (let i = 0; i < 1500; i += 1) {
    const { year, month, day } = moscowParts(cursor);
    if (matchesSchedule(schedule, year, month, day)) {
      const candidate = moscowDate(year, month, day, hours, minutes);
      if (candidate.getTime() > after.getTime()) return candidate;
    }
    cursor = addDays(cursor, 1);
  }
  return null;
}

/** Срок экземпляра, созданного в момент `createdAt`. */
export function recurrenceDeadline(
  rule: { deadlineOffsetDays: number | null; deadlineTime: string },
  createdAt: Date,
): Date | null {
  if (rule.deadlineOffsetDays === null) return null;
  return atMoscowTime(addDays(createdAt, rule.deadlineOffsetDays), rule.deadlineTime);
}

// ───── Схемы ввода ─────

/** Форматированный текст из редактора: документ Tiptap + его HTML (санитизируется на сервере). */
export const richTextSchema = z.object({
  json: z.unknown(),
  html: z.string().max(500_000, 'Слишком длинный текст'),
});
export type RichTextInput = z.infer<typeof richTextSchema>;

const idList = (max: number) => z.array(idSchema).max(max);

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, 'Укажите название').max(300, 'Не длиннее 300 символов'),
  description: richTextSchema.nullable().optional(),
  /** Постановщик. По умолчанию — текущий пользователь. */
  creatorId: idSchema.optional(),
  /** Исполнители. Пустой список — текущий пользователь. */
  assigneeIds: idList(50).default([]),
  observerIds: idList(50).default([]),
  startDate: isoDateSchema.nullable().optional(),
  deadline: isoDateSchema.nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).default('normal'),
  parentId: idSchema.nullable().optional(),
  checklist: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  estimateMinutes: z.number().int().min(1).max(100_000).nullable().optional(),
  /** Уже загруженные файлы (POST /files), которые нужно прикрепить. */
  attachmentIds: idList(50).default([]),
  recurrence: recurrenceSchema.nullable().optional(),
  /** Проект, к которому относится задача. */
  projectId: idSchema.nullable().optional(),
});
export type CreateTaskInput = z.input<typeof createTaskSchema>;

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1, 'Укажите название').max(300, 'Не длиннее 300 символов'),
    description: richTextSchema.nullable(),
    creatorId: idSchema,
    assigneeIds: idList(50).min(1, 'Нужен хотя бы один исполнитель'),
    observerIds: idList(50),
    startDate: isoDateSchema.nullable(),
    deadline: isoDateSchema.nullable(),
    priority: z.enum(TASK_PRIORITIES),
    parentId: idSchema.nullable(),
    estimateMinutes: z.number().int().min(1).max(100_000).nullable(),
    projectId: idSchema.nullable(),
  })
  .partial();
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const taskStatusChangeSchema = z.object({
  status: z.enum(TASK_STATUSES),
  comment: z.string().trim().max(2000).optional(),
});
export type TaskStatusChangeInput = z.infer<typeof taskStatusChangeSchema>;

const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

const csv = <T extends string>(values: readonly [T, ...T[]]) =>
  z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : []))
    .pipe(z.array(z.enum(values)));

export const TASK_SORT_FIELDS = [
  'title',
  'priority',
  'status',
  'deadline',
  'creator',
  'createdAt',
  'spent',
] as const;
export type TaskSortField = (typeof TASK_SORT_FIELDS)[number];

export const taskListQuerySchema = paginationSchema.extend({
  role: z.enum(TASK_ROLE_FILTERS).default('all'),
  statusGroup: z.enum(TASK_STATUS_GROUPS).default('active'),
  /** Конкретные статусы (канбан). Имеет приоритет над statusGroup. */
  status: csv(TASK_STATUSES),
  /** Колонка вида «Сроки». Имеет приоритет над statusGroup и status. */
  bucket: z.enum(DEADLINE_BUCKETS).optional(),
  assigneeId: idSchema.optional(),
  creatorId: idSchema.optional(),
  priority: csv(TASK_PRIORITIES),
  departmentId: idSchema.optional(),
  projectId: idSchema.optional(),
  deadlineFrom: isoDateSchema.optional(),
  deadlineTo: isoDateSchema.optional(),
  /** Дата создания и дата завершения — для переходов из аналитики. */
  createdFrom: isoDateSchema.optional(),
  createdTo: isoDateSchema.optional(),
  completedFrom: isoDateSchema.optional(),
  completedTo: isoDateSchema.optional(),
  hasSubtasks: flag,
  overdue: flag,
  unread: flag,
  /** uuid — подзадачи этой задачи; 'root' — только задачи верхнего уровня. */
  parentId: z.union([idSchema, z.literal('root')]).optional(),
  sort: z.enum(TASK_SORT_FIELDS).optional(),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

/** Параметры списка в том виде, как их шлёт клиент (всё строками/числами). */
export interface TaskListParams {
  page?: number;
  limit?: number;
  search?: string;
  role?: TaskRoleFilter;
  statusGroup?: TaskStatusGroup;
  status?: string;
  bucket?: DeadlineBucket;
  assigneeId?: string;
  creatorId?: string;
  priority?: string;
  departmentId?: string;
  projectId?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  createdFrom?: string;
  createdTo?: string;
  completedFrom?: string;
  completedTo?: string;
  hasSubtasks?: 'true';
  overdue?: 'true';
  unread?: 'true';
  parentId?: string;
  sort?: TaskSortField;
  order?: 'asc' | 'desc';
}

export const taskBulkSchema = z.object({
  ids: z.array(idSchema).min(1).max(200),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('assignees'), assigneeIds: idList(50).min(1) }),
    z.object({ type: z.literal('deadline'), deadline: isoDateSchema.nullable() }),
    z.object({ type: z.literal('priority'), priority: z.enum(TASK_PRIORITIES) }),
    z.object({ type: z.literal('complete') }),
  ]),
});
export type TaskBulkInput = z.infer<typeof taskBulkSchema>;

export const checklistItemCreateSchema = z.object({
  text: z.string().trim().min(1, 'Введите текст').max(500),
});
export const checklistItemUpdateSchema = z
  .object({ text: z.string().trim().min(1).max(500), done: z.boolean() })
  .partial();
export const checklistReorderSchema = z.object({ ids: idList(200) });

export const attachFileSchema = z.object({ fileId: idSchema });

export const timeEntryCreateSchema = z.object({
  start: isoDateSchema,
  minutes: z.number().int().min(1, 'Минимум 1 минута').max(1440, 'Не больше суток'),
  comment: z.string().trim().max(500).default(''),
});
export type TimeEntryCreateInput = z.input<typeof timeEntryCreateSchema>;
export const timeEntryUpdateSchema = z
  .object({
    start: isoDateSchema,
    minutes: z.number().int().min(1).max(1440),
    comment: z.string().trim().max(500),
  })
  .partial();
export type TimeEntryUpdateInput = z.infer<typeof timeEntryUpdateSchema>;

export const commentCreateSchema = z.object({
  body: richTextSchema,
  parentId: idSchema.nullable().optional(),
  attachmentIds: idList(20).default([]),
});
export type CommentCreateInput = z.input<typeof commentCreateSchema>;
export const commentUpdateSchema = z.object({ body: richTextSchema });

export const taskPresetSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60),
  /** Произвольный набор фильтров страницы задач (формат определяет клиент). */
  filters: z.record(z.unknown()),
});
export type TaskPresetInput = z.infer<typeof taskPresetSchema>;

export const recurringRuleUpdateSchema = z.object({
  recurrence: recurrenceSchema.optional(),
  paused: z.boolean().optional(),
});
export type RecurringRuleUpdateInput = z.input<typeof recurringRuleUpdateSchema>;

// ───── Ответы API ─────

export interface TaskPermissions {
  /** Редактировать все поля (постановщик, менеджер-участник, admin). */
  canEdit: boolean;
  canDelete: boolean;
  /** Чек-лист, учёт времени, вложения, подзадачи (исполнитель и выше). */
  canWork: boolean;
  canComment: boolean;
  transitions: TaskTransition[];
}

export interface TaskProjectRef {
  id: string;
  name: string;
  color: string;
  chatId: string;
}

export interface TaskListItem {
  id: string;
  title: string;
  priority: TaskPriority;
  status: TaskStatus;
  startDate: IsoDate | null;
  deadline: IsoDate | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  completedAt: IsoDate | null;
  departmentId: string | null;
  parentId: string | null;
  creator: UserBrief;
  assignees: UserBrief[];
  subtasksCount: number;
  subtasksDone: number;
  checklistTotal: number;
  checklistDone: number;
  attachmentsCount: number;
  commentsCount: number;
  unreadComments: number;
  recurringRuleId: string | null;
  estimateMinutes: number | null;
  /** Учтённое время, включая идущие таймеры на момент ответа. */
  spentMinutes: number;
  /** Пользователи, у которых сейчас идёт таймер по этой задаче. */
  activeTimerUserIds: string[];
  /** Проект задачи; null — задача вне проектов. */
  project: TaskProjectRef | null;
  permissions: TaskPermissions;
}

export interface ChecklistItemDto {
  id: string;
  text: string;
  done: boolean;
  doneBy: UserBrief | null;
  doneAt: IsoDate | null;
  order: number;
}

export interface RichTextDto {
  json: unknown;
  html: string;
}

export interface RecurringRuleDto extends RecurrenceSchedule {
  id: string;
  title: string;
  deadlineOffsetDays: number | null;
  deadlineTime: string;
  endType: RecurrenceEndType;
  endDate: IsoDate | null;
  endCount: number | null;
  createdCount: number;
  paused: boolean;
  /** null — правило завершено (достигнут конец). */
  nextRunAt: IsoDate | null;
  canManage: boolean;
}

export interface TaskDetail extends TaskListItem {
  description: RichTextDto | null;
  departmentName: string | null;
  observers: UserBrief[];
  checklist: ChecklistItemDto[];
  attachments: FileDto[];
  parent: { id: string; title: string } | null;
  subtasks: TaskListItem[];
  recurringRule: RecurringRuleDto | null;
}

export interface TimeEntryDto {
  id: string;
  taskId: string;
  user: UserBrief;
  start: IsoDate;
  /** null — таймер ещё идёт. */
  end: IsoDate | null;
  minutes: number;
  comment: string;
  manual: boolean;
  canEdit: boolean;
}

export interface ActiveTimerDto {
  entryId: string;
  taskId: string;
  taskTitle: string;
  start: IsoDate;
}

export interface CommentDto {
  id: string;
  author: UserBrief;
  parentId: string | null;
  body: RichTextDto;
  attachments: FileDto[];
  /** Реакции: по одной записи на эмодзи, внутри — кто поставил. */
  reactions: MessageReaction[];
  createdAt: IsoDate;
  editedAt: IsoDate | null;
  /** Удалённый комментарий остаётся в ленте пустой заглушкой, если на него есть ответы. */
  deleted: boolean;
  /** Не прочитан текущим пользователем на момент запроса. */
  unread: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface HistoryEntryDto {
  id: string;
  actor: UserBrief | null;
  action: string;
  summary: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  createdAt: IsoDate;
}

export interface TaskCounters {
  roles: Record<TaskRoleFilter, number>;
  overdue: number;
  unreadComments: number;
}

export type DeadlineBoardCounts = Record<DeadlineBucket, number>;

export interface TaskBulkResult {
  updated: string[];
  failed: { id: string; reason: string }[];
}

export interface TaskPresetDto {
  id: string;
  name: string;
  filters: Record<string, unknown>;
}

export interface TaskChangedEvent {
  id: string;
  kind: 'created' | 'updated' | 'deleted' | 'comment';
}
