import { TIMEZONE } from '@crm/shared';

/** Москва — фиксированный UTC+3 без перехода на летнее время. */
const MOSCOW_OFFSET_HOURS = 3;

const partsFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export interface WallClock {
  year: number;
  /** 0–11 */
  month: number;
  day: number;
  hours: number;
  minutes: number;
}

/** Компоненты даты так, как их видят часы в Москве. */
export function toMoscow(date: Date): WallClock {
  const map: Record<string, number> = {};
  for (const part of partsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 1970,
    month: (map.month ?? 1) - 1,
    day: map.day ?? 1,
    hours: map.hour ?? 0,
    minutes: map.minute ?? 0,
  };
}

/** Момент времени по московским «настенным» часам. */
export function fromMoscow(clock: WallClock): Date {
  return new Date(
    Date.UTC(clock.year, clock.month, clock.day, clock.hours - MOSCOW_OFFSET_HOURS, clock.minutes),
  );
}

const pad = (value: number) => String(value).padStart(2, '0');

function toDate(value: string | Date): Date {
  return typeof value === 'string' ? new Date(value) : value;
}

/** ДД.ММ.ГГГГ */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const clock = toMoscow(toDate(value));
  return `${pad(clock.day)}.${pad(clock.month + 1)}.${clock.year}`;
}

/** ДД.ММ.ГГГГ ЧЧ:ММ */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const clock = toMoscow(toDate(value));
  return `${pad(clock.day)}.${pad(clock.month + 1)}.${clock.year} ${pad(clock.hours)}:${pad(clock.minutes)}`;
}

export function formatTime(clock: Pick<WallClock, 'hours' | 'minutes'>): string {
  return `${pad(clock.hours)}:${pad(clock.minutes)}`;
}
