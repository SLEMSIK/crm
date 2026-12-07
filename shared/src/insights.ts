import { z } from 'zod';
import type { EventOccurrenceDto } from './calendar';
import { CURRENCIES, type Currency, type CurrencyTotals, type PaymentStatus } from './payments';
import { idSchema } from './schemas';
import type { TaskPriority, TaskStatus } from './tasks';
import type { IsoDate, NotificationDto, UserBrief } from './types';

// ───── Дашборд ─────

export interface DashboardTask {
  id: string;
  title: string;
  deadline: IsoDate | null;
  priority: TaskPriority;
  status: TaskStatus;
  creator: UserBrief;
  /**
   * Статусы, которые нужно последовательно выставить (POST /tasks/:id/status { status }),
   * чтобы завершить задачу галочкой. Пусто — пользователю завершение недоступно.
   * Последний статус — review (уйдёт на проверку) или done.
   */
  completeSteps: TaskStatus[];
}

export interface DashboardPayment {
  id: string;
  number: string;
  counterpartyName: string;
  total: number;
  currency: Currency;
  status: PaymentStatus;
  payBefore: IsoDate | null;
  createdBy: UserBrief;
}

export interface DashboardList<T> {
  /** Всего подходящих записей (в items — не больше 10). */
  total: number;
  items: T[];
}

export interface DashboardDto {
  /** Мои задачи (я исполнитель) со сроком сегодня, не завершённые. */
  today: DashboardList<DashboardTask>;
  /** Мои просроченные задачи. */
  overdue: DashboardList<DashboardTask>;
  /** Задачи «На проверке», где я постановщик. */
  review: DashboardList<DashboardTask>;
  /** Заявки, ждущие моего действия (для сотрудника — его заявки в работе). */
  payments: DashboardList<DashboardPayment>;
  /** События сегодня и завтра, по времени начала. */
  events: EventOccurrenceDto[];
  /** Последние 10 упоминаний и уведомлений о комментариях. */
  mentions: NotificationDto[];
  /** Учтённое время за текущую неделю, пн–вс. */
  weekTime: { date: string; minutes: number }[];
}

// ───── Аналитика ─────

export const ANALYTICS_PERIODS = ['week', 'month', 'quarter', 'year', 'custom'] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];
export const ANALYTICS_PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  week: 'Неделя',
  month: 'Месяц',
  quarter: 'Квартал',
  year: 'Год',
  custom: 'Свой период',
};
/** Длина периода в днях, считая сегодня. */
export const ANALYTICS_PERIOD_DAYS: Record<Exclude<AnalyticsPeriod, 'custom'>, number> = {
  week: 7,
  month: 30,
  quarter: 90,
  year: 365,
};
export const ANALYTICS_MAX_RANGE_DAYS = 731;

const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

export const analyticsQuerySchema = z
  .object({
    period: z.enum(ANALYTICS_PERIODS).default('month'),
    /** Для period = custom: первый и последний день (включительно), по Москве. */
    from: dayString.optional(),
    to: dayString.optional(),
    /** Только admin; менеджеру всегда подставляется его отдел. */
    departmentId: idSchema.optional(),
    /** Сотруднику всегда подставляется он сам; менеджер — только из своего отдела. */
    userId: idSchema.optional(),
    /** Валюта графиков платежей. По умолчанию — первая, в которой есть заявки. */
    currency: z.enum(CURRENCIES).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.period !== 'custom') return;
    if (!value.from) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Укажите начало' });
    if (!value.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Укажите конец' });
    if (value.from && value.to && value.from > value.to) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Конец раньше начала' });
    }
  });
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
export interface AnalyticsParams {
  period?: AnalyticsPeriod;
  from?: string;
  to?: string;
  departmentId?: string;
  userId?: string;
  currency?: Currency;
}

export interface AnalyticsKpi {
  tasksCreated: number;
  tasksCompleted: number;
  /** Доля завершённых в срок, %; null — завершённых нет. */
  onTimePercent: number | null;
  /** Просрочено на текущий момент (от периода не зависит). */
  overdueNow: number;
  /** Среднее время от создания до завершения, часы. */
  avgCompletionHours: number | null;
  trackedHours: number;
  paymentsCreated: number;
  /** Оплачено за период, по валютам. */
  paidTotals: CurrencyTotals;
  paidCount: number;
  /** Среднее время от создания заявки до оплаты, часы. */
  avgPaymentHours: number | null;
  /** Доля отклонённых среди созданных за период, %. */
  rejectedPercent: number | null;
}

export interface AnalyticsReport {
  /** Первый и последний день периода (включительно), ГГГГ-ММ-ДД по Москве. */
  range: { from: string; to: string };
  /** Что реально применено с учётом прав. */
  scope: {
    departmentId: string | null;
    departmentName: string | null;
    user: UserBrief | null;
    /** Может ли пользователь менять отдел / сотрудника. */
    canPickDepartment: boolean;
    canPickUser: boolean;
  };
  kpi: AnalyticsKpi;
  /** По дням периода, без пропусков. */
  tasksByDay: { date: string; created: number; completed: number }[];
  /** Завершённые за период по исполнителям, топ-15 по количеству. */
  completionByAssignee: { user: UserBrief; onTime: number; late: number }[];
  /** Просроченные сейчас по исполнителям, топ-15. */
  overdueByUser: { user: UserBrief; count: number }[];
  /** Созданные за период по важности. */
  byPriority: { priority: TaskPriority; count: number }[];
  /** Учтённое за период время по сотрудникам, топ-15. */
  timeByUser: { user: UserBrief; hours: number }[];
  /** Валюта графиков платежей и валюты, в которых есть заявки за период. */
  currency: Currency;
  currencies: Currency[];
  /** Заявки, созданные за период: сумма по месяцам создания и текущим статусам. */
  paymentsByMonth: ({ month: string } & Record<PaymentStatus, number>)[];
  /** Топ-10 контрагентов по сумме оплаченных за период заявок. */
  topCounterparties: { counterpartyId: string | null; name: string; total: number }[];
}
