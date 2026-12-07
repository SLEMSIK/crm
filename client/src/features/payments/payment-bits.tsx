import { useLayoutEffect, useRef, type InputHTMLAttributes } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, ChevronsUpDown } from 'lucide-react';
import { PAYMENT_STATUS_LABELS, type PaymentStatus } from '@crm/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { inputClasses } from '@/components/ui/input';
import { Th } from '@/components/ui/table';
import { formatDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import {
  STATUS_VARIANT,
  formatAmountInput,
  payBeforeTone,
  type PayBeforeTone,
} from './payment-meta';

export function PaymentStatusBadge({
  status,
  className,
}: {
  status: PaymentStatus;
  className?: string;
}) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className}>
      {PAYMENT_STATUS_LABELS[status]}
    </Badge>
  );
}

const TONE_VARIANT: Record<PayBeforeTone, BadgeVariant> = {
  overdue: 'danger',
  today: 'warning',
  neutral: 'neutral',
};
const TONE_HINT: Record<PayBeforeTone, string> = {
  overdue: ' — просрочено',
  today: ' — сегодня',
  neutral: '',
};

/** Плашка «Оплатить до»: красная — просрочено, оранжевая — сегодня. */
export function PayBeforeChip({
  payBefore,
  status,
  className,
}: {
  payBefore: string | null;
  status: PaymentStatus;
  className?: string;
}) {
  if (!payBefore) return null;
  const tone = payBeforeTone(payBefore, status);
  return (
    <Badge variant={TONE_VARIANT[tone]} className={className}>
      <CalendarClock aria-hidden />
      <span>
        до {formatDate(payBefore)}
        <span className="sr-only">{TONE_HINT[tone]}</span>
      </span>
    </Badge>
  );
}

interface SortThProps<F extends string> {
  field: F;
  sort: F;
  order: 'asc' | 'desc';
  onSort: (field: F) => void;
  children: string;
  className?: string;
}

/** Заголовок столбца с сортировкой. */
export function SortTh<F extends string>({
  field,
  sort,
  order,
  onSort,
  children,
  className,
}: SortThProps<F>) {
  const active = sort === field;
  const Icon = !active ? ChevronsUpDown : order === 'asc' ? ArrowUp : ArrowDown;
  return (
    <Th
      className={className}
      aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className={cn(
          '-mx-1.5 inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 transition hover:bg-fill/15 hover:text-foreground',
          active && 'text-foreground',
        )}
      >
        {children}
        <Icon className={cn('size-3.5', !active && 'opacity-50')} aria-hidden />
      </button>
    </Th>
  );
}

interface AmountInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'type'
> {
  value: string;
  onChange: (value: string) => void;
}

/** Поле суммы с разделителями тысяч; курсор остаётся на месте при переформатировании. */
export function AmountInput({ value, onChange, className, ...props }: AmountInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  /** Сколько значащих символов (цифр и запятой) должно остаться справа от курсора. */
  const tail = useRef<number | null>(null);

  useLayoutEffect(() => {
    const input = ref.current;
    if (!input || tail.current === null) return;
    let position = value.length;
    let remaining = tail.current;
    while (position > 0 && remaining > 0) {
      position -= 1;
      if (value[position] !== ' ') remaining -= 1;
    }
    input.setSelectionRange(position, position);
    tail.current = null;
  }, [value]);

  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      className={cn(inputClasses, 'tabular-nums', className)}
      value={value}
      onChange={(event) => {
        const raw = event.target.value;
        const caret = event.target.selectionStart ?? raw.length;
        tail.current = raw.slice(caret).replace(/[^\d,.]/g, '').length;
        onChange(formatAmountInput(raw));
      }}
      {...props}
    />
  );
}
