import { useCallback, useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { toast } from 'sonner';
import {
  ANALYTICS_PERIODS,
  ANALYTICS_PERIOD_DAYS,
  ANALYTICS_PERIOD_LABELS,
  CURRENCIES,
  CURRENCY_SYMBOLS,
  type AnalyticsParams,
  type AnalyticsPeriod,
  type AnalyticsReport,
  type Currency,
  type CurrencyTotals,
} from '@crm/shared';
import { departmentsApi } from '@/api';
import { analyticsApi, analyticsKeys } from '@/api/insights';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { PageHeader } from '@/components/common/page-header';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { GlassPanel } from '@/components/ui/glass';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ByPriorityChart,
  CompletionByAssigneeChart,
  OverdueByUserChart,
  PaymentsByMonthChart,
  TasksByDayChart,
  TimeByUserChart,
  TopCounterpartiesChart,
} from '@/features/analytics/charts';
import {
  formatAmount,
  formatDayFull,
  formatDuration,
  formatHours,
  formatNumber,
  formatPercent,
  fromDayString,
  toDayString,
} from '@/features/analytics/format';
import { DEFAULT_FILTERS, serializeFilters, type TaskFilters } from '@/features/tasks/filters';
import { usePriorityLabels } from '@/hooks/useSettings';
import { downloadBlob } from '@/lib/download';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';

const ALL = 'all';
const DAY_MS = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const PERIOD_OPTIONS = ANALYTICS_PERIODS.map((period) => ({
  value: period,
  label: ANALYTICS_PERIOD_LABELS[period],
}));

/** Фильтры страницы живут в адресной строке — отчётом можно поделиться ссылкой. */
function parseParams(search: URLSearchParams): AnalyticsParams {
  const period = search.get('period');
  const currency = search.get('currency');
  const day = (value: string | null) => (value && DAY_PATTERN.test(value) ? value : undefined);
  return {
    period: ANALYTICS_PERIODS.includes(period as AnalyticsPeriod)
      ? (period as AnalyticsPeriod)
      : 'month',
    from: day(search.get('from')),
    to: day(search.get('to')),
    departmentId: search.get('departmentId') ?? undefined,
    userId: search.get('userId') ?? undefined,
    currency: CURRENCIES.includes(currency as Currency) ? (currency as Currency) : undefined,
  };
}

function Kpi({ label, value, hint, tone }: KpiProps) {
  return (
    <GlassPanel tone="subtle" className="flex min-w-0 flex-col gap-1 p-3.5 sm:p-4">
      <dt className="text-[13px] leading-tight text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'break-words text-xl font-semibold tabular-nums sm:text-2xl',
          tone === 'danger' && 'text-danger-text',
        )}
      >
        {value}
      </dd>
      {hint && <dd className="text-xs text-subtle-foreground">{hint}</dd>}
    </GlassPanel>
  );
}

/** Оплаченные суммы: каждая валюта отдельной строкой. */
function PaidTotals({ totals }: { totals: CurrencyTotals | undefined }) {
  const lines = CURRENCIES.flatMap((currency) => {
    const amount = totals?.[currency];
    return amount ? [{ currency, text: formatAmount(amount, currency) }] : [];
  });
  if (lines.length === 0) return <>—</>;
  return (
    <>
      {lines.map((line) => (
        <span key={line.currency} className="block whitespace-nowrap">
          {line.text}
        </span>
      ))}
    </>
  );
}

interface KpiProps {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'danger';
}

