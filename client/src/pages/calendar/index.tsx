import { useSettings } from '@/hooks/useSettings';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import FullCalendar from '@fullcalendar/react';
import type {
  DateSelectArg,
  DatesSetArg,
  EventClickArg,
  EventContentArg,
  EventDropArg,
  EventInput,
} from '@fullcalendar/core';
import ruLocale from '@fullcalendar/core/locales/ru';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin, {
  type DateClickArg,
  type EventResizeDoneArg,
} from '@fullcalendar/interaction';
import listPlugin from '@fullcalendar/list';
import timeGridPlugin from '@fullcalendar/timegrid';
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Plus,
  Repeat,
  SlidersHorizontal,
  SquareCheckBig,
  UserRound,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DAY_MS,
  atMoscowTime,
  fullName,
  startOfMoscowDay,
  type CalendarLayer,
  type CalendarTaskDto,
  type EventDetail,
  type EventOccurrenceDto,
  type EventScope,
} from '@crm/shared';
import { employeesApi } from '@/api';
import { calendarApi, calendarKeys } from '@/api/calendar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { GlassPanel } from '@/components/ui/glass';
import { Sheet } from '@/components/ui/sheet';
import { formatEventRange, fromCal, toCal } from '@/features/calendar/cal-utils';
import { CalendarSidebar, type LayerState } from '@/features/calendar/calendar-sidebar';
import { EventCardModal, type EventTargetRef } from '@/features/calendar/event-card-modal';
import { EventFormModal, type EventFormState } from '@/features/calendar/event-form-modal';
import { ScopeDialog } from '@/features/calendar/scope-dialog';
import { TaskCardModal } from '@/features/tasks/task-card-modal';
import { useTaskUi } from '@/features/tasks/task-ui-store';
import { useCurrentUser } from '@/hooks/useAuth';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { formatTime, toMoscow } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';
import '@/features/calendar/calendar.css';

type CalView = 'month' | 'week' | 'day' | 'agenda';

const FC_VIEW: Record<CalView, string> = {
  month: 'dayGridMonth',
  week: 'timeGridWeek',
  day: 'timeGridDay',
  agenda: 'agenda',
};

const VIEW_OPTIONS: { value: CalView; label: string }[] = [
  { value: 'month', label: 'Месяц' },
  { value: 'week', label: 'Неделя' },
  { value: 'day', label: 'День' },
  { value: 'agenda', label: 'Повестка' },
];

const HOUR_MS = 3_600_000;
const TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: false } as const;

type CalExtended =
  { kind: 'event'; occurrence: EventOccurrenceDto } | { kind: 'task'; task: CalendarTaskDto };

interface PendingMove {
  occurrence: EventOccurrenceDto;
  start: Date;
  end: Date;
  allDay: boolean;
  revert: () => void;
}

let formKey = 0;

function renderEventContent(arg: EventContentArg) {
  const extended = arg.event.extendedProps as CalExtended | { kind?: undefined };
  const inList = arg.view.type === 'agenda';
  // «Призрак» выделенного слота — без наших данных.
  if (!extended.kind) {
    return (
      <div className="cal-chip">
        <span className="cal-chip-time">{arg.timeText}</span>
        <span className="cal-chip-title">Новое событие</span>
      </div>
    );
  }
  if (extended.kind === 'task') {
    const { task } = extended;
    return (
      <div className="cal-chip">
        <SquareCheckBig className="cal-chip-icon" aria-hidden />
        {!inList && (
          <span className="cal-chip-time">{formatTime(toMoscow(new Date(task.deadline)))}</span>
        )}
        <span className="cal-chip-title">{task.title}</span>
        {task.overdue && (
          <span
            className="cal-overdue-mark"
            role="img"
            aria-label="Просрочена"
            title="Просрочена"
          />
        )}
      </div>
    );
  }
  const { occurrence } = extended;
  return (
    <div className="cal-chip">
      {!inList && arg.timeText && <span className="cal-chip-time">{arg.timeText}</span>}
      <span className="cal-chip-title">{occurrence.title}</span>
      {occurrence.recurring && <Repeat className="cal-chip-icon" aria-label="Регулярное" />}
    </div>
  );
}

