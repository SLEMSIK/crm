import { useSettings } from '@/hooks/useSettings';
import { useId } from 'react';
import {
  RECURRENCE_FREQUENCIES,
  RECURRENCE_FREQUENCY_LABELS,
  WEEKDAY_SHORT_LABELS,
  moscowParts,
  nextOccurrence,
  type RecurrenceEndType,
  type RecurrenceFrequency,
  type RecurrenceInput,
} from '@crm/shared';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, inputClasses } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/select';
import { formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/utils';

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

const FREQUENCY_OPTIONS = RECURRENCE_FREQUENCIES.map((value) => ({
  value,
  label: RECURRENCE_FREQUENCY_LABELS[value],
}));

const END_OPTIONS: { value: RecurrenceEndType; label: string }[] = [
  { value: 'never', label: 'Никогда' },
  { value: 'date', label: 'До даты' },
  { value: 'count', label: 'После N повторов' },
];

const clamp = (raw: string, min: number, max: number, fallback: number) => {
  const number = Number.parseInt(raw, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
};

interface RecurrenceFieldsProps {
  value: RecurrenceInput;
  onChange: (value: RecurrenceInput) => void;
  disabled?: boolean;
}

/** Настройка расписания регулярной задачи. */
export function RecurrenceFields({ value, onChange, disabled }: RecurrenceFieldsProps) {
  const uid = useId();
  const patch = (changes: Partial<RecurrenceInput>) => onChange({ ...value, ...changes });
  const today = moscowParts(new Date());
  const { workDays } = useSettings().tasks;

  const next = nextOccurrence(
    {
      frequency: value.frequency,
      weekDays: value.weekDays,
      monthDay: value.monthDay,
      yearMonth: value.yearMonth ?? today.month,
      yearDay: value.yearDay ?? today.day,
      time: value.time,
      workDays,
    },
    new Date(),
  );

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-4 disabled:opacity-70">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Периодичность" htmlFor={`${uid}-frequency`}>
          <SimpleSelect
            id={`${uid}-frequency`}
            value={value.frequency}
            onValueChange={(frequency) => patch({ frequency: frequency as RecurrenceFrequency })}
            options={FREQUENCY_OPTIONS}
            disabled={disabled}
          />
        </Field>
        <Field label="Время создания" htmlFor={`${uid}-time`} hint="По московскому времени">
          <input
            id={`${uid}-time`}
            type="time"
            value={value.time}
            onChange={(event) => event.target.value && patch({ time: event.target.value })}
            className={inputClasses}
          />
        </Field>
      </div>

      {value.frequency === 'weekly' && (
        <div className="flex flex-col gap-1.5">
          <Label>Дни недели</Label>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Дни недели">
            {WEEKDAY_SHORT_LABELS.map((label, index) => {
              const day = index + 1;
              const active = value.weekDays.includes(day);
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    patch({
                      weekDays: active
                        ? value.weekDays.filter((item) => item !== day)
                        : [...value.weekDays, day].sort((a, b) => a - b),
                    })
                  }
                  className={cn(
                    'h-9 min-w-11 rounded-md border px-2.5 text-[13px] font-medium transition',
                    active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'bg-surface/50 text-muted-foreground hover:bg-fill/15',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {value.frequency === 'monthly' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="День месяца" htmlFor={`${uid}-month-mode`}>
            <SimpleSelect
              id={`${uid}-month-mode`}
              value={value.monthDay === 'last' ? 'last' : 'day'}
              onValueChange={(mode) => patch({ monthDay: mode === 'last' ? 'last' : today.day })}
              options={[
                { value: 'day', label: 'Число' },
                { value: 'last', label: 'Последний день' },
              ]}
              disabled={disabled}
            />
          </Field>
          {value.monthDay !== 'last' && (
            <Field
              label="Число"
              htmlFor={`${uid}-month-day`}
              hint="Если в месяце меньше дней — в последний день"
            >
              <Input
                id={`${uid}-month-day`}
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                value={value.monthDay}
                onChange={(event) => patch({ monthDay: clamp(event.target.value, 1, 31, 1) })}
              />
            </Field>
          )}
        </div>
      )}

      {value.frequency === 'yearly' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="День" htmlFor={`${uid}-year-day`}>
            <Input
              id={`${uid}-year-day`}
              type="number"
              inputMode="numeric"
              min={1}
              max={31}
              value={value.yearDay ?? today.day}
              onChange={(event) => patch({ yearDay: clamp(event.target.value, 1, 31, 1) })}
            />
          </Field>
          <Field label="Месяц" htmlFor={`${uid}-year-month`}>
            <SimpleSelect
              id={`${uid}-year-month`}
              value={String(value.yearMonth ?? today.month)}
              onValueChange={(month) => patch({ yearMonth: Number(month) })}
              options={MONTHS.map((label, index) => ({ value: String(index + 1), label }))}
              disabled={disabled}
            />
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2.5 text-sm">
          <Checkbox
            checked={value.deadlineOffsetDays !== null}
            onCheckedChange={(checked) =>
              patch({ deadlineOffsetDays: checked === true ? 1 : null })
            }
          />
          Ставить срок выполнения
        </label>
        {value.deadlineOffsetDays !== null && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>через</span>
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              aria-label="Через сколько дней срок"
              className="w-20"
              value={value.deadlineOffsetDays}
              onChange={(event) =>
                patch({ deadlineOffsetDays: clamp(event.target.value, 0, 365, 0) })
              }
            />
            <span>дн. после создания, в</span>
            <input
              type="time"
              aria-label="Время срока"
              value={value.deadlineTime}
              onChange={(event) =>
                event.target.value && patch({ deadlineTime: event.target.value })
              }
              className={cn(inputClasses, 'w-28')}
            />
          </div>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Окончание" htmlFor={`${uid}-end`}>
          <SimpleSelect
            id={`${uid}-end`}
            value={value.endType}
            onValueChange={(endType) => patch({ endType: endType as RecurrenceEndType })}
            options={END_OPTIONS}
            disabled={disabled}
          />
        </Field>
        {value.endType === 'date' && (
          <Field label="Повторять до" htmlFor={`${uid}-end-date`}>
            <DateTimePicker
              id={`${uid}-end-date`}
              value={value.endDate ? new Date(value.endDate) : null}
              onChange={(date) => patch({ endDate: date ? date.toISOString() : null })}
              defaultTime="23:59"
              disabled={disabled}
            />
          </Field>
        )}
        {value.endType === 'count' && (
          <Field label="Число повторов" htmlFor={`${uid}-end-count`}>
            <Input
              id={`${uid}-end-count`}
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              value={value.endCount ?? ''}
              onChange={(event) =>
                patch({
                  endCount: event.target.value ? clamp(event.target.value, 1, 1000, 1) : null,
                })
              }
            />
          </Field>
        )}
      </div>

      <p className="text-[13px] text-muted-foreground" aria-live="polite">
        {next
          ? `Следующее создание: ${formatDateTime(next)}`
          : 'По этому расписанию задачи создаваться не будут'}
      </p>
    </fieldset>
  );
}
