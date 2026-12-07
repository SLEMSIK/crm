import { CURRENCY_SYMBOLS, type Currency } from '@crm/shared';
import { fromMoscow, toMoscow } from '@/lib/dates';

const pad = (value: number) => String(value).padStart(2, '0');
const MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

/** Момент времени → «ГГГГ-ММ-ДД» по Москве. */
export function toDayString(date: Date): string {
  const clock = toMoscow(date);
  return `${clock.year}-${pad(clock.month + 1)}-${pad(clock.day)}`;
}

/** «ГГГГ-ММ-ДД» → полночь этого дня по Москве; null — строка не дата. */
export function fromDayString(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  return fromMoscow({
    year: Number(match[1]),
    month: Number(match[2]) - 1,
    day: Number(match[3]),
    hours: 0,
    minutes: 0,
  });
}

/** «2026-12-07» → «07.12». */
export function formatDayShort(day: string): string {
  const [, month = '', date = ''] = day.split('-');
  return `${date}.${month}`;
}

/** «2026-12-07» → «07.12.2026». */
export function formatDayFull(day: string): string {
  const [year = '', month = '', date = ''] = day.split('-');
  return `${date}.${month}.${year}`;
}

/** «2026-12» → «дек 26». */
export function formatMonth(month: string): string {
  const [year = '', index = '1'] = month.split('-');
  return `${MONTHS_SHORT[Number(index) - 1] ?? index} ${year.slice(2)}`;
}

/** Длительность в часах → «2 д 4 ч», «5 ч», «40 мин». */
export function formatDuration(hours: number | null): string {
  if (hours === null) return '—';
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return `${minutes} мин`;
  const wholeHours = Math.round(hours);
  if (wholeHours < 24) return `${wholeHours} ч`;
  const days = Math.floor(wholeHours / 24);
  const rest = wholeHours % 24;
  return rest === 0 ? `${days} д` : `${days} д ${rest} ч`;
}

/** Часы с одним знаком после запятой: «12,5 ч». */
export function formatHours(hours: number): string {
  return `${formatNumber(Math.round(hours * 10) / 10)} ч`;
}

export function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

export function formatPercent(value: number | null): string {
  return value === null ? '—' : `${formatNumber(value)} %`;
}

const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });

/** Короткая сумма для оси: «1,2 млн». */
export function formatCompact(value: number): string {
  return compact.format(value);
}

/** Сумма без копеек для подсказок и подписей: «1 250 000 ₽». */
export function formatAmount(value: number, currency: Currency): string {
  return `${Math.round(value).toLocaleString('ru-RU')} ${CURRENCY_SYMBOLS[currency]}`;
}
