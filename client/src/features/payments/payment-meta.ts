import {
  CURRENCIES,
  formatMoney,
  type CurrencyTotals,
  type PaymentListParams,
  type PaymentStatus,
  type PayBeforeFilter,
  type CounterpartyBrief,
} from '@crm/shared';
import type { BadgeVariant } from '@/components/ui/badge';
import { fromMoscow, toMoscow } from '@/lib/dates';

export const STATUS_VARIANT: Record<PaymentStatus, BadgeVariant> = {
  approval: 'warning',
  payment: 'accent',
  done: 'success',
  rejected: 'danger',
};

export const STATUS_DOT: Record<PaymentStatus, string> = {
  approval: 'bg-warning',
  payment: 'bg-accent',
  done: 'bg-success',
  rejected: 'bg-danger',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Полночь по Москве для дня, в который попадает момент времени. */
export function moscowDayStart(date: Date = new Date()): Date {
  return fromMoscow({ ...toMoscow(date), hours: 0, minutes: 0 });
}

/** Последняя миллисекунда московского дня. */
export function moscowDayEnd(date: Date): Date {
  return new Date(moscowDayStart(date).getTime() + DAY_MS - 1);
}

export type PayBeforeTone = 'overdue' | 'today' | 'neutral';

/** Срочность даты «Оплатить»: завершённые и отклонённые заявки не подсвечиваются. */
export function payBeforeTone(payBefore: string, status: PaymentStatus): PayBeforeTone {
  if (status === 'done' || status === 'rejected') return 'neutral';
  const today = moscowDayStart().getTime();
  const day = moscowDayStart(new Date(payBefore)).getTime();
  if (day < today) return 'overdue';
  if (day === today) return 'today';
  return 'neutral';
}

/** «120 000,00 ₽ · 1 500,00 $» или «—», если сумм нет. */
export function formatTotals(totals: CurrencyTotals | undefined): string {
  if (!totals) return '—';
  const parts = CURRENCIES.flatMap((currency) => {
    const amount = totals[currency];
    return amount ? [formatMoney(amount, currency)] : [];
  });
  return parts.length > 0 ? parts.join(' · ') : '—';
}

/** Фильтры страницы заявок. */
export interface PaymentFilters {
  search: string;
  counterparty: CounterpartyBrief | null;
  createdById: string | null;
  departmentId: string | null;
  createdFrom: Date | null;
  createdTo: Date | null;
  /** Текст полей «Сумма от / до» — как его ввёл пользователь. */
  amountFrom: string;
  amountTo: string;
  payBefore: PayBeforeFilter | null;
}

export const EMPTY_FILTERS: PaymentFilters = {
  search: '',
  counterparty: null,
  createdById: null,
  departmentId: null,
  createdFrom: null,
  createdTo: null,
  amountFrom: '',
  amountTo: '',
  payBefore: null,
};

/** Сколько фильтров задано в выпадающей панели. */
export function countPanelFilters(filters: PaymentFilters): number {
  return [
    filters.counterparty,
    filters.createdById,
    filters.departmentId,
    filters.createdFrom ?? filters.createdTo,
    filters.amountFrom || filters.amountTo || null,
  ].filter((value) => value !== null).length;
}

export function toListParams(filters: PaymentFilters): PaymentListParams {
  return {
    search: filters.search.trim() || undefined,
    counterpartyId: filters.counterparty?.id,
    createdById: filters.createdById ?? undefined,
    departmentId: filters.departmentId ?? undefined,
    createdFrom: filters.createdFrom?.toISOString(),
    createdTo: filters.createdTo ? moscowDayEnd(filters.createdTo).toISOString() : undefined,
    amountFrom: parseAmountInput(filters.amountFrom) ?? undefined,
    amountTo: parseAmountInput(filters.amountTo) ?? undefined,
    payBefore: filters.payBefore ?? undefined,
  };
}

/** «1234567.5» → «1 234 567,5» — для поля суммы. */
export function formatAmountInput(raw: string): string {
  const cleaned = raw.replace(/\./g, ',').replace(/[^\d,]/g, '');
  const [wholeRaw = '', ...rest] = cleaned.split(',');
  const whole = wholeRaw.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  if (rest.length === 0) return whole;
  return `${whole || '0'},${rest.join('').slice(0, 2)}`;
}

/** Число из поля суммы или null, если поле пустое. */
export function parseAmountInput(text: string): number | null {
  const normalized = text.replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/** Число → текст поля суммы. */
export function amountToInput(amount: number | null): string {
  if (amount === null) return '';
  return formatAmountInput(String(Math.round(amount * 100) / 100));
}
