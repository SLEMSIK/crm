import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  KanbanSquare,
  List,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYMENT_BOARD_STATUSES,
  PAY_BEFORE_FILTERS,
  PAY_BEFORE_FILTER_LABELS,
  type PayBeforeFilter,
} from '@crm/shared';
import { departmentsApi } from '@/api';
import { counterpartiesApi, counterpartyKeys, paymentKeys, paymentsApi } from '@/api/payments';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { PageHeader } from '@/components/common/page-header';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SimpleSelect } from '@/components/ui/select';
import { Tooltip } from '@/components/ui/tooltip';
import { CounterpartyCombobox } from '@/features/counterparties/counterparty-combobox';
import { PaymentsKanban } from '@/features/payments/kanban-view';
import { AmountInput } from '@/features/payments/payment-bits';
import { PaymentFormModal } from '@/features/payments/payment-form-modal';
import { PaymentHosts } from '@/features/payments/payment-hosts';
import {
  EMPTY_FILTERS,
  countPanelFilters,
  toListParams,
  type PaymentFilters,
} from '@/features/payments/payment-meta';
import { usePaymentCard } from '@/features/payments/payment-nav';
import { usePaymentUi, type PaymentsView } from '@/features/payments/payment-ui-store';
import { PaymentsTable } from '@/features/payments/table-view';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { downloadBlob } from '@/lib/download';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';

const ALL = 'all';
const REJECTED = ['rejected'] as const;

type Mode = 'active' | 'rejected';

const VIEWS: readonly { value: PaymentsView; label: string; icon: LucideIcon }[] = [
  { value: 'kanban', label: 'Канбан', icon: KanbanSquare },
  { value: 'table', label: 'Таблица', icon: List },
];

const PAY_BEFORE_TONE: Record<PayBeforeFilter, string> = {
  overdue: 'border-danger/40 bg-danger/15 text-danger-text',
  today: 'border-warning/40 bg-warning/15 text-warning-text',
  week: 'border-accent/40 bg-accent/15 text-accent-text',
};

const segmentClasses = (active: boolean) =>
  cn(
    'flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition',
    active
      ? 'bg-surface text-foreground shadow-glass-sm'
      : 'text-muted-foreground hover:text-foreground',
  );

function FiltersPanel({
  filters,
  patch,
  isAdmin,
}: {
  filters: PaymentFilters;
  patch: (next: Partial<PaymentFilters>) => void;
  isAdmin: boolean;
}) {
  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: departmentsApi.list,
    enabled: isAdmin,
  });
  const departmentOptions = [
    { value: ALL, label: 'Все отделы' },
    ...(departments.data ?? []).map((department) => ({
      value: department.id,
      label: department.name,
    })),
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="payments-filter-counterparty">Контрагент</Label>
        <CounterpartyCombobox
          id="payments-filter-counterparty"
          value={filters.counterparty}
          onChange={(counterparty) => patch({ counterparty })}
          placeholder="Любой"
          clearable
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="payments-filter-creator">Создатель</Label>
        <UserSelect
          id="payments-filter-creator"
          value={filters.createdById}
          onChange={(createdById) => patch({ createdById })}
          placeholder="Любой"
          clearable
        />
      </div>
      {isAdmin && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payments-filter-department">Отдел</Label>
          <SimpleSelect
            id="payments-filter-department"
            value={filters.departmentId ?? ALL}
            onValueChange={(value) => patch({ departmentId: value === ALL ? null : value })}
            options={departmentOptions}
          />
        </div>
      )}
      <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
        <legend className="mb-1.5 text-[13px] font-medium text-muted-foreground">
          Период создания
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <DateTimePicker
            value={filters.createdFrom}
            onChange={(createdFrom) => patch({ createdFrom })}
            withTime={false}
            placeholder="С"
          />
          <DateTimePicker
            value={filters.createdTo}
            onChange={(createdTo) => patch({ createdTo })}
            withTime={false}
            placeholder="По"
          />
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
        <legend className="mb-1.5 text-[13px] font-medium text-muted-foreground">
          Сумма к оплате
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <AmountInput
            value={filters.amountFrom}
            onChange={(amountFrom) => patch({ amountFrom })}
            placeholder="От"
            aria-label="Сумма от"
          />
          <AmountInput
            value={filters.amountTo}
            onChange={(amountTo) => patch({ amountTo })}
            placeholder="До"
            aria-label="Сумма до"
          />
        </div>
      </fieldset>
    </div>
  );
}

