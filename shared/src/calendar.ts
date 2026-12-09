import { z } from 'zod';
import { idSchema } from './schemas';
import {
  RECURRENCE_END_TYPES,
  RECURRENCE_FREQUENCIES,
  nextOccurrence,
  richTextSchema,
  type RecurrenceEndType,
  type RecurrenceFrequency,
  type RichTextDto,
  type TaskPriority,
  type TaskStatus,
} from './tasks';
import { moscowParts } from './time';
import type { IsoDate, UserBrief } from './types';

// ───── Справочники ─────

/** Цвета событий — имена токенов палитры (--event-<цвет>). */
export const EVENT_COLORS = [
  'blue',
  'green',
  'orange',
  'red',
  'purple',
  'teal',
  'pink',
  'gray',
] as const;
export type EventColor = (typeof EVENT_COLORS)[number];
export const EVENT_COLOR_LABELS: Record<EventColor, string> = {
  blue: 'Синий',
  green: 'Зелёный',
  orange: 'Оранжевый',
  red: 'Красный',
  purple: 'Фиолетовый',
  teal: 'Бирюзовый',
  pink: 'Розовый',
  gray: 'Серый',
};

export const EVENT_RESPONSES = ['pending', 'accepted', 'declined'] as const;
export type EventResponse = (typeof EVENT_RESPONSES)[number];
export const EVENT_RESPONSE_LABELS: Record<EventResponse, string> = {
  pending: 'Не ответил',
  accepted: 'Пойдёт',
  declined: 'Не пойдёт',
};

/** Напоминания: за сколько минут до начала. */
export const EVENT_REMINDERS = [15, 60, 1440] as const;
export type EventReminder = (typeof EVENT_REMINDERS)[number];
export const EVENT_REMINDER_LABELS: Record<EventReminder, string> = {
  15: 'За 15 минут',
  60: 'За 1 час',
  1440: 'За 1 день',
};

/** Область правки регулярного события. */
export const EVENT_SCOPES = ['single', 'following'] as const;
export type EventScope = (typeof EVENT_SCOPES)[number];
export const EVENT_SCOPE_LABELS: Record<EventScope, string> = {
  single: 'Только это событие',
  following: 'Это и следующие',
};

export const CALENDAR_LAYERS = ['tasks', 'mine', 'department'] as const;
export type CalendarLayer = (typeof CALENDAR_LAYERS)[number];
export const CALENDAR_LAYER_LABELS: Record<CalendarLayer, string> = {
  tasks: 'Мои задачи',
  mine: 'Мои события',
  department: 'События отдела',
};

/** Максимальный период одного запроса календаря, дней. */
export const CALENDAR_MAX_RANGE_DAYS = 100;

// ───── Повторы ─────

/**
 * Правило повтора события. Время, число месяца и дата года берутся из начала
 * события; отдельно задаются только дни недели для еженедельного повтора.
 */
export interface EventRecurrence {
  frequency: RecurrenceFrequency;
  /** 1–7 (пн–вс), только для weekly. */
  weekDays: number[];
  endType: RecurrenceEndType;
  endDate: Date | null;
  endCount: number | null;
}

export interface EventSeriesShape {
  start: Date;
  end: Date;
  recurrence: EventRecurrence | null;
  /** Отменённые или заменённые вхождения: время планового начала, мс. */
  exDates: number[];
}

export interface OccurrenceSpan {
  start: Date;
  end: Date;
  /** Порядковый номер вхождения в серии, с нуля. */
  index: number;
}

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * Вхождения события, пересекающие период [from, to). Начало события — всегда
 * первое вхождение, дальше — по правилу. Исключённые вхождения не возвращаются,
 * но учитываются в счётчике повторов.
 */
