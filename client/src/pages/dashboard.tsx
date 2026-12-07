import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlarmClock,
  AtSign,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  Clock3,
  PartyPopper,
  Plus,
  Receipt,
  SquareCheckBig,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  EVENT_RESPONSE_LABELS,
  WEEKDAY_SHORT_LABELS,
  formatMoney,
  type DashboardDto,
  type DashboardPayment,
  type DashboardTask,
  type EventOccurrenceDto,
  type NotificationDto,
} from '@crm/shared';
import { dashboardApi, dashboardKeys } from '@/api/insights';
import { tasksApi, taskKeys } from '@/api/tasks';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { GlassPanel } from '@/components/ui/glass';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { EventFormModal, type EventFormState } from '@/features/calendar/event-form-modal';
import { NotificationItem } from '@/features/notifications/notification-list';
import { useNotificationActions } from '@/features/notifications/use-notifications';
import { PayBeforeChip, PaymentStatusBadge } from '@/features/payments/payment-bits';
import { PaymentFormModal } from '@/features/payments/payment-form-modal';
import { DeadlineChip, PriorityBadge } from '@/features/tasks/task-bits';
import { useTaskUi } from '@/features/tasks/task-ui-store';
import { useCurrentUser } from '@/hooks/useAuth';
import { formatDate, formatTime, fromMoscow, toMoscow } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';

const WEEKDAYS = [
  'воскресенье',
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
];
const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];
const DAY_MS = 86_400_000;

function todayLabel(): string {
  const clock = toMoscow(new Date());
  const weekday = new Date(Date.UTC(clock.year, clock.month, clock.day)).getUTCDay();
  return `Сегодня ${WEEKDAYS[weekday]}, ${clock.day} ${MONTHS[clock.month]}`;
}