/** Фильтры, с которыми на страницу ведут другие разделы (аналитика). */
const LINK_KEYS = [
  'status',
  'createdFrom',
  'createdTo',
  'createdById',
  'departmentId',
  'counterpartyId',
] as const;

/** «ГГГГ-ММ-ДД» → полночь этого дня по Москве. */
function parseDay(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00+03:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export default function PaymentsPage() {
  const user = useCurrentUser();
  const view = usePaymentUi((state) => state.view);
  const setView = usePaymentUi((state) => state.setView);
  const { open: openPayment } = usePaymentCard();
  const [searchParams, setSearchParams] = useSearchParams();
  // Начальные фильтры читаются из адреса один раз, дальше ими управляет страница.
  const [initial] = useState(() => ({
    mode: (searchParams.get('status') === 'rejected' ? 'rejected' : 'active') as Mode,
    counterpartyId: searchParams.get('counterpartyId'),
    filters: {
      ...EMPTY_FILTERS,
      createdFrom: parseDay(searchParams.get('createdFrom')),
      createdTo: parseDay(searchParams.get('createdTo')),
      createdById: searchParams.get('createdById'),
      departmentId: searchParams.get('departmentId'),
    } satisfies PaymentFilters,
  }));
  const [filters, setFilters] = useState<PaymentFilters>(initial.filters);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [creating, setCreating] = useState(false);

  const patch = (next: Partial<PaymentFilters>) =>
    setFilters((current) => ({ ...current, ...next }));

  // Фильтры из ссылки применены — убираем их из адреса; ?request= остаётся как есть.
  useEffect(() => {
    setSearchParams(
      (current) => {
        if (!LINK_KEYS.some((key) => current.has(key))) return current;
        const next = new URLSearchParams(current);
        for (const key of LINK_KEYS) next.delete(key);
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  // Контрагент из ссылки: по id подтягиваем название для фильтра.
  const linkedCounterparty = useQuery({
    queryKey: counterpartyKeys.detail(initial.counterpartyId ?? ''),
    queryFn: () => counterpartiesApi.get(initial.counterpartyId ?? ''),
    enabled: initial.counterpartyId !== null,
    staleTime: Infinity,
  });
  const linked = linkedCounterparty.data;
  useEffect(() => {
    if (!linked) return;
    setFilters((current) => ({
      ...current,
      counterparty: {
        id: linked.id,
        name: linked.name,
        inn: linked.inn,
        archived: linked.archived,
      },
    }));
  }, [linked]);

  // Текстовые поля уходят на сервер с задержкой, остальные фильтры — сразу.
  const typed = useDebounce(
    JSON.stringify([filters.search, filters.amountFrom, filters.amountTo]),
    300,
  );
  const paramsKey = JSON.stringify([
    typed,
    filters.counterparty?.id,
    filters.createdById,
    filters.departmentId,
    filters.createdFrom?.getTime(),
    filters.createdTo?.getTime(),
    filters.payBefore,
  ]);
  const params = useMemo(
    () => {
      const [search, amountFrom, amountTo] = JSON.parse(typed) as [string, string, string];
      return toListParams({ ...filters, search, amountFrom, amountTo });
    },
    // Параметры пересчитываются только при реальной смене фильтров.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [paramsKey],
  );

  const summary = useQuery({
    queryKey: paymentKeys.summary(params),
    queryFn: () => paymentsApi.summary(params),
  });
  const rejectedCount = summary.data?.rejected.count ?? 0;

  const exportXlsx = useMutation({
    mutationFn: () =>
      paymentsApi.exportXlsx({
        ...params,
        status: mode === 'rejected' ? REJECTED.join(',') : PAYMENT_BOARD_STATUSES.join(','),
      }),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось выгрузить заявки')),
  });

  const panelCount = countPanelFilters(filters);
  const hasAnyFilter = panelCount > 0 || filters.search !== '' || filters.payBefore !== null;

  return (
    <>
      <PageHeader
        title="Оплата счетов"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              loading={exportXlsx.isPending}
              onClick={() => exportXlsx.mutate()}
            >
              <FileSpreadsheet aria-hidden />
              Excel
            </Button>
            <Button
              size="sm"
              className="border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25"
              onClick={() => setCreating(true)}
            >
              <Plus aria-hidden />
              Создать заявку
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <Input
            type="search"
            leftIcon={<Search aria-hidden />}
            placeholder="Номер, контрагент, ИНН, комментарий"
            aria-label="Поиск заявок"
            value={filters.search}
            onChange={(event) => patch({ search: event.target.value })}
          />
          <Popover>
            <Tooltip label="Фильтры">
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label={panelCount > 0 ? `Фильтры, выбрано: ${panelCount}` : 'Фильтры'}
                  className="relative shrink-0"
                >
                  <SlidersHorizontal />
                  {panelCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {panelCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent align="end" className="w-[min(92vw,520px)] p-4">
              <FiltersPanel filters={filters} patch={patch} isAdmin={user.role === 'admin'} />
              <div className="mt-4 flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={panelCount === 0}
                  onClick={() =>
                    patch({
                      counterparty: null,
                      createdById: null,
                      departmentId: null,
                      createdFrom: null,
                      createdTo: null,
                      amountFrom: '',
                      amountTo: '',
                    })
                  }
                >
                  Очистить
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div
            role="group"
            aria-label="Раздел"
            className="flex max-w-full gap-0.5 rounded-lg bg-fill/15 p-0.5"
          >
            <button
              type="button"
              aria-pressed={mode === 'active'}
              className={segmentClasses(mode === 'active')}
              onClick={() => setMode('active')}
            >
              В работе
            </button>
            <button
              type="button"
              aria-pressed={mode === 'rejected'}
              className={segmentClasses(mode === 'rejected')}
              onClick={() => setMode('rejected')}
            >
              Отклонённые
              <span
                className={cn(
                  'rounded-full px-1.5 text-[11px] tabular-nums',
                  rejectedCount > 0 ? 'bg-danger/20 text-danger-text' : 'bg-fill/20',
                )}
              >
                {rejectedCount}
              </span>
            </button>
          </div>

          <div role="group" aria-label="Оплатить" className="flex flex-wrap items-center gap-1">
            <span className="mr-0.5 text-[13px] text-muted-foreground">Оплатить:</span>
            {PAY_BEFORE_FILTERS.map((option) => {
              const active = filters.payBefore === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={active}
                  onClick={() => patch({ payBefore: active ? null : option })}
                  className={cn(
                    'h-8 rounded-full border px-3 text-[13px] font-medium transition',
                    active
                      ? PAY_BEFORE_TONE[option]
                      : 'border-transparent bg-fill/10 text-muted-foreground hover:bg-fill/20 hover:text-foreground',
                  )}
                >
                  {PAY_BEFORE_FILTER_LABELS[option]}
                </button>
              );
            })}
          </div>

          {hasAnyFilter && (
            <Button variant="ghost" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>
              <X aria-hidden />
              Сбросить
            </Button>
          )}

          {mode === 'active' && (
            <div
              role="group"
              aria-label="Вид"
              className="ml-auto flex gap-0.5 rounded-lg bg-fill/15 p-0.5"
            >
              {VIEWS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={view === option.value}
                  aria-label={option.label}
                  className={segmentClasses(view === option.value)}
                  onClick={() => setView(option.value)}
                >
                  <option.icon className="size-4" aria-hidden />
                  <span className="hidden sm:inline">{option.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {mode === 'rejected' ? (
        <PaymentsTable
          params={params}
          statuses={REJECTED}
          onOpen={openPayment}
          emptyTitle="Отклонённых заявок нет"
          emptyDescription={hasAnyFilter ? 'Попробуйте изменить фильтры.' : undefined}
        />
      ) : view === 'kanban' ? (
        <PaymentsKanban params={params} onOpen={openPayment} />
      ) : (
        <PaymentsTable
          params={params}
          statuses={PAYMENT_BOARD_STATUSES}
          onOpen={openPayment}
          emptyTitle={hasAnyFilter ? 'Ничего не нашли' : 'Заявок пока нет'}
          emptyDescription={
            hasAnyFilter
              ? 'Попробуйте изменить запрос или сбросить фильтры.'
              : 'Создайте первую заявку на оплату счёта.'
          }
        />
      )}

      <PaymentFormModal
        open={creating}
        onOpenChange={setCreating}
        onSaved={(saved) => openPayment(saved.id)}
      />
      <PaymentHosts />
    </>
  );
}