export function expandEvent(
  series: EventSeriesShape,
  from: Date,
  to: Date,
  max = 4000,
  /** Рабочие дни для повтора «по будням» — из настроек системы. */
  workDays?: number[],
): OccurrenceSpan[] {
  const duration = series.end.getTime() - series.start.getTime();
  const skip = new Set(series.exDates);
  const result: OccurrenceSpan[] = [];
  const push = (start: Date, index: number) => {
    const end = new Date(start.getTime() + duration);
    if (start.getTime() < to.getTime() && end.getTime() > from.getTime()) {
      if (!skip.has(start.getTime())) result.push({ start, end, index });
    }
  };

  push(series.start, 0);
  const rule = series.recurrence;
  if (!rule) return result;

  const parts = moscowParts(series.start);
  const schedule = {
    frequency: rule.frequency,
    weekDays: rule.weekDays,
    monthDay: parts.day,
    yearMonth: parts.month,
    yearDay: parts.day,
    time: `${pad(parts.hours)}:${pad(parts.minutes)}`,
    workDays,
  };

  let cursor = series.start;
  let index = 1;
  if (rule.endType !== 'count') {
    // Номер вхождения не важен — можно сразу перейти к началу периода.
    const jump = new Date(from.getTime() - duration - 1);
    if (jump.getTime() > cursor.getTime()) cursor = jump;
  }
  for (let guard = 0; guard < max; guard += 1) {
    const next = nextOccurrence(schedule, cursor);
    if (!next || next.getTime() >= to.getTime()) break;
    if (rule.endType === 'date' && rule.endDate && next.getTime() > rule.endDate.getTime()) break;
    if (rule.endType === 'count' && rule.endCount !== null && index >= rule.endCount) break;
    push(next, index);
    cursor = next;
    index += 1;
  }
  return result;
}

// ───── Схемы ввода ─────

const isoDateSchema = z.string().datetime({ offset: true, message: 'Некорректная дата' });

export const eventRecurrenceSchema = z
  .object({
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    /** Пустой список для weekly — день недели начала события. */
    weekDays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    endType: z.enum(RECURRENCE_END_TYPES).default('never'),
    endDate: isoDateSchema.nullable().default(null),
    endCount: z.number().int().min(1).max(1000).nullable().default(null),
  })
  .superRefine((value, ctx) => {
    if (value.endType === 'date' && !value.endDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Укажите дату окончания' });
    }
    if (value.endType === 'count' && !value.endCount) {
      ctx.addIssue({ code: 'custom', path: ['endCount'], message: 'Укажите число повторов' });
    }
  });
export type EventRecurrenceInput = z.input<typeof eventRecurrenceSchema>;

const reminderSchema = z.union([z.literal(15), z.literal(60), z.literal(1440)]);

const eventFields = {
  title: z.string().trim().min(1, 'Укажите название').max(200, 'Не длиннее 200 символов'),
  description: richTextSchema.nullable().optional(),
  start: isoDateSchema,
  end: isoDateSchema,
  /** Событие на весь день: start — полночь первого дня, end — полночь после последнего (Москва). */
  allDay: z.boolean().default(false),
  location: z.string().trim().max(200, 'Не длиннее 200 символов').default(''),
  /** Участники без организатора. */
  participantIds: z.array(idSchema).max(100).default([]),
  color: z.enum(EVENT_COLORS).default('blue'),
  recurrence: eventRecurrenceSchema.nullable().optional(),
  reminders: z.array(reminderSchema).max(3).default([]),
  /** Отдел, которому видно событие. Не admin может указать только свой отдел. */
  departmentId: idSchema.nullable().optional(),
  /** Проект, к которому относится встреча. */
  projectId: idSchema.nullable().optional(),
};

export const createEventSchema = z.object(eventFields).superRefine((value, ctx) => {
  if (new Date(value.end).getTime() <= new Date(value.start).getTime()) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: 'Окончание должно быть позже начала' });
  }
});
export type CreateEventInput = z.input<typeof createEventSchema>;

export const updateEventSchema = z.object({
  title: eventFields.title.optional(),
  description: richTextSchema.nullable().optional(),
  start: isoDateSchema.optional(),
  end: isoDateSchema.optional(),
  allDay: z.boolean().optional(),
  location: z.string().trim().max(200, 'Не длиннее 200 символов').optional(),
  participantIds: z.array(idSchema).max(100).optional(),
  color: z.enum(EVENT_COLORS).optional(),
  /** Меняется только с областью following. null — убрать повтор. */
  recurrence: eventRecurrenceSchema.nullable().optional(),
  reminders: z.array(reminderSchema).max(3).optional(),
  departmentId: idSchema.nullable().optional(),
  projectId: idSchema.nullable().optional(),
  /** Для регулярного события: что менять. Для обычного игнорируется. */
  scope: z.enum(EVENT_SCOPES).default('following'),
  /** Плановое начало вхождения (EventOccurrenceDto.occurrenceStart) — обязательно для регулярного. */
  occurrenceStart: isoDateSchema.optional(),
});
export type UpdateEventInput = z.input<typeof updateEventSchema>;

