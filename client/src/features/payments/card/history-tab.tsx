import { useQuery } from '@tanstack/react-query';
import { ArrowRight, History } from 'lucide-react';
import {
  CLOSING_DOC_TYPE_LABELS,
  CURRENCIES,
  PAYMENT_STATUS_LABELS,
  VAT_MODE_LABELS,
  formatMoney,
  fullName,
  type Currency,
  type PaymentHistoryEntry,
} from '@crm/shared';
import { paymentKeys, paymentsApi } from '@/api/payments';
import { Avatar } from '@/components/ui/avatar';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDate, formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { PaymentStatusBadge } from '../payment-bits';

const FIELD_LABELS: Record<string, string> = {
  counterparty: 'Контрагент',
  counterpartyId: 'Контрагент',
  counterpartyName: 'Контрагент',
  desiredPaymentDate: 'Желаемая дата оплаты',
  payBefore: 'Оплатить до',
  amount: 'Сумма',
  currency: 'Валюта',
  vat: 'НДС',
  vatMode: 'НДС',
  vatRate: 'Ставка НДС',
  vatAmount: 'Сумма НДС',
  total: 'Итого к оплате',
  comment: 'Комментарий',
  invoice: 'Скан счёта',
  invoiceScan: 'Скан счёта',
  invoiceFileId: 'Скан счёта',
  closingDocs: 'Закрывающие документы',
  closingDoc: 'Закрывающий документ',
  docType: 'Тип документа',
  status: 'Статус',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const DATE_ONLY_FIELDS = new Set(['desiredPaymentDate', 'payBefore']);
const MONEY_FIELDS = new Set(['amount', 'vatAmount', 'total']);

const lookup = (labels: Record<string, string>, value: string) => labels[value] ?? value;

function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);
}

function formatValue(field: string, value: unknown, currency: Currency): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (typeof value === 'number') {
    if (MONEY_FIELDS.has(field)) return formatMoney(value, currency);
    return field === 'vatRate' ? `${value}%` : String(value);
  }
  if (typeof value === 'string') {
    if (ISO_DATE.test(value)) {
      return DATE_ONLY_FIELDS.has(field) ? formatDate(value) : formatDateTime(value);
    }
    if (field === 'vatMode') return lookup(VAT_MODE_LABELS, value);
    if (field === 'status') return lookup(PAYMENT_STATUS_LABELS, value);
    if (field === 'docType') return lookup(CLOSING_DOC_TYPE_LABELS, value);
    return value;
  }
  if (Array.isArray(value)) {
    return value.length > 0
      ? value.map((item) => formatValue(field, item, currency)).join(', ')
      : '—';
  }
  return JSON.stringify(value);
}

function Entry({ entry, currency }: { entry: PaymentHistoryEntry; currency: Currency }) {
  const changes = entry.changes ? Object.entries(entry.changes) : [];
  // Суммы «было» и «стало» показываются каждая в своей валюте, если валюта тоже менялась.
  const currencyChange = entry.changes?.currency;
  const currencyFrom = isCurrency(currencyChange?.from) ? currencyChange.from : currency;
  const currencyTo = isCurrency(currencyChange?.to) ? currencyChange.to : currency;

  return (
    <li className="flex gap-3 py-2.5">
      {entry.actor ? (
        <Avatar user={entry.actor} size="sm" className="mt-0.5" />
      ) : (
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-fill/15 text-muted-foreground">
          <History className="size-4" aria-hidden />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-semibold">{entry.actor ? fullName(entry.actor) : 'Система'}</span>{' '}
          <span className="text-muted-foreground">
            {entry.kind === 'status'
              ? entry.from === null
                ? 'создал(а) заявку'
                : 'перевёл(а) заявку'
              : entry.summary || 'изменил(а) заявку'}
          </span>
        </p>
        <time className="text-xs text-subtle-foreground" dateTime={entry.at}>
          {formatDateTime(entry.at)}
        </time>

        {entry.kind === 'status' && entry.to && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {entry.from && (
              <>
                <PaymentStatusBadge status={entry.from} />
                <ArrowRight className="size-3.5 text-subtle-foreground" aria-label="стало" />
              </>
            )}
            <PaymentStatusBadge status={entry.to} />
          </div>
        )}
        {entry.comment && (
          <p className="mt-1.5 whitespace-pre-wrap break-words rounded-lg bg-fill/10 px-3 py-2 text-[13px]">
            {entry.comment}
          </p>
        )}

        {changes.length > 0 && (
          <dl className="mt-1.5 flex flex-col gap-1 text-[13px]">
            {changes.map(([field, change]) => (
              <div key={field} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <dt className="font-medium text-muted-foreground">
                  {FIELD_LABELS[field] ?? field}:
                </dt>
                <dd className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                  <span className="break-words text-subtle-foreground line-through">
                    {formatValue(field, change.from, currencyFrom)}
                  </span>
                  <ArrowRight
                    className="size-3 shrink-0 translate-y-0.5 text-subtle-foreground"
                    aria-label="стало"
                  />
                  <span className="break-words">{formatValue(field, change.to, currencyTo)}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </li>
  );
}

/** Вкладка «История»: перемещения по этапам и изменения полей «было → стало». */
export function PaymentHistoryTab({
  paymentId,
  currency,
}: {
  paymentId: string;
  /** Текущая валюта заявки — для сумм в записях, где валюта не менялась. */
  currency: Currency;
}) {
  const query = useQuery({
    queryKey: paymentKeys.history(paymentId),
    queryFn: () => paymentsApi.history(paymentId),
  });

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {getErrorMessage(query.error, 'Не удалось загрузить историю')}
      </p>
    );
  }
  if (query.data.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Изменений пока нет</p>;
  }
  return (
    <ol className="flex flex-col divide-y divide-border/10">
      {query.data.map((entry) => (
        <Entry key={entry.id} entry={entry} currency={currency} />
      ))}
    </ol>
  );
}
