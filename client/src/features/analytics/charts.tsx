import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChartNoAxesColumn } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  PAYMENT_STATUSES,
  shortName,
  type AnalyticsReport,
  type Currency,
  type PaymentStatus,
  type TaskPriority,
} from '@crm/shared';
import { GlassPanel } from '@/components/ui/glass';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/useMediaQuery';
import {
  formatAmount,
  formatCompact,
  formatDayFull,
  formatDayShort,
  formatHours,
  formatMonth,
  formatNumber,
} from './format';

/** Цвета графиков — только токены темы: при смене темы SVG перекрашивается сам. */
const token = (name: string) => `rgb(var(--${name}))`;
const COLOR = {
  accent: token('accent'),
  success: token('success'),
  warning: token('warning'),
  danger: token('danger'),
  purple: token('event-purple'),
  teal: token('event-teal'),
  axis: token('muted-foreground'),
  grid: 'rgb(var(--border) / 0.14)',
  cursor: 'rgb(var(--fill) / 0.12)',
};

const PAYMENT_STATUS_COLOR: Record<PaymentStatus, string> = {
  approval: COLOR.warning,
  payment: COLOR.accent,
  done: COLOR.success,
  rejected: COLOR.danger,
};
/** Короткие подписи статусов для легенды. */
const PAYMENT_STATUS_SHORT: Record<PaymentStatus, string> = {
  approval: 'На утверждении',
  payment: 'На оплате',
  done: 'Оплачено',
  rejected: 'Отклонено',
};

const TICK = { fill: COLOR.axis, fontSize: 12 };
const BAR_RADIUS_RIGHT: [number, number, number, number] = [0, 6, 6, 0];
const BAR_RADIUS_TOP: [number, number, number, number] = [6, 6, 0, 0];
const ROW_HEIGHT = 34;

// ───── Карточка графика ─────

interface AltTable {
  head: string[];
  rows: (string | number)[][];
}

interface ChartCardProps {
  title: string;
  description?: string;
  loading: boolean;
  empty: boolean;
  emptyText: string;
  /** Текстовая альтернатива графику для экранных дикторов. */
  table: AltTable;
  link?: { to: string; label: string };
  height?: number;
  className?: string;
  children: ReactElement;
}