/** Параметры удаления (query): DELETE /events/:id?scope=…&occurrenceStart=… */
export const eventTargetSchema = z.object({
  scope: z.enum(EVENT_SCOPES).default('following'),
  occurrenceStart: isoDateSchema.optional(),
});
export type EventTargetInput = z.input<typeof eventTargetSchema>;

export const eventDetailQuerySchema = z.object({
  occurrenceStart: isoDateSchema.optional(),
});

export const eventRespondSchema = z.object({
  response: z.enum(['accepted', 'declined']),
});
export type EventRespondInput = z.infer<typeof eventRespondSchema>;

const rangeFields = {
  from: isoDateSchema,
  to: isoDateSchema,
  /** Чей календарь смотреть. По умолчанию — свой. */
  userId: idSchema.optional(),
};

export const eventListQuerySchema = z.object({
  ...rangeFields,
  /** Слои через запятую: mine, department. По умолчанию — оба. */
  layers: z
    .string()
    .optional()
    .transform((value) => (value === undefined ? ['mine', 'department'] : value.split(',')))
    .pipe(z.array(z.enum(['mine', 'department']))),
});
export interface EventListParams {
  from: string;
  to: string;
  userId?: string;
  layers?: string;
}

export const calendarTasksQuerySchema = z.object(rangeFields);
export interface CalendarTasksParams {
  from: string;
  to: string;
  userId?: string;
}

// ───── Ответы API ─────

export interface EventRecurrenceDto {
  frequency: RecurrenceFrequency;
  weekDays: number[];
  endType: RecurrenceEndType;
  endDate: IsoDate | null;
  endCount: number | null;
}

/** Одно вхождение события в календаре. */
export interface EventOccurrenceDto {
  /** Идентификатор события (серии или отдельного события/исключения). */
  id: string;
  /** Уникальный ключ вхождения: id + плановое начало. */
  key: string;
  title: string;
  start: IsoDate;
  end: IsoDate;
  allDay: boolean;
  location: string;
  color: EventColor;
  organizer: UserBrief;
  /** Входит ли в регулярную серию (вхождение серии или её изменённое исключение). */
  recurring: boolean;
  /**
   * Плановое начало вхождения в серии — передаётся в правки и удаление
   * регулярного события. null — событие не регулярное.
   */
  occurrenceStart: IsoDate | null;
  departmentId: string | null;
  /** Проект встречи; null — встреча вне проектов. */
  project: { id: string; name: string; chatId: string } | null;
  /** Ответ владельца календаря (или текущего пользователя); null — он не участник. */
  myResponse: EventResponse | null;
  isOrganizer: boolean;
  participantsCount: number;
  /** Может ли текущий пользователь менять и удалять (организатор или admin). */
  canEdit: boolean;
  /** В каком слое показывать. */
  layer: 'mine' | 'department';
}

export interface EventParticipantDto {
  user: UserBrief;
  response: EventResponse;
}

export interface EventDetail extends EventOccurrenceDto {
  description: RichTextDto | null;
  participants: EventParticipantDto[];
  recurrence: EventRecurrenceDto | null;
  reminders: EventReminder[];
  departmentName: string | null;
  /** Может ли текущий пользователь ответить «Пойду / Не пойду». */
  canRespond: boolean;
  createdAt: IsoDate;
}

/** Задача в календаре — по крайнему сроку. */
export interface CalendarTaskDto {
  id: string;
  title: string;
  deadline: IsoDate;
  priority: TaskPriority;
  status: TaskStatus;
  overdue: boolean;
}

export interface EventChangedEvent {
  id: string;
  kind: 'created' | 'updated' | 'deleted' | 'response';
}
