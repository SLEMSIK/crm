import {
  DAY_MS,
  RECURRENCE_FREQUENCY_LABELS,
  TIMEZONE,
  WEEKDAY_SHORT_LABELS,
  type EventRecurrenceDto,
} from '@crm/shared';
import { formatDate, formatDateTime, formatTime, toMoscow } from '@/lib/dates';

/**
 * FullCalendar работает в режиме timeZone: 'UTC', а мы показываем московское время.
 * Москва — фиксированный UTC+3, поэтому даты сдвигаются на 3 часа: «настенное»
 * московское время записывается в UTC-поля даты календаря и обратно.
 */
const MOSCOW_OFFSET_MS = 3 * 3_600_000;

/** Момент времени → дата для FullCalendar. */
export function toCal(value: string | Date): Date {
  return new Date(new Date(value).getTime() + MOSCOW_OFFSET_MS);
}

/** Дата из FullCalendar → момент времени. */
export function fromCal(value: Date): Date {
  return new Date(value.getTime() - MOSCOW_OFFSET_MS);
}

const weekdayFormatter = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: TIMEZONE });

/** «пн, 07.12.2026» */
export function formatDay(value: Date): string {
  return `${weekdayFormatter.format(value)}, ${formatDate(value)}`;
}

/** Период события человеческим языком. */
export function formatEventRange(start: string, end: string, allDay: boolean): string {
  const from = new Date(start);
  const to = new Date(end);
  if (allDay) {
    const last = new Date(to.getTime() - DAY_MS);
    return last.getTime() <= from.getTime()
      ? `${formatDay(from)}, весь день`
      : `${formatDay(from)} – ${formatDay(last)}`;
  }
  const sameDay = formatDate(from) === formatDate(to);
  return sameDay
    ? `${formatDay(from)}, ${formatTime(toMoscow(from))} – ${formatTime(toMoscow(to))}`
    : `${formatDateTime(from)} – ${formatDateTime(to)}`;
}

/** «Еженедельно: Пн, Ср · до 31.12.2026» */
export function describeRecurrence(rule: EventRecurrenceDto): string {
  let text: string = RECURRENCE_FREQUENCY_LABELS[rule.frequency];
  if (rule.frequency === 'weekly' && rule.weekDays.length > 0) {
    const days = [...rule.weekDays]
      .sort((a, b) => a - b)
      .map((day) => WEEKDAY_SHORT_LABELS[day - 1])
      .join(', ');
    text += `: ${days}`;
  }
  if (rule.endType === 'date' && rule.endDate) text += ` · до ${formatDate(rule.endDate)}`;
  if (rule.endType === 'count' && rule.endCount) text += ` · ${rule.endCount} раз`;
  return text;
}
