import { useState } from 'react';
import { Check } from 'lucide-react';
import {
  PRIORITY_COLORS,
  PRIORITY_COLOR_LABELS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  WEEKDAY_SHORT_LABELS,
  type PriorityColor,
  type SystemSettings,
  type TaskPriority,
} from '@crm/shared';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { FieldError, GroupTitle, SectionCard, type SectionFormProps } from './section-card';
import { sameValue } from './section-utils';

type TaskSettings = SystemSettings['tasks'];

/** Классы перечислены целиком — иначе Tailwind не соберёт их. */
const SWATCH_CLASS: Record<PriorityColor, string> = {
  gray: 'bg-[rgb(var(--event-gray))]',
  blue: 'bg-[rgb(var(--event-blue))]',
  teal: 'bg-[rgb(var(--event-teal))]',
  green: 'bg-[rgb(var(--event-green))]',
  orange: 'bg-[rgb(var(--event-orange))]',
  red: 'bg-[rgb(var(--event-red))]',
  pink: 'bg-[rgb(var(--event-pink))]',
  purple: 'bg-[rgb(var(--event-purple))]',
};

const WEEKDAY_FULL = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
] as const;

export function TasksSection({ initial, saving, errors, onSave }: SectionFormProps<TaskSettings>) {
  const [draft, setDraft] = useState<TaskSettings>(initial);

  const setPriority = (
    priority: TaskPriority,
    changes: Partial<TaskSettings['priorities'][TaskPriority]>,
  ) =>
    setDraft((current) => ({
      ...current,
      priorities: {
        ...current.priorities,
        [priority]: { ...current.priorities[priority], ...changes },
      },
    }));

  const toggleDay = (day: number) =>
    setDraft((current) => ({
      ...current,
      workDays: current.workDays.includes(day)
        ? current.workDays.filter((item) => item !== day)
        : [...current.workDays, day].sort((a, b) => a - b),
    }));

  const emptyLabel = TASK_PRIORITIES.some((priority) => !draft.priorities[priority].label.trim());
  const noDays = draft.workDays.length === 0;

  const submit = () =>
    onSave({
      ...draft,
      priorities: Object.fromEntries(
        TASK_PRIORITIES.map((priority) => [
          priority,
          { ...draft.priorities[priority], label: draft.priorities[priority].label.trim() },
        ]),
      ) as TaskSettings['priorities'],
    });

  return (
    <SectionCard
      title="Задачи"
      description="Изменения сразу видны всем пользователям"
      dirty={!sameValue(draft, initial)}
      saving={saving}
      invalid={emptyLabel || noDays || !draft.defaultDeadlineTime}
      onSubmit={submit}
      onReset={() => setDraft(initial)}
    >
      <div className="flex flex-col gap-3">
        <GroupTitle hint="Название и цвет каждого из четырёх уровней">Уровни важности</GroupTitle>
        <ul className="flex flex-col gap-3">
          {TASK_PRIORITIES.map((priority) => {
            const value = draft.priorities[priority];
            const error =
              errors[`priorities.${priority}.label`] ??
              (value.label.trim() ? undefined : 'Укажите название');
            return (
              <li
                key={priority}
                className="flex flex-col gap-2.5 rounded-xl border bg-surface/40 p-3 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Input
                    aria-label={`Название уровня «${TASK_PRIORITY_LABELS[priority]}»`}
                    maxLength={30}
                    value={value.label}
                    aria-invalid={Boolean(error)}
                    onChange={(event) => setPriority(priority, { label: event.target.value })}
                  />
                  <FieldError message={error} />
                </div>
                <div
                  role="radiogroup"
                  aria-label={`Цвет уровня «${value.label || TASK_PRIORITY_LABELS[priority]}»`}
                  className="flex flex-wrap gap-1.5"
                >
                  {PRIORITY_COLORS.map((color) => {
                    const selected = value.color === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={PRIORITY_COLOR_LABELS[color]}
                        title={PRIORITY_COLOR_LABELS[color]}
                        onClick={() => setPriority(priority, { color })}
                        className={cn(
                          'flex size-7 items-center justify-center rounded-full text-primary-foreground transition',
                          SWATCH_CLASS[color],
                          selected
                            ? 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-surface'
                            : 'opacity-80 hover:opacity-100',
                        )}
                      >
                        {selected && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <Field
        label="Время срока по умолчанию"
        htmlFor="settings-deadline-time"
        hint="Подставляется, когда в задаче выбирают только дату"
        error={errors.defaultDeadlineTime}
        className="max-w-[220px]"
      >
        <Input
          id="settings-deadline-time"
          type="time"
          value={draft.defaultDeadlineTime}
          onChange={(event) => setDraft({ ...draft, defaultDeadlineTime: event.target.value })}
        />
      </Field>

      <div className="flex flex-col gap-2.5">
        <GroupTitle hint="Остальные дни считаются выходными в календаре, ганте и повторе «по будням»">
          Рабочие дни недели
        </GroupTitle>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Рабочие дни недели">
          {WEEKDAY_SHORT_LABELS.map((label, index) => {
            const day = index + 1;
            const active = draft.workDays.includes(day);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                aria-label={WEEKDAY_FULL[index]}
                onClick={() => toggleDay(day)}
                className={cn(
                  'h-9 min-w-11 rounded-full px-3 text-sm font-medium transition',
                  active
                    ? 'bg-accent/20 text-accent-text ring-1 ring-accent/30'
                    : 'bg-fill/15 text-muted-foreground hover:bg-fill/25',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        <FieldError message={noDays ? 'Выберите хотя бы один день' : errors.workDays} />
      </div>
    </SectionCard>
  );
}
