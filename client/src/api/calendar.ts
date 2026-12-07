import type {
  CalendarTaskDto,
  CalendarTasksParams,
  CreateEventInput,
  EventDetail,
  EventListParams,
  EventOccurrenceDto,
  EventRespondInput,
  EventScope,
  UpdateEventInput,
} from '@crm/shared';
import { del, get, patch, post } from '@/lib/http';

/** Убирает пустые значения из параметров запроса. */
function clean(params: object): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export interface EventTarget {
  scope?: EventScope;
  /** Плановое начало вхождения — для регулярных событий. */
  occurrenceStart?: string | null;
}

export const calendarApi = {
  /** Вхождения событий за период (не больше 100 дней). */
  events: (params: EventListParams) =>
    get<EventOccurrenceDto[]>('/events', { params: clean(params) }),
  event: (id: string, occurrenceStart?: string | null) =>
    get<EventDetail>(`/events/${id}`, {
      params: clean({ occurrenceStart: occurrenceStart ?? '' }),
    }),
  create: (input: CreateEventInput) => post<EventDetail>('/events', input),
  update: (id: string, input: UpdateEventInput) => patch<EventDetail>(`/events/${id}`, input),
  remove: (id: string, target: EventTarget = {}) => {
    const query = new URLSearchParams(
      clean({ scope: target.scope ?? '', occurrenceStart: target.occurrenceStart ?? '' }),
    ).toString();
    return del(`/events/${id}${query ? `?${query}` : ''}`);
  },
  /** Ответ участника «Пойду / Не пойду» — на всю серию. */
  respond: (id: string, input: EventRespondInput) =>
    post<EventDetail>(`/events/${id}/respond`, input),
  /** Задачи по крайнему сроку за период. */
  tasks: (params: CalendarTasksParams) =>
    get<CalendarTaskDto[]>('/calendar/tasks', { params: clean(params) }),
};

/**
 * Ключи запросов календаря. События и задачи разведены по префиксам:
 * event:changed инвалидирует первые, task:changed — вторые.
 */
export const calendarKeys = {
  eventsAll: ['calendar', 'events'] as const,
  events: (params: unknown) => ['calendar', 'events', 'list', params] as const,
  event: (id: string, occurrenceStart: string | null) =>
    ['calendar', 'events', 'detail', id, occurrenceStart] as const,
  tasksAll: ['calendar', 'tasks'] as const,
  tasks: (params: unknown) => ['calendar', 'tasks', params] as const,
};