function KpiGroup({
  title,
  loading,
  count,
  children,
}: {
  title: string;
  loading: boolean;
  count: number;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mb-4">
      <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-subtle-foreground">
        {title}
      </h2>
      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" aria-hidden>
          {Array.from({ length: count }, (_, index) => (
            <Skeleton key={index} className="h-[84px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">{children}</dl>
      )}
    </section>
  );
}

const toQuery = (params: Record<string, string>) => {
  const query = new URLSearchParams(params).toString();
  return query ? `?${query}` : '';
};

/** Ссылки «Показать задачи / заявки» с теми же фильтрами, что и отчёт. */
function buildLinks(report: AnalyticsReport | undefined) {
  const scope: Partial<TaskFilters> = {
    assigneeId: report?.scope.user?.id ?? null,
    departmentId: report?.scope.departmentId ?? null,
  };
  const tasks = (extra: Partial<TaskFilters>) => ({
    to: `/tasks${toQuery(serializeFilters({ ...DEFAULT_FILTERS, ...scope, ...extra }))}`,
    label: 'Показать задачи',
  });
  const created: Partial<TaskFilters> = report
    ? {
        createdFrom: `${report.range.from}T00:00:00+03:00`,
        createdTo: `${report.range.to}T23:59:59+03:00`,
      }
    : {};
  const completed: Partial<TaskFilters> = report
    ? {
        completedFrom: `${report.range.from}T00:00:00+03:00`,
        completedTo: `${report.range.to}T23:59:59+03:00`,
      }
    : {};
  const paymentParams: Record<string, string> = {};
  if (report) {
    paymentParams.createdFrom = report.range.from;
    paymentParams.createdTo = report.range.to;
    if (report.scope.user) paymentParams.createdById = report.scope.user.id;
    if (report.scope.departmentId) paymentParams.departmentId = report.scope.departmentId;
  }
  return {
    allTasks: tasks({ statusGroup: 'all', ...created }),
    doneTasks: tasks({ statusGroup: 'done', ...completed }),
    overdueTasks: tasks({ overdue: true }),
    payments: { to: `/payments${toQuery(paymentParams)}`, label: 'Показать заявки' },
  };
}

export default function AnalyticsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseParams(searchParams), [searchParams]);
  const period = params.period ?? 'month';
  const priorityLabels = usePriorityLabels();

  const update = useCallback(
    (changes: Record<string, string | null>) =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null || value === '') next.delete(key);
            else next.set(key, value);
          }
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  // Свой период запрашивается, только когда выбраны обе даты в правильном порядке.
  const customReady =
    period !== 'custom' || Boolean(params.from && params.to && params.from <= params.to);
  const request: AnalyticsParams =
    period === 'custom' ? params : { ...params, from: undefined, to: undefined };

  const reportQuery = useQuery({
    queryKey: analyticsKeys.report(request),
    queryFn: () => analyticsApi.report(request),
    enabled: customReady,
    placeholderData: keepPreviousData,
  });
  const report = reportQuery.data;
  const loading = !report;
  const scope = report?.scope;

  const departments = useQuery({
    queryKey: queryKeys.departments,
    queryFn: departmentsApi.list,
    enabled: scope?.canPickDepartment === true,
  });
  const departmentOptions = [
    { value: ALL, label: 'Все отделы' },
    ...(departments.data ?? []).map((department) => ({
      value: department.id,
      label: department.name,
    })),
  ];

  const exportXlsx = useMutation({
    mutationFn: () => analyticsApi.exportXlsx(request),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось выгрузить отчёт')),
  });

  const changePeriod = (value: string) => {
    if (value !== 'custom') {
      update({ period: value === 'month' ? null : value, from: null, to: null });
      return;
    }
    // Свой период стартует с того же диапазона, что сейчас на экране.
    const to = report?.range.to ?? toDayString(new Date());
    const from =
      report?.range.from ??
      toDayString(new Date(Date.now() - (ANALYTICS_PERIOD_DAYS.month - 1) * DAY_MS));
    update({ period: 'custom', from, to });
  };

  const links = buildLinks(report);
  const currency = report?.currency ?? 'RUB';
  const kpi = report?.kpi;
  const rangeLabel = report
    ? `${formatDayFull(report.range.from)} — ${formatDayFull(report.range.to)}`
    : undefined;
  const scopeLabel = scope?.user
    ? undefined
    : scope && !scope.canPickDepartment && scope.departmentName
      ? `Отдел: ${scope.departmentName}`
      : undefined;

  return (
    <>
      <PageHeader
        title="Аналитика"
        description={[rangeLabel, scopeLabel].filter(Boolean).join(' · ') || undefined}
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={exportXlsx.isPending}
            disabled={!customReady}
            onClick={() => exportXlsx.mutate()}
          >
            <FileSpreadsheet aria-hidden />
            Excel
          </Button>
        }
      />

      <GlassPanel className="mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor="analytics-period">Период</Label>
          <SimpleSelect
            id="analytics-period"
            value={period}
            onValueChange={changePeriod}
            options={PERIOD_OPTIONS}
          />
        </div>
        {period === 'custom' && (
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-[13px] font-medium text-muted-foreground">Даты</legend>
            <div className="grid grid-cols-2 gap-2">
              <DateTimePicker
                value={fromDayString(params.from)}
                onChange={(date) => update({ from: date ? toDayString(date) : null })}
                withTime={false}
                placeholder="С"
              />
              <DateTimePicker
                value={fromDayString(params.to)}
                onChange={(date) => update({ to: date ? toDayString(date) : null })}
                withTime={false}
                placeholder="По"
              />
            </div>
            {!customReady && (
              <p className="text-xs text-danger-text" role="alert">
                {params.from && params.to ? 'Конец раньше начала' : 'Укажите обе даты'}
              </p>
            )}
          </fieldset>
        )}
        {scope?.canPickDepartment && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="analytics-department">Отдел</Label>
            <SimpleSelect
              id="analytics-department"
              value={params.departmentId ?? ALL}
              onValueChange={(value) =>
                update({ departmentId: value === ALL ? null : value, userId: null })
              }
              options={departmentOptions}
            />
          </div>
        )}
        {scope?.canPickUser && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="analytics-user">Сотрудник</Label>
            <UserSelect
              id="analytics-user"
              value={params.userId ?? null}
              onChange={(userId) => update({ userId })}
              departmentId={scope.departmentId ?? undefined}
              placeholder="Все сотрудники"
              clearable
            />
          </div>
        )}
        {report && report.currencies.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="analytics-currency">Валюта графиков платежей</Label>
            <SimpleSelect
              id="analytics-currency"
              value={report.currency}
              onValueChange={(value) => update({ currency: value })}
              options={report.currencies.map((item) => ({
                value: item,
                label: `${item} (${CURRENCY_SYMBOLS[item]})`,
              }))}
            />
          </div>
        )}
      </GlassPanel>

      {reportQuery.isError && (
        <GlassPanel className="mb-4 p-4 text-sm text-danger-text" role="alert">
          {getErrorMessage(reportQuery.error, 'Не удалось построить отчёт')}{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => void reportQuery.refetch()}
          >
            Повторить
          </button>
        </GlassPanel>
      )}

      <div
        className={cn('transition-opacity', reportQuery.isPlaceholderData && 'opacity-60')}
        aria-busy={reportQuery.isFetching}
      >
        <KpiGroup title="Задачи" loading={loading} count={6}>
          <Kpi label="Создано задач" value={formatNumber(kpi?.tasksCreated ?? 0)} />
          <Kpi label="Завершено" value={formatNumber(kpi?.tasksCompleted ?? 0)} />
          <Kpi label="В срок" value={formatPercent(kpi?.onTimePercent ?? null)} />
          <Kpi
            label="Просрочено сейчас"
            value={formatNumber(kpi?.overdueNow ?? 0)}
            tone={kpi && kpi.overdueNow > 0 ? 'danger' : undefined}
          />
          <Kpi
            label="Среднее время выполнения"
            value={formatDuration(kpi?.avgCompletionHours ?? null)}
          />
          <Kpi label="Затрачено времени" value={formatHours(kpi?.trackedHours ?? 0)} />
        </KpiGroup>

        <KpiGroup title="Платежи" loading={loading} count={4}>
          <Kpi label="Создано заявок" value={formatNumber(kpi?.paymentsCreated ?? 0)} />
          <Kpi
            label="Оплачено"
            value={<PaidTotals totals={kpi?.paidTotals} />}
            hint={kpi && kpi.paidCount > 0 ? `Заявок: ${kpi.paidCount}` : undefined}
          />
          <Kpi
            label="От создания до оплаты"
            value={formatDuration(kpi?.avgPaymentHours ?? null)}
            hint="В среднем"
          />
          <Kpi label="Отклонено" value={formatPercent(kpi?.rejectedPercent ?? null)} />
        </KpiGroup>

        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <TasksByDayChart report={report} loading={loading} link={links.allTasks} />
          <CompletionByAssigneeChart report={report} loading={loading} link={links.doneTasks} />
          <OverdueByUserChart report={report} loading={loading} link={links.overdueTasks} />
          <ByPriorityChart
            report={report}
            loading={loading}
            link={links.allTasks}
            labels={priorityLabels}
          />
          <TimeByUserChart report={report} loading={loading} link={links.allTasks} />
          <PaymentsByMonthChart
            report={report}
            loading={loading}
            link={links.payments}
            currency={currency}
          />
          <TopCounterpartiesChart
            report={report}
            loading={loading}
            link={links.payments}
            currency={currency}
          />
        </div>
      </div>
    </>
  );
}
