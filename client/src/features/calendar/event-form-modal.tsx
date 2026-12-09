import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import {
  DAY_MS,
  EVENT_COLORS,
  EVENT_COLOR_LABELS,
  EVENT_REMINDERS,
  EVENT_REMINDER_LABELS,
  RECURRENCE_FREQUENCIES,
  RECURRENCE_FREQUENCY_LABELS,
  WEEKDAY_SHORT_LABELS,
  atMoscowTime,
  moscowParts,
  startOfMoscowDay,
  type CreateEventInput,
  type EventColor,
  type EventDetail,
  type EventReminder,
  type EventScope,
  type RecurrenceEndType,
  type RecurrenceFrequency,
  type RichTextInput,
} from '@crm/shared';
import { departmentsApi } from '@/api';
import { calendarApi, calendarKeys } from '@/api/calendar';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { SimpleSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { RichTextEditor } from '@/features/editor';
import { ProjectField } from '@/features/projects/project-field';
import { useCurrentUser } from '@/hooks/useAuth';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';

export interface EventFormDefaults {
  start: Date;
  end: Date;
  allDay: boolean;
  participantIds?: string[];
  /** Сразу показать все поля, а не быструю форму. */
  expanded?: boolean;
  /** Проект, в котором назначается встреча. */
  projectId?: string;
}

export type EventFormState =
  | { mode: 'create'; defaults: EventFormDefaults; key: number }
  | { mode: 'edit'; event: EventDetail; scope: EventScope; key: number };

interface EventFormModalProps {
  state: EventFormState;
  onClose: () => void;
  onSaved?: (event: EventDetail) => void;
}

type Frequency = RecurrenceFrequency | 'none';

interface FormValues {
  title: string;
  allDay: boolean;
  start: Date;
  end: Date;
  location: string;
  participantIds: string[];
  color: EventColor;
  frequency: Frequency;
  weekDays: number[];
  endType: RecurrenceEndType;
  endDate: Date | null;
  endCount: number;
  reminders: EventReminder[];
  departmentId: string | null;
  projectId: string | null;
  description: RichTextInput | null;
}

const NO_DEPARTMENT = 'none';

const FREQUENCY_OPTIONS = [
  { value: 'none', label: 'Не повторять' },
  ...RECURRENCE_FREQUENCIES.map((value) => ({
    value,
    label: RECURRENCE_FREQUENCY_LABELS[value],
  })),
];

const END_OPTIONS: { value: RecurrenceEndType; label: string }[] = [
  { value: 'never', label: 'Никогда' },
  { value: 'date', label: 'До даты' },
  { value: 'count', label: 'После N повторов' },
];

function initialValues(state: EventFormState): FormValues {
  if (state.mode === 'create') {
    const { defaults } = state;
    return {
      title: '',
      allDay: defaults.allDay,
      start: defaults.start,
      end: defaults.end,
      location: '',
      participantIds: defaults.participantIds ?? [],
      color: 'blue',
      frequency: 'none',
      weekDays: [],
      endType: 'never',
      endDate: null,
      endCount: 10,
      reminders: [15],
      departmentId: null,
      projectId: defaults.projectId ?? null,
      description: null,
    };
  }
  const { event } = state;
  const rule = state.scope === 'following' ? event.recurrence : null;
  return {
    title: event.title,
    allDay: event.allDay,
    start: new Date(event.start),
    end: new Date(event.end),
    location: event.location,
    participantIds: event.participants.map((participant) => participant.user.id),
    color: event.color,
    frequency: rule?.frequency ?? 'none',
    weekDays: rule?.weekDays ?? [],
    endType: rule?.endType ?? 'never',
    endDate: rule?.endDate ? new Date(rule.endDate) : null,
    endCount: rule?.endCount ?? 10,
    reminders: event.reminders,
    departmentId: event.departmentId,
    projectId: event.project?.id ?? null,
    description: event.description,
  };
}

type Errors = Partial<Record<'title' | 'end' | 'endDate' | 'endCount', string>>;

function validate(values: FormValues): Errors {
  const errors: Errors = {};
  if (!values.title.trim()) errors.title = 'Укажите название';
  if (values.end.getTime() <= values.start.getTime()) {
    errors.end = 'Окончание должно быть позже начала';
  }
  if (values.frequency !== 'none') {
    if (values.endType === 'date' && !values.endDate) errors.endDate = 'Укажите дату окончания';
    if (values.endType === 'count' && !(values.endCount >= 1 && values.endCount <= 1000)) {
      errors.endCount = 'От 1 до 1000';
    }
  }
  return errors;
}

/** Форма события: быстрая (название, время, участники) и полная. */
export function EventFormModal({ state, onClose, onSaved }: EventFormModalProps) {
  const uid = useId();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const isEdit = state.mode === 'edit';
  const isAdmin = user.role === 'admin';
  /** Правка одного вхождения серии: расписание повторов недоступно. */
  const singleOccurrence = isEdit && state.event.recurring && state.scope === 'single';

  const organizerId = state.mode === 'edit' ? state.event.organizer.id : user.id;

  const [values, setValues] = useState<FormValues>(() => initialValues(state));
  const [errors, setErrors] = useState<Errors>({});
  const [expanded, setExpanded] = useState(isEdit || state.defaults.expanded === true);
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments,
    queryFn: departmentsApi.list,
    enabled: isAdmin && expanded,
    staleTime: 5 * 60_000,
  });

  const save = useMutation({
    mutationFn: () => {
      const recurrence =
        values.frequency === 'none'
          ? null
          : {
              frequency: values.frequency,
              weekDays: values.frequency === 'weekly' ? values.weekDays : [],
              endType: values.endType,
              endDate:
                values.endType === 'date' && values.endDate
                  ? // «До даты» — включительно, до конца этого дня.
                    new Date(startOfMoscowDay(values.endDate).getTime() + DAY_MS - 1).toISOString()
                  : null,
              endCount: values.endType === 'count' ? values.endCount : null,
            };
      const input: CreateEventInput = {
        title: values.title.trim(),
        description: values.description,
        start: values.start.toISOString(),
        end: values.end.toISOString(),
        allDay: values.allDay,
        location: values.location.trim(),
        participantIds: values.participantIds.filter((id) => id !== organizerId),
        color: values.color,
        reminders: values.reminders,
        departmentId: values.departmentId,
        projectId: values.projectId,
      };
      if (state.mode === 'create') return calendarApi.create({ ...input, recurrence });
      return calendarApi.update(state.event.id, {
        ...input,
        ...(singleOccurrence ? {} : { recurrence }),
        scope: state.scope,
        occurrenceStart: state.event.occurrenceStart ?? undefined,
      });
    },
    onSuccess: (event) => {
      void queryClient.invalidateQueries({ queryKey: calendarKeys.eventsAll });
      toast.success(isEdit ? 'Событие сохранено' : 'Событие создано');
      onSaved?.(event);
      onClose();
    },
    onError: (error: unknown) => {
      if (isApiError(error) && error.fields) {
        setErrors({
          title: error.fields.title,
          end: error.fields.end ?? error.fields.start,
          endDate: error.fields['recurrence.endDate'],
          endCount: error.fields['recurrence.endCount'],
        });
        setExpanded(true);
      }
      toast.error(getErrorMessage(error, 'Не удалось сохранить событие'));
    },
  });

  const submit = () => {
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      if (found.endDate || found.endCount) setExpanded(true);
      return;
    }
    save.mutate();
  };

  const toggleAllDay = (allDay: boolean) => {
    setValues((current) => {
      if (allDay) {
        const start = startOfMoscowDay(current.start);
        const lastDay = startOfMoscowDay(new Date(current.end.getTime() - 1));
        const end = new Date(Math.max(lastDay.getTime(), start.getTime()) + DAY_MS);
        return { ...current, allDay, start, end };
      }
      const start = atMoscowTime(current.start, '09:00');
      return { ...current, allDay, start, end: new Date(start.getTime() + 3_600_000) };
    });
  };

  const changeStart = (next: Date | null) => {
    if (!next) return;
    setValues((current) => {
      const start = current.allDay ? startOfMoscowDay(next) : next;
      const duration = current.end.getTime() - current.start.getTime();
      return { ...current, start, end: new Date(start.getTime() + Math.max(duration, 0)) };
    });
  };

  const changeEnd = (next: Date | null) => {
    if (!next) return;
    set('end', values.allDay ? new Date(startOfMoscowDay(next).getTime() + DAY_MS) : next);
  };

  const toggleWeekDay = (day: number) =>
    set(
      'weekDays',
      values.weekDays.includes(day)
        ? values.weekDays.filter((value) => value !== day)
        : [...values.weekDays, day].sort((a, b) => a - b),
    );

  const changeFrequency = (frequency: Frequency) => {
    setValues((current) => ({
      ...current,
      frequency,
      weekDays:
        frequency === 'weekly' && current.weekDays.length === 0
          ? [moscowParts(current.start).weekday]
          : current.weekDays,
    }));
  };

  const toggleReminder = (reminder: EventReminder, checked: boolean) =>
    set(
      'reminders',
      checked
        ? [...values.reminders, reminder].sort((a, b) => a - b)
        : values.reminders.filter((value) => value !== reminder),
    );

  const departmentOptions = [
    { value: NO_DEPARTMENT, label: 'Не показывать отделу' },
    ...(departmentsQuery.data ?? []).map((department) => ({
      value: department.id,
      label: department.name,
    })),
  ];

  /** Последний день события «весь день» — для поля «Окончание». */
  const allDayLast = new Date(values.end.getTime() - DAY_MS);

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={isEdit ? 'Изменить событие' : 'Новое событие'}
      description={
        singleOccurrence
          ? 'Изменится только это событие серии'
          : isEdit && state.event.recurring
            ? 'Изменится это событие и все следующие'
            : undefined
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Отмена
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {isEdit ? 'Сохранить' : 'Создать событие'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label="Название" htmlFor={`${uid}-title`} error={errors.title}>
          <Input
            id={`${uid}-title`}
            autoFocus={!isEdit}
            value={values.title}
            maxLength={200}
            placeholder="Встреча, созвон, планёрка"
            aria-invalid={Boolean(errors.title)}
            onChange={(event) => set('title', event.target.value)}
          />
        </Field>

        <div className="flex items-center gap-3">
          <Switch
            id={`${uid}-allday`}
            checked={values.allDay}
            onCheckedChange={toggleAllDay}
            aria-label="Весь день"
          />
          <Label htmlFor={`${uid}-allday`}>Весь день</Label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Начало" htmlFor={`${uid}-start`}>
            <DateTimePicker
              id={`${uid}-start`}
              value={values.start}
              onChange={changeStart}
              withTime={!values.allDay}
              clearable={false}
              defaultTime="09:00"
            />
          </Field>
          <Field label="Окончание" htmlFor={`${uid}-end`} error={errors.end}>
            <DateTimePicker
              id={`${uid}-end`}
              value={values.allDay ? allDayLast : values.end}
              onChange={changeEnd}
              withTime={!values.allDay}
              clearable={false}
              defaultTime="10:00"
            />
          </Field>
        </div>

        <Field label="Участники" htmlFor={`${uid}-participants`}>
          <UserSelect
            multiple
            id={`${uid}-participants`}
            value={values.participantIds}
            onChange={(ids) => set('participantIds', ids)}
            placeholder="Кого пригласить"
          />
        </Field>

        {!expanded && (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => setExpanded(true)}
          >
            <ChevronDown aria-hidden />
            Больше параметров
          </Button>
        )}

        {expanded && (
          <>
            <Field label="Место" htmlFor={`${uid}-location`}>
              <Input
                id={`${uid}-location`}
                value={values.location}
                maxLength={200}
                placeholder="Переговорная, адрес или ссылка"
                onChange={(event) => set('location', event.target.value)}
              />
            </Field>

            <div className="flex flex-col gap-1.5">
              <Label id={`${uid}-color`}>Цвет</Label>
              <div
                role="radiogroup"
                aria-labelledby={`${uid}-color`}
                className="flex flex-wrap gap-2"
              >
                {EVENT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={values.color === color}
                    aria-label={EVENT_COLOR_LABELS[color]}
                    title={EVENT_COLOR_LABELS[color]}
                    onClick={() => set('color', color)}
                    style={{ backgroundColor: `rgb(var(--event-${color}))` }}
                    className={cn(
                      'size-7 rounded-full transition',
                      values.color === color
                        ? 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-surface'
                        : 'opacity-80 hover:opacity-100',
                    )}
                  />
                ))}
              </div>
            </div>

            {!singleOccurrence && (
              <div className="flex flex-col gap-3 rounded-lg bg-fill/10 p-3">
                <Field label="Повтор" htmlFor={`${uid}-frequency`}>
                  <SimpleSelect
                    id={`${uid}-frequency`}
                    value={values.frequency}
                    onValueChange={(value) => changeFrequency(value as Frequency)}
                    options={FREQUENCY_OPTIONS}
                  />
                </Field>

                {values.frequency === 'weekly' && (
                  <div role="group" aria-label="Дни недели" className="flex flex-wrap gap-1.5">
                    {WEEKDAY_SHORT_LABELS.map((label, index) => {
                      const day = index + 1;
                      const active = values.weekDays.includes(day);
                      return (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleWeekDay(day)}
                          className={cn(
                            'h-8 min-w-10 rounded-full px-2.5 text-[13px] font-medium transition',
                            active
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-fill/15 text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {values.frequency !== 'none' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Окончание повторов" htmlFor={`${uid}-end-type`}>
                      <SimpleSelect
                        id={`${uid}-end-type`}
                        value={values.endType}
                        onValueChange={(value) => set('endType', value as RecurrenceEndType)}
                        options={END_OPTIONS}
                      />
                    </Field>
                    {values.endType === 'date' && (
                      <Field
                        label="Дата (включительно)"
                        htmlFor={`${uid}-end-date`}
                        error={errors.endDate}
                      >
                        <DateTimePicker
                          id={`${uid}-end-date`}
                          value={values.endDate}
                          onChange={(value) => set('endDate', value)}
                          withTime={false}
                        />
                      </Field>
                    )}
                    {values.endType === 'count' && (
                      <Field
                        label="Число повторов"
                        htmlFor={`${uid}-end-count`}
                        error={errors.endCount}
                      >
                        <Input
                          id={`${uid}-end-count`}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={1000}
                          value={Number.isFinite(values.endCount) ? values.endCount : ''}
                          onChange={(event) =>
                            set('endCount', Number.parseInt(event.target.value, 10))
                          }
                        />
                      </Field>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label id={`${uid}-reminders`}>Напоминания</Label>
              <div
                role="group"
                aria-labelledby={`${uid}-reminders`}
                className="flex flex-wrap gap-x-5 gap-y-2"
              >
                {EVENT_REMINDERS.map((reminder) => (
                  <label key={reminder} className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={values.reminders.includes(reminder)}
                      onCheckedChange={(checked) => toggleReminder(reminder, checked === true)}
                    />
                    {EVENT_REMINDER_LABELS[reminder]}
                  </label>
                ))}
              </div>
            </div>

            {isAdmin ? (
              <Field
                label="Показать отделу"
                htmlFor={`${uid}-department`}
                hint="Событие увидят все сотрудники отдела"
              >
                <SimpleSelect
                  id={`${uid}-department`}
                  value={values.departmentId ?? NO_DEPARTMENT}
                  onValueChange={(value) =>
                    set('departmentId', value === NO_DEPARTMENT ? null : value)
                  }
                  options={departmentOptions}
                />
              </Field>
            ) : (
              user.departmentId && (
                <div className="flex items-center gap-3">
                  <Switch
                    id={`${uid}-department`}
                    checked={values.departmentId !== null}
                    onCheckedChange={(checked) =>
                      set('departmentId', checked ? user.departmentId : null)
                    }
                  />
                  <div>
                    <Label htmlFor={`${uid}-department`}>Показать отделу</Label>
                    <p className="text-[13px] text-subtle-foreground">
                      Событие увидят все сотрудники{' '}
                      {user.departmentName ? `отдела «${user.departmentName}»` : 'вашего отдела'}
                    </p>
                  </div>
                </div>
              )
            )}

            <ProjectField
              value={values.projectId}
              onChange={(projectId) => set('projectId', projectId)}
              current={state.mode === 'edit' ? state.event.project : null}
            />

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${uid}-description`}>Описание</Label>
              <RichTextEditor
                id={`${uid}-description`}
                value={values.description}
                onChange={(value) => set('description', value)}
                placeholder="Повестка, ссылки, что подготовить"
                aria-label="Описание события"
                onSubmit={submit}
                noFiles
                compact
              />
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