export function ChartCard({
  title,
  description,
  loading,
  empty,
  emptyText,
  table,
  link,
  height = 260,
  className,
  children,
}: ChartCardProps) {
  return (
    <GlassPanel className={`flex min-w-0 flex-col p-4 sm:p-5 ${className ?? ''}`}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {description && <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>}
      <div className="mt-4 min-w-0 flex-1">
        {loading ? (
          <Skeleton className="w-full" style={{ height }} />
        ) : empty ? (
          <div
            className="flex flex-col items-center justify-center gap-2 px-4 text-center"
            style={{ minHeight: Math.min(height, 180) }}
          >
            <ChartNoAxesColumn
              className="size-7 text-subtle-foreground"
              strokeWidth={1.75}
              aria-hidden
            />
            <p className="text-sm text-muted-foreground">{emptyText}</p>
          </div>
        ) : (
          <>
            <div style={{ height }} aria-hidden>
              <ResponsiveContainer width="100%" height="100%">
                {children}
              </ResponsiveContainer>
            </div>
            <div className="sr-only">
              <table>
                <caption>{title}</caption>
                <thead>
                  <tr>
                    {table.head.map((cell) => (
                      <th key={cell} scope="col">
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((row, index) => (
                    <tr key={index}>
                      {row.map((cell, cellIndex) =>
                        cellIndex === 0 ? (
                          <th key={cellIndex} scope="row">
                            {cell}
                          </th>
                        ) : (
                          <td key={cellIndex}>{cell}</td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {link && (
        <Link
          to={link.to}
          className="mt-3 inline-flex items-center gap-1 self-start rounded-md text-[13px] font-medium text-accent-text hover:underline"
        >
          {link.label}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </GlassPanel>
  );
}

// ───── Подсказка и легенда в стиле приложения ─────

interface TooltipEntry {
  name?: string | number;
  value?: number | string | (number | string)[];
  color?: string;
  dataKey?: string | number;
}

interface ChartTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: TooltipEntry[];
  formatLabel?: (label: string) => string;
  formatValue?: (value: number) => string;
  withTotal?: boolean;
}

function ChartTooltip({
  active,
  label,
  payload,
  formatLabel,
  formatValue = formatNumber,
  withTotal,
}: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const entries = payload.filter((entry) => typeof entry.value === 'number');
  const total = entries.reduce((sum, entry) => sum + Number(entry.value), 0);
  const title = label === undefined ? '' : String(label);
  return (
    <div className="glass-strong max-w-[240px] rounded-xl px-3 py-2 text-[13px] shadow-glass">
      {title && <p className="mb-1 font-semibold">{formatLabel ? formatLabel(title) : title}</p>}
      <ul className="flex flex-col gap-0.5">
        {entries.map((entry) => (
          <li key={String(entry.dataKey)} className="flex items-center gap-2">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{entry.name}</span>
            <span className="font-medium tabular-nums">{formatValue(Number(entry.value))}</span>
          </li>
        ))}
      </ul>
      {withTotal && entries.length > 1 && (
        <p className="mt-1 flex justify-between gap-3 border-t border-border/15 pt-1">
          <span className="text-muted-foreground">Всего</span>
          <span className="font-medium tabular-nums">{formatValue(total)}</span>
        </p>
      )}
    </div>
  );
}

interface LegendEntry {
  value?: string | number;
  color?: string;
}

function ChartLegend({ payload }: { payload?: LegendEntry[] }) {
  return (
    <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
      {(payload ?? []).map((entry) => (
        <li key={String(entry.value)} className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: entry.color }} />
          {entry.value}
        </li>
      ))}
    </ul>
  );
}

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Общие настройки осей горизонтальных столбцов «по людям». */
function useCategoryAxis() {
  const mobile = useIsMobile();
  return { width: mobile ? 92 : 132, max: mobile ? 12 : 18 };
}

const rowsHeight = (count: number, extra = 40) => Math.max(140, count * ROW_HEIGHT + extra);

interface CommonProps {
  report: AnalyticsReport | undefined;
  loading: boolean;
  link?: { to: string; label: string };
}

// ───── Задачи ─────

export function TasksByDayChart({ report, loading, link }: CommonProps) {
  const data = report?.tasksByDay ?? [];
  const empty = data.every((day) => day.created === 0 && day.completed === 0);
  return (
    <ChartCard
      title="Создано и завершено задач"
      description="По дням периода"
      loading={loading}
      empty={empty}
      emptyText="За период задачи не создавались и не завершались"
      link={link}
      className="lg:col-span-2"
      table={{
        head: ['День', 'Создано', 'Завершено'],
        rows: data
          .filter((day) => day.created > 0 || day.completed > 0)
          .map((day) => [formatDayFull(day.date), day.created, day.completed]),
      }}
    >
      <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
        <CartesianGrid stroke={COLOR.grid} vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={formatDayShort}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          minTickGap={28}
        />
        <YAxis allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
        <Tooltip
          cursor={{ stroke: COLOR.axis, strokeOpacity: 0.3 }}
          content={<ChartTooltip formatLabel={formatDayFull} />}
        />
        <Legend content={<ChartLegend />} />
        <Line
          type="monotone"
          dataKey="created"
          name="Создано"
          stroke={COLOR.accent}
          strokeWidth={2}
          dot={data.length <= 31 ? { r: 2.5, fill: COLOR.accent, strokeWidth: 0 } : false}
          activeDot={{ r: 4 }}
        />
        <Line
          type="monotone"
          dataKey="completed"
          name="Завершено"
          stroke={COLOR.success}
          strokeWidth={2}
          dot={data.length <= 31 ? { r: 2.5, fill: COLOR.success, strokeWidth: 0 } : false}
          activeDot={{ r: 4 }}
        />
      </LineChart>
    </ChartCard>
  );
}

export function CompletionByAssigneeChart({ report, loading, link }: CommonProps) {
  const axis = useCategoryAxis();
  const data = (report?.completionByAssignee ?? []).map((row) => ({
    name: shortName(row.user),
    onTime: row.onTime,
    late: row.late,
  }));
  return (
    <ChartCard
      title="Выполнение по исполнителям"
      description="Завершённые за период: в срок и с просрочкой"
      loading={loading}
      empty={data.length === 0}
      emptyText="За период никто не завершал задачи"
      link={link}
      height={rowsHeight(data.length, 64)}
      table={{
        head: ['Исполнитель', 'В срок', 'С просрочкой'],
        rows: data.map((row) => [row.name, row.onTime, row.late]),
      }}
    >
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={COLOR.grid} horizontal={false} />
        <XAxis type="number" allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
        <YAxis
          type="category"
          dataKey="name"
          width={axis.width}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickFormatter={(name: string) => truncate(name, axis.max)}
        />
        <Tooltip cursor={{ fill: COLOR.cursor }} content={<ChartTooltip withTotal />} />
        <Legend content={<ChartLegend />} />
        <Bar dataKey="onTime" name="В срок" stackId="done" fill={COLOR.success} barSize={16} />
        <Bar
          dataKey="late"
          name="С просрочкой"
          stackId="done"
          fill={COLOR.danger}
          barSize={16}
          radius={BAR_RADIUS_RIGHT}
        />
      </BarChart>
    </ChartCard>
  );
}

interface UserBarsProps extends CommonProps {
  title: string;
  description: string;
  emptyText: string;
  valueHead: string;
  seriesName: string;
  rows: { name: string; value: number }[];
  color: string;
  formatValue?: (value: number) => string;
  allowDecimals?: boolean;
}

function UserBarsChart({
  title,
  description,
  emptyText,
  valueHead,
  seriesName,
  rows,
  color,
  formatValue,
  allowDecimals = false,
  loading,
  link,
}: UserBarsProps) {
  const axis = useCategoryAxis();
  return (
    <ChartCard
      title={title}
      description={description}
      loading={loading}
      empty={rows.length === 0}
      emptyText={emptyText}
      link={link}
      height={rowsHeight(rows.length)}
      table={{
        head: ['Сотрудник', valueHead],
        rows: rows.map((row) => [row.name, formatValue ? formatValue(row.value) : row.value]),
      }}
    >
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={COLOR.grid} horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={allowDecimals}
          tickFormatter={formatNumber}
          tick={TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={axis.width}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickFormatter={(name: string) => truncate(name, axis.max)}
        />
        <Tooltip
          cursor={{ fill: COLOR.cursor }}
          content={<ChartTooltip formatValue={formatValue} />}
        />
        <Bar
          dataKey="value"
          name={seriesName}
          fill={color}
          barSize={16}
          radius={BAR_RADIUS_RIGHT}
        />
      </BarChart>
    </ChartCard>
  );
}

export function OverdueByUserChart({ report, loading, link }: CommonProps) {
  return (
    <UserBarsChart
      report={report}
      loading={loading}
      link={link}
      title="Просроченные задачи по сотрудникам"
      description="На текущий момент, от периода не зависит"
      emptyText="Просроченных задач нет"
      valueHead="Просрочено"
      seriesName="Просрочено"
      color={COLOR.danger}
      rows={(report?.overdueByUser ?? []).map((row) => ({
        name: shortName(row.user),
        value: row.count,
      }))}
    />
  );
}

export function TimeByUserChart({ report, loading, link }: CommonProps) {
  return (
    <UserBarsChart
      report={report}
      loading={loading}
      link={link}
      title="Затраченное время по сотрудникам"
      description="Учтённое за период, часы"
      emptyText="За период время не учитывалось"
      valueHead="Часы"
      seriesName="Учтено"
      color={COLOR.purple}
      formatValue={formatHours}
      allowDecimals
      rows={(report?.timeByUser ?? []).map((row) => ({
        name: shortName(row.user),
        value: row.hours,
      }))}
    />
  );
}

interface PriorityChartProps extends CommonProps {
  labels: Record<TaskPriority, string>;
}

export function ByPriorityChart({ report, loading, link, labels }: PriorityChartProps) {
  const data = (report?.byPriority ?? []).map((row) => ({
    priority: row.priority,
    name: labels[row.priority],
    count: row.count,
  }));
  return (
    <ChartCard
      title="Задачи по важности"
      description="Созданные за период"
      loading={loading}
      empty={data.every((row) => row.count === 0)}
      emptyText="За период задачи не создавались"
      link={link}
      height={220}
      table={{ head: ['Важность', 'Задач'], rows: data.map((row) => [row.name, row.count]) }}
    >
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
        <CartesianGrid stroke={COLOR.grid} vertical={false} />
        <XAxis dataKey="name" tick={TICK} tickLine={false} axisLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
        <Tooltip cursor={{ fill: COLOR.cursor }} content={<ChartTooltip />} />
        <Bar dataKey="count" name="Задач" maxBarSize={56} radius={BAR_RADIUS_TOP}>
          {data.map((row) => (
            <Cell key={row.priority} fill={token(`priority-${row.priority}`)} />
          ))}
        </Bar>
      </BarChart>
    </ChartCard>
  );
}

// ───── Платежи ─────

interface PaymentChartProps extends CommonProps {
  currency: Currency;
}

export function PaymentsByMonthChart({ report, loading, link, currency }: PaymentChartProps) {
  const data = report?.paymentsByMonth ?? [];
  const statuses = PAYMENT_STATUSES.filter((status) => data.some((row) => row[status] > 0));
  const money = (value: number) => formatAmount(value, currency);
  return (
    <ChartCard
      title="Сумма заявок по месяцам"
      description="Заявки, созданные за период, по текущим статусам"
      loading={loading}
      empty={statuses.length === 0}
      emptyText="За период заявок в этой валюте нет"
      link={link}
      className="lg:col-span-2"
      table={{
        head: ['Месяц', ...statuses.map((status) => PAYMENT_STATUS_SHORT[status])],
        rows: data.map((row) => [
          formatMonth(row.month),
          ...statuses.map((status) => money(row[status])),
        ]),
      }}
    >
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2}>
        <CartesianGrid stroke={COLOR.grid} vertical={false} />
        <XAxis
          dataKey="month"
          tickFormatter={formatMonth}
          tick={TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          width={52}
          tickFormatter={formatCompact}
          tick={TICK}
          tickLine={false}
          axisLine={false}
        />
        <Tooltip
          cursor={{ fill: COLOR.cursor }}
          content={<ChartTooltip formatLabel={formatMonth} formatValue={money} withTotal />}
        />
        <Legend content={<ChartLegend />} />
        {statuses.map((status) => (
          <Bar
            key={status}
            dataKey={status}
            name={PAYMENT_STATUS_SHORT[status]}
            fill={PAYMENT_STATUS_COLOR[status]}
            maxBarSize={28}
            radius={BAR_RADIUS_TOP}
          />
        ))}
      </BarChart>
    </ChartCard>
  );
}

export function TopCounterpartiesChart({ report, loading, link, currency }: PaymentChartProps) {
  const axis = useCategoryAxis();
  const data = (report?.topCounterparties ?? []).map((row) => ({
    name: row.name,
    total: row.total,
  }));
  const money = (value: number) => formatAmount(value, currency);
  return (
    <ChartCard
      title="Топ-10 контрагентов"
      description="По сумме оплаченных за период заявок"
      loading={loading}
      empty={data.length === 0}
      emptyText="За период оплаченных заявок в этой валюте нет"
      link={link}
      height={rowsHeight(data.length)}
      className="lg:col-span-2"
      table={{
        head: ['Контрагент', 'Оплачено'],
        rows: data.map((row) => [row.name, money(row.total)]),
      }}
    >
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={COLOR.grid} horizontal={false} />
        <XAxis
          type="number"
          tickFormatter={formatCompact}
          tick={TICK}
          tickLine={false}
          axisLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={axis.width}
          tick={TICK}
          tickLine={false}
          axisLine={false}
          tickFormatter={(name: string) => truncate(name, axis.max)}
        />
        <Tooltip cursor={{ fill: COLOR.cursor }} content={<ChartTooltip formatValue={money} />} />
        <Bar
          dataKey="total"
          name="Оплачено"
          fill={COLOR.teal}
          barSize={16}
          radius={BAR_RADIUS_RIGHT}
        />
      </BarChart>
    </ChartCard>
  );
}
