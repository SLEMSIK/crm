/**
 * Работа с московским временем без зависимостей. В Москве нет перехода на
 * летнее время, поэтому смещение постоянное: UTC+3.
 */
const MOSCOW_OFFSET_MS = 3 * 3_600_000;
export const DAY_MS = 86_400_000;

export interface MoscowParts {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  hours: number;
  minutes: number;
  /** 1 — понедельник … 7 — воскресенье */
  weekday: number;
}

export function moscowParts(date: Date): MoscowParts {
  const shifted = new Date(date.getTime() + MOSCOW_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
    weekday: shifted.getUTCDay() === 0 ? 7 : shifted.getUTCDay(),
  };
}

/** Момент времени по московским «настенным» дате и времени. */
export function moscowDate(year: number, month: number, day: number, hours = 0, minutes = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hours, minutes) - MOSCOW_OFFSET_MS);
}

export function startOfMoscowDay(date: Date): Date {
  const parts = moscowParts(date);
  return moscowDate(parts.year, parts.month, parts.day);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Понедельник 00:00 текущей недели. */
export function startOfMoscowWeek(date: Date): Date {
  return addDays(startOfMoscowDay(date), 1 - moscowParts(date).weekday);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** «ЧЧ:ММ» → часы и минуты. */
export function parseTime(value: string): { hours: number; minutes: number } {
  const [hours = '0', minutes = '0'] = value.split(':');
  return { hours: Number(hours), minutes: Number(minutes) };
}

/** Тот же московский день, но в указанное время. */
export function atMoscowTime(date: Date, time: string): Date {
  const parts = moscowParts(date);
  const { hours, minutes } = parseTime(time);
  return moscowDate(parts.year, parts.month, parts.day, hours, minutes);
}

/** «2 ч 15 мин», «45 мин», «0 мин». */
export function formatMinutes(total: number): string {
  const minutes = Math.max(0, Math.round(total));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}