function greeting(): string {
  const { hours } = toMoscow(new Date());
  if (hours < 5) return 'Доброй ночи';
  if (hours < 12) return 'Доброе утро';
  if (hours < 18) return 'Добрый день';
  return 'Добрый вечер';
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Полночь сегодняшнего дня по Москве. */
function todayStart(): Date {
  return fromMoscow({ ...toMoscow(new Date()), hours: 0, minutes: 0 });
}

/** «2 ч 30 мин», «45 мин», «0 мин». */
function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} мин`;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

// ───── Каркас виджета ─────

interface WidgetProps {
  title: string;
  icon: LucideIcon;
  /** Число рядом с заголовком. */
  count?: number;
  tone?: 'default' | 'danger';
  /** Ссылка «Все (N)» в раздел. */
  allTo?: string;
  allCount?: number;
  className?: string;
  children: ReactNode;
}

function Widget({
  title,
  icon: Icon,
  count,
  tone = 'default',
  allTo,
  allCount,
  className,
  children,
}: WidgetProps) {
  const danger = tone === 'danger' && (count ?? 0) > 0;
  return (
    <GlassPanel
      className={cn(
        'flex min-w-0 flex-col p-4 sm:p-5',
        danger && 'ring-1 ring-danger/35',
        className,
      )}
    >
      <div className="mb-3 flex items-center gap-2.5">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-[10px]',
            danger ? 'bg-danger/15 text-danger-text' : 'bg-accent/12 text-accent-text',
          )}
        >
          <Icon className="size-[17px]" aria-hidden />
        </span>
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h2>
        {count !== undefined && count > 0 && (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
              danger ? 'bg-danger/15 text-danger-text' : 'bg-fill/15 text-muted-foreground',
            )}
            aria-label={`Всего: ${count}`}
          >
            {count}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
      {allTo && allCount !== undefined && (
        <Link
          to={allTo}
          className="mt-3 self-start rounded-md text-[13px] font-medium text-accent-text hover:underline"
        >
          Все ({allCount})
        </Link>
      )}
    </GlassPanel>
  );
}

function Empty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
      <Icon className="size-6 text-subtle-foreground" strokeWidth={1.75} aria-hidden />
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2.5" aria-hidden>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  );
}

const rowClasses =
  '-mx-2 flex min-w-0 items-center gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-fill/10';

// ───── Задачи ─────

function TaskRow({ task, withCheckbox }: { task: DashboardTask; withCheckbox?: boolean }) {
  const queryClient = useQueryClient();
  const last = task.completeSteps.at(-1);

  const complete = useMutation({
    mutationFn: async () => {
      // Жизненный цикл проходится по шагам: «в работу», затем «на проверку» или «завершена».
      for (const status of task.completeSteps) await tasksApi.setStatus(task.id, { status });
    },
    onSuccess: () => {
      toast.success(last === 'review' ? 'Отправлено на проверку' : 'Задача завершена');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось завершить задачу')),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    },
  });

  const canComplete = task.completeSteps.length > 0;
  const hint = !canComplete
    ? 'Завершить эту задачу можно только из её карточки'
    : last === 'review'
      ? 'Отправить на проверку'
      : 'Завершить задачу';

  return (
    <li className="flex min-w-0 items-center gap-1">
      {withCheckbox && (
        <Tooltip label={hint} side="top">
          <span className="flex shrink-0">
            <Checkbox
              checked={complete.isPending || complete.isSuccess}
              disabled={!canComplete || complete.isPending || complete.isSuccess}
              onCheckedChange={(checked) => {
                if (checked === true) complete.mutate();
              }}
              aria-label={`${hint}: ${task.title}`}
            />
          </span>
        </Tooltip>
      )}
      <Link to={`/tasks/${task.id}`} className={cn(rowClasses, 'mx-0 flex-1')}>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block truncate text-sm font-medium',
              complete.isSuccess && 'text-muted-foreground line-through',
            )}
          >
            {task.title}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5">
            <DeadlineChip deadline={task.deadline} status={task.status} />
            <PriorityBadge priority={task.priority} />
          </span>
        </span>
      </Link>
    </li>
  );
}

function TaskList({ tasks, withCheckbox }: { tasks: DashboardTask[]; withCheckbox?: boolean }) {
  return (
    <ul className="flex flex-col">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} withCheckbox={withCheckbox} />
      ))}
    </ul>
  );
}

// ───── Заявки ─────

function PaymentRow({ payment }: { payment: DashboardPayment }) {
  return (
    <li>
      <Link
        to={`/payments?request=${payment.id}`}
        className={cn(rowClasses, 'flex-col items-stretch gap-1')}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {payment.number}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {payment.counterpartyName}
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {formatMoney(payment.total, payment.currency)}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <PaymentStatusBadge status={payment.status} />
          <PayBeforeChip payBefore={payment.payBefore} status={payment.status} />
        </span>
      </Link>
    </li>
  );
}

// ───── События ─────

function eventLink(event: EventOccurrenceDto): string {
  const at = event.occurrenceStart ? `&at=${encodeURIComponent(event.occurrenceStart)}` : '';
  return `/calendar?event=${event.id}${at}`;
}

function eventTime(event: EventOccurrenceDto): string {
  if (event.allDay) return 'Весь день';
  return `${formatTime(toMoscow(new Date(event.start)))}–${formatTime(toMoscow(new Date(event.end)))}`;
}

function EventsList({ events }: { events: EventOccurrenceDto[] }) {
  const tomorrow = todayStart().getTime() + DAY_MS;
  const groups = [
    { label: 'Сегодня', items: events.filter((e) => new Date(e.start).getTime() < tomorrow) },
    { label: 'Завтра', items: events.filter((e) => new Date(e.start).getTime() >= tomorrow) },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <section key={group.label} aria-label={group.label}>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-subtle-foreground">
            {group.label}
          </h3>
          <ul className="flex flex-col">
            {group.items.map((event) => (
              <li key={event.key}>
                <Link to={eventLink(event)} className={rowClasses}>
                  <span
                    className="h-9 w-1 shrink-0 rounded-full"
                    style={{ backgroundColor: `rgb(var(--event-${event.color}))` }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{event.title}</span>
                    <span className="block truncate text-[13px] text-muted-foreground">
                      {eventTime(event)}
                      {event.location ? ` · ${event.location}` : ''}
                      {event.myResponse === 'pending'
                        ? ` · ${EVENT_RESPONSE_LABELS.pending.toLowerCase()}`
                        : ''}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ───── Время за неделю ─────

function WeekTime({ days }: { days: DashboardDto['weekTime'] }) {
  const total = days.reduce((sum, day) => sum + day.minutes, 0);
  const max = Math.max(60, ...days.map((day) => day.minutes));
  const today = (() => {
    const clock = toMoscow(new Date());
    return `${clock.year}-${pad(clock.month + 1)}-${pad(clock.day)}`;
  })();

  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">
        Всего{' '}
        <span className="text-[17px] font-semibold text-foreground">{formatMinutes(total)}</span>
      </p>
      <ul
        className="grid h-28 grid-cols-7 items-end gap-1.5 sm:gap-2"
        aria-label="Учтённое время по дням недели"
      >
        {days.map((day, index) => {
          const label = WEEKDAY_SHORT_LABELS[index] ?? '';
          const isToday = day.date === today;
          return (
            <li
              key={day.date}
              className="flex h-full min-w-0 flex-col items-center justify-end gap-1"
              aria-label={`${label}, ${formatDate(`${day.date}T12:00:00+03:00`)}: ${formatMinutes(day.minutes)}`}
            >
              <span className="text-[10px] tabular-nums text-subtle-foreground" aria-hidden>
                {day.minutes > 0 ? (day.minutes / 60).toFixed(1).replace('.', ',') : ''}
              </span>
              <span
                className={cn(
                  'w-full max-w-9 rounded-t-md transition-[height]',
                  isToday ? 'bg-accent' : 'bg-accent/35',
                  day.minutes === 0 && 'bg-fill/15',
                )}
                style={{ height: `${Math.max(4, (day.minutes / max) * 100)}%` }}
                aria-hidden
              />
              <span
                className={cn(
                  'text-[11px]',
                  isToday ? 'font-semibold text-foreground' : 'text-muted-foreground',
                )}
                aria-hidden
              >
                {label}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ───── Страница ─────

let eventFormKey = 0;

export default function DashboardPage() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const openTaskForm = useTaskUi((state) => state.openCreate);
  const { open: openNotification } = useNotificationActions();
  const [eventForm, setEventForm] = useState<EventFormState | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);

  const dashboard = useQuery({ queryKey: dashboardKeys.all, queryFn: dashboardApi.get });
  const data = dashboard.data;
  const name = user.firstName ? `, ${user.firstName}` : '';

  const createEvent = () => {
    // Ближайший целый час, длительность — час.
    const clock = toMoscow(new Date());
    const start = fromMoscow({ ...clock, hours: clock.hours + 1, minutes: 0 });
    setEventForm({
      mode: 'create',
      key: (eventFormKey += 1),
      defaults: {
        start,
        end: new Date(start.getTime() + 3_600_000),
        allDay: false,
        expanded: true,
      },
    });
  };

  const today = todayStart();
  const todayTo = new Date(today.getTime() + DAY_MS - 1);
  const todayLink = `/tasks?role=doing&deadlineFrom=${encodeURIComponent(today.toISOString())}&deadlineTo=${encodeURIComponent(todayTo.toISOString())}`;

  const more = <T,>(list: { total: number; items: T[] } | undefined, to: string) =>
    list && list.total > list.items.length ? { allTo: to, allCount: list.total } : {};

  const onOpenMention = (notification: NotificationDto) => openNotification(notification);

  return (
    <>
      <PageHeader
        title={`${greeting()}${name}`}
        description={todayLabel()}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => openTaskForm()}>
              <Plus aria-hidden />
              Задача
            </Button>
            <Button variant="secondary" size="sm" onClick={createEvent}>
              <CalendarPlus aria-hidden />
              Событие
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setPaymentOpen(true)}>
              <Receipt aria-hidden />
              Заявка на оплату
            </Button>
          </>
        }
      />

      {dashboard.isError && (
        <GlassPanel className="mb-4 p-4 text-sm text-danger-text" role="alert">
          {getErrorMessage(dashboard.error, 'Не удалось загрузить сводку')}{' '}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => void dashboard.refetch()}
          >
            Повторить
          </button>
        </GlassPanel>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Widget
          title="Мои задачи на сегодня"
          icon={SquareCheckBig}
          count={data?.today.total}
          {...more(data?.today, todayLink)}
        >
          {!data ? (
            <RowsSkeleton />
          ) : data.today.items.length === 0 ? (
            <Empty icon={PartyPopper} text="На сегодня всё сделано" />
          ) : (
            <TaskList tasks={data.today.items} withCheckbox />
          )}
        </Widget>

        <Widget
          title="Просрочено"
          icon={AlarmClock}
          tone="danger"
          count={data?.overdue.total}
          {...more(data?.overdue, '/tasks?role=doing&overdue=true')}
        >
          {!data ? (
            <RowsSkeleton />
          ) : data.overdue.items.length === 0 ? (
            <Empty icon={PartyPopper} text="Просроченных задач нет — так держать" />
          ) : (
            <TaskList tasks={data.overdue.items} withCheckbox />
          )}
        </Widget>

        <Widget
          title="Ждут моей проверки"
          icon={ClipboardCheck}
          count={data?.review.total}
          {...more(data?.review, '/tasks?role=assigned')}
        >
          {!data ? (
            <RowsSkeleton />
          ) : data.review.items.length === 0 ? (
            <Empty icon={ClipboardCheck} text="Проверять пока нечего" />
          ) : (
            <TaskList tasks={data.review.items} />
          )}
        </Widget>

        <Widget
          title={
            user.role === 'admin' || user.role === 'manager'
              ? 'Счета, ждущие моего действия'
              : 'Мои заявки в работе'
          }
          icon={Receipt}
          count={data?.payments.total}
          {...more(data?.payments, '/payments')}
        >
          {!data ? (
            <RowsSkeleton />
          ) : data.payments.items.length === 0 ? (
            <Empty icon={Receipt} text="Заявок, требующих внимания, нет" />
          ) : (
            <ul className="flex flex-col">
              {data.payments.items.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} />
              ))}
            </ul>
          )}
        </Widget>

        <Widget title="Ближайшие события" icon={CalendarDays} count={data?.events.length}>
          {!data ? (
            <RowsSkeleton />
          ) : data.events.length === 0 ? (
            <Empty icon={CalendarDays} text="Сегодня и завтра событий нет" />
          ) : (
            <EventsList events={data.events} />
          )}
        </Widget>

        <Widget title="Моё время за неделю" icon={Clock3}>
          {!data ? <Skeleton className="h-36 w-full" /> : <WeekTime days={data.weekTime} />}
        </Widget>

        <Widget
          title="Упоминания и новые комментарии"
          icon={AtSign}
          className="md:col-span-2 xl:col-span-3"
        >
          {!data ? (
            <RowsSkeleton />
          ) : data.mentions.length === 0 ? (
            <Empty icon={AtSign} text="Вас пока никто не упоминал, новых комментариев нет" />
          ) : (
            <ul className="grid gap-x-4 md:grid-cols-2">
              {data.mentions.map((notification) => (
                <li key={notification.id} className="min-w-0">
                  <NotificationItem notification={notification} onOpen={onOpenMention} compact />
                </li>
              ))}
            </ul>
          )}
        </Widget>
      </div>

      {eventForm && (
        <EventFormModal key={eventForm.key} state={eventForm} onClose={() => setEventForm(null)} />
      )}
      <PaymentFormModal
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        onSaved={(payment) => void navigate(`/payments?request=${payment.id}`)}
      />
    </>
  );
}