const DAY_CLASSES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export default function CalendarPage() {
  const { workDays } = useSettings().tasks;
  const offDayClasses = DAY_CLASSES.filter((_, index) => !workDays.includes(index + 1)).map(
    (day) => `crm-off-${day}`,
  );
  const user = useCurrentUser();
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();
  const calendarRef = useRef<FullCalendar>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const openTaskForm = useTaskUi((state) => state.openCreate);

  // Вид по умолчанию выбирается один раз: на телефоне — «Повестка».
  const [view, setView] = useState<CalView>(() => (isMobile ? 'agenda' : 'month'));
  const [title, setTitle] = useState('');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [focusDate, setFocusDate] = useState(() => startOfMoscowDay(new Date()));
  const [layers, setLayers] = useState<LayerState>({ tasks: true, mine: true, department: true });
  const [viewUserId, setViewUserId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [eventTarget, setEventTarget] = useState<EventTargetRef | null>(null);
  const [form, setForm] = useState<EventFormState | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);

  // Ссылка из уведомления: /calendar?event=<id>&at=<начало вхождения>.
  useEffect(() => {
    const id = searchParams.get('event');
    if (!id) return;
    setEventTarget({ id, occurrenceStart: searchParams.get('at') });
    const next = new URLSearchParams(searchParams);
    next.delete('event');
    next.delete('at');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const params = range ? { ...range, userId: viewUserId ?? undefined } : null;

  const eventsQuery = useQuery({
    queryKey: calendarKeys.events(params),
    queryFn: () => calendarApi.events(params ?? { from: '', to: '' }),
    enabled: params !== null && (layers.mine || layers.department),
    placeholderData: keepPreviousData,
  });
  const tasksQuery = useQuery({
    queryKey: calendarKeys.tasks(params),
    queryFn: () => calendarApi.tasks(params ?? { from: '', to: '' }),
    enabled: params !== null && layers.tasks,
    placeholderData: keepPreviousData,
  });
  const ownerQuery = useQuery({
    queryKey: queryKeys.employee(viewUserId ?? ''),
    queryFn: () => employeesApi.get(viewUserId ?? ''),
    enabled: viewUserId !== null,
    staleTime: 5 * 60_000,
  });

  const loadError = eventsQuery.error ?? tasksQuery.error;
  useEffect(() => {
    if (loadError) toast.error(getErrorMessage(loadError, 'Не удалось загрузить календарь'));
  }, [loadError]);

  const events = useMemo<EventInput[]>(() => {
    const result: EventInput[] = [];
    for (const occurrence of eventsQuery.data ?? []) {
      if (!layers[occurrence.layer]) continue;
      result.push({
        id: `e:${occurrence.key}`,
        title: occurrence.title,
        start: toCal(occurrence.start),
        end: toCal(occurrence.end),
        allDay: occurrence.allDay,
        startEditable: occurrence.canEdit,
        durationEditable: occurrence.canEdit,
        classNames: [
          'cal-event',
          `cal-color-${occurrence.color}`,
          occurrence.myResponse === 'declined' ? 'cal-declined' : '',
          occurrence.myResponse === 'pending' ? 'cal-pending' : '',
        ].filter(Boolean),
        extendedProps: { kind: 'event', occurrence } satisfies CalExtended,
      });
    }
    if (layers.tasks) {
      for (const task of tasksQuery.data ?? []) {
        const deadline = new Date(task.deadline);
        result.push({
          id: `t:${task.id}`,
          title: task.title,
          start: toCal(deadline),
          allDay: false,
          editable: false,
          classNames: [
            'cal-task',
            `cal-prio-${task.priority}`,
            task.status === 'done' ? 'cal-done' : '',
            task.overdue ? 'cal-overdue' : '',
          ].filter(Boolean),
          extendedProps: { kind: 'task', task } satisfies CalExtended,
        });
      }
    }
    return result;
  }, [eventsQuery.data, tasksQuery.data, layers]);

  const api = () => calendarRef.current?.getApi();

  const changeView = (next: CalView) => {
    setView(next);
    api()?.changeView(FC_VIEW[next]);
  };

  const goToDate = (date: Date) => {
    setFocusDate(date);
    api()?.gotoDate(toCal(date));
    setFiltersOpen(false);
  };

  const handleDatesSet = useCallback((arg: DatesSetArg) => {
    setTitle(arg.view.title);
    setRange({ from: fromCal(arg.start).toISOString(), to: fromCal(arg.end).toISOString() });
    const currentStart = fromCal(arg.view.currentStart);
    const currentEnd = fromCal(arg.view.currentEnd);
    setFocusDate((current) =>
      current.getTime() >= currentStart.getTime() && current.getTime() < currentEnd.getTime()
        ? current
        : currentStart,
    );
  }, []);

  const openCreate = (start: Date, end: Date, allDay: boolean, expanded = false) => {
    setForm({
      mode: 'create',
      key: (formKey += 1),
      defaults: {
        start,
        end,
        allDay,
        expanded,
        participantIds: viewUserId ? [viewUserId] : [],
      },
    });
  };

  /** День в сетке месяца → событие с 9 до 10 утра этого дня. */
  const openCreateForDay = (day: Date) => {
    const start = atMoscowTime(day, '09:00');
    openCreate(start, new Date(start.getTime() + HOUR_MS), false);
  };

  const handleSelect = (arg: DateSelectArg) => {
    const start = fromCal(arg.start);
    const end = fromCal(arg.end);
    arg.view.calendar.unselect();
    if (arg.allDay) {
      const singleDay = end.getTime() - start.getTime() <= DAY_MS;
      if (singleDay && arg.view.type === FC_VIEW.month) openCreateForDay(start);
      else openCreate(start, end, true);
      return;
    }
    // Одиночный клик выделяет один слот — событие по умолчанию длится час.
    const short = end.getTime() - start.getTime() <= HOUR_MS / 2;
    openCreate(start, short ? new Date(start.getTime() + HOUR_MS) : end, false);
  };

  // На телефоне выделение требует долгого нажатия — создаём по обычному касанию.
  const handleDateClick = (arg: DateClickArg) => {
    if (!isMobile) return;
    const start = fromCal(arg.date);
    if (arg.allDay) {
      if (arg.view.type === FC_VIEW.month) openCreateForDay(start);
      else openCreate(start, new Date(start.getTime() + DAY_MS), true);
    } else {
      openCreate(start, new Date(start.getTime() + HOUR_MS), false);
    }
  };

  const handleEventClick = (arg: EventClickArg) => {
    arg.jsEvent.preventDefault();
    const extended = arg.event.extendedProps as CalExtended;
    if (extended.kind === 'task') setTaskId(extended.task.id);
    else {
      setEventTarget({
        id: extended.occurrence.id,
        occurrenceStart: extended.occurrence.occurrenceStart,
      });
    }
  };

  const move = useMutation({
    mutationFn: ({ target, scope }: { target: PendingMove; scope: EventScope }) =>
      calendarApi.update(target.occurrence.id, {
        start: target.start.toISOString(),
        end: target.end.toISOString(),
        allDay: target.allDay,
        scope,
        occurrenceStart: target.occurrence.occurrenceStart ?? undefined,
      }),
    onSuccess: () => {
      setPendingMove(null);
      void queryClient.invalidateQueries({ queryKey: calendarKeys.eventsAll });
    },
    onError: (error: unknown, { target }) => {
      target.revert();
      setPendingMove(null);
      toast.error(getErrorMessage(error, 'Не удалось перенести событие'));
    },
  });

  const handleMove = (arg: EventDropArg | EventResizeDoneArg) => {
    const extended = arg.event.extendedProps as CalExtended;
    const start = arg.event.start;
    if (extended.kind !== 'event' || !extended.occurrence.canEdit || !start) {
      arg.revert();
      return;
    }
    const allDay = arg.event.allDay;
    const end = arg.event.end ?? new Date(start.getTime() + (allDay ? DAY_MS : HOUR_MS));
    const target: PendingMove = {
      occurrence: extended.occurrence,
      start: fromCal(start),
      end: fromCal(end),
      allDay,
      revert: arg.revert,
    };
    if (extended.occurrence.recurring) setPendingMove(target);
    else move.mutate({ target, scope: 'following' });
  };

  const createEvent = () => {
    const now = new Date();
    const today = startOfMoscowDay(now);
    const base =
      focusDate.getTime() === today.getTime()
        ? new Date(Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS)
        : atMoscowTime(focusDate, '09:00');
    openCreate(base, new Date(base.getTime() + HOUR_MS), false, true);
  };

  const createTask = () => {
    openTaskForm({ deadline: atMoscowTime(focusDate, '18:00').toISOString() });
  };

  const startEdit = (event: EventDetail, scope: EventScope) => {
    setEventTarget(null);
    setForm({ mode: 'edit', event, scope, key: (formKey += 1) });
  };

  const sidebar = (
    <CalendarSidebar
      user={user}
      date={focusDate}
      onDateChange={goToDate}
      layers={layers}
      onToggleLayer={(layer: CalendarLayer) =>
        setLayers((current) => ({ ...current, [layer]: !current[layer] }))
      }
      viewUserId={viewUserId}
      onViewUserChange={(id) => {
        setViewUserId(id);
        setFiltersOpen(false);
      }}
    />
  );

  const loading = eventsQuery.isFetching || tasksQuery.isFetching;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold sm:text-[28px]">Календарь</h1>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                className="border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25"
              >
                <Plus aria-hidden />
                Создать
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={createEvent}>
                <CalendarPlus aria-hidden />
                Событие
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={createTask}>
                <ListChecks aria-hidden />
                Задача
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div
          role="group"
          aria-label="Вид календаря"
          className="flex max-w-full [scrollbar-width:none] gap-0.5 overflow-x-auto rounded-lg bg-fill/15 p-0.5"
        >
          {VIEW_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={view === option.value}
              onClick={() => changeView(option.value)}
              className={cn(
                'flex h-8 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium transition',
                view === option.value
                  ? 'bg-surface text-foreground shadow-glass-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {viewUserId && (
        <div
          role="status"
          className="glass-subtle mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-4 py-2.5 text-sm"
        >
          <UserRound className="size-4 shrink-0 text-accent-text" aria-hidden />
          <span className="min-w-0 flex-1">
            Календарь сотрудника:{' '}
            <span className="font-semibold">
              {ownerQuery.data ? fullName(ownerQuery.data) : '…'}
            </span>
          </span>
          <Button variant="secondary" size="sm" onClick={() => setViewUserId(null)}>
            Мой календарь
          </Button>
        </div>
      )}

      <div className="flex items-start gap-4">
        <GlassPanel className="hidden w-[264px] shrink-0 p-4 lg:block">{sidebar}</GlassPanel>

        <GlassPanel className="min-w-0 flex-1 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5 sm:px-4">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => goToDate(startOfMoscowDay(new Date()))}
            >
              Сегодня
            </Button>
            <div className="flex items-center">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Предыдущий период"
                onClick={() => api()?.prev()}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Следующий период"
                onClick={() => api()?.next()}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
            <h2
              aria-live="polite"
              className="min-w-0 flex-1 truncate text-[17px] font-semibold first-letter:uppercase"
            >
              {title}
            </h2>
            <span
              className={cn(
                'size-2 rounded-full bg-accent transition-opacity',
                loading ? 'animate-pulse opacity-100' : 'opacity-0',
              )}
              aria-hidden
            />
            <Button
              variant="secondary"
              size="sm"
              className="lg:hidden"
              onClick={() => setFiltersOpen(true)}
            >
              <SlidersHorizontal aria-hidden />
              <span className="hidden sm:inline">Слои и дата</span>
            </Button>
          </div>

          <div
            className={cn('crm-calendar', offDayClasses, view !== 'agenda' && 'crm-calendar-fixed')}
          >
            <FullCalendar
              ref={calendarRef}
              plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
              locale={ruLocale}
              timeZone="UTC"
              now={() => toCal(new Date())}
              firstDay={1}
              initialView={FC_VIEW[view]}
              views={{
                agenda: {
                  type: 'list',
                  duration: { weeks: 2 },
                  dateAlignment: 'week',
                  listDayFormat: { weekday: 'long' },
                  listDaySideFormat: { day: 'numeric', month: 'long' },
                },
                dayGridMonth: { dayHeaderFormat: { weekday: 'short' } },
                timeGridWeek: { dayHeaderFormat: { weekday: 'short', day: 'numeric' } },
                timeGridDay: {
                  dayHeaderFormat: { weekday: 'long', day: 'numeric', month: 'long' },
                },
              }}
              headerToolbar={false}
              height={view === 'agenda' ? 'auto' : '100%'}
              expandRows
              stickyHeaderDates
              nowIndicator
              defaultTimedEventDuration="00:30:00"
              scrollTime="08:00:00"
              slotDuration="00:30:00"
              slotLabelFormat={TIME_FORMAT}
              eventTimeFormat={TIME_FORMAT}
              allDayText="Весь день"
              noEventsContent="На эти дни ничего не запланировано"
              dayMaxEvents
              moreLinkClick="popover"
              eventDisplay="block"
              eventInteractive
              events={events}
              eventContent={renderEventContent}
              eventClick={handleEventClick}
              editable
              eventDrop={handleMove}
              eventResize={handleMove}
              selectable={!isMobile}
              selectMirror
              select={handleSelect}
              dateClick={handleDateClick}
              datesSet={handleDatesSet}
              eventDidMount={(arg) => {
                const extended = arg.event.extendedProps as CalExtended | { kind?: undefined };
                if (!extended.kind) return;
                const label =
                  extended.kind === 'task'
                    ? `Задача «${extended.task.title}»${extended.task.overdue ? ', просрочена' : ''}`
                    : `Событие «${extended.occurrence.title}», ${formatEventRange(
                        extended.occurrence.start,
                        extended.occurrence.end,
                        extended.occurrence.allDay,
                      )}`;
                arg.el.setAttribute('aria-label', label);
              }}
            />
          </div>
        </GlassPanel>
      </div>

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen} title="Слои и дата" side="right">
        <div className="pt-safe-4 flex items-center gap-2.5 px-4 pb-3">
          <CalendarDays className="size-5 text-accent-text" aria-hidden />
          <span className="text-[17px] font-semibold">Слои и дата</span>
        </div>
        <div className="scrollbar-thin pb-safe-4 min-h-0 flex-1 overflow-y-auto px-4">
          {sidebar}
        </div>
      </Sheet>

      {eventTarget && (
        <EventCardModal
          key={`${eventTarget.id}:${eventTarget.occurrenceStart ?? ''}`}
          target={eventTarget}
          onClose={() => setEventTarget(null)}
          onEdit={startEdit}
        />
      )}
      {form && <EventFormModal key={form.key} state={form} onClose={() => setForm(null)} />}
      {taskId && <TaskCardModal taskId={taskId} onClose={() => setTaskId(null)} />}

      <ScopeDialog
        open={pendingMove !== null}
        title="Перенести событие"
        loading={move.isPending}
        onCancel={() => {
          pendingMove?.revert();
          setPendingMove(null);
        }}
        onSelect={(scope) => {
          if (pendingMove) move.mutate({ target: pendingMove, scope });
        }}
      />
    </>
  );
}
