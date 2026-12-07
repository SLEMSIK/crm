import { useEffect, useId, useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { UserRound } from 'lucide-react';
import {
  CALENDAR_LAYERS,
  CALENDAR_LAYER_LABELS,
  type CalendarLayer,
  type UserDto,
} from '@crm/shared';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { fromMoscow, toMoscow } from '@/lib/dates';
import { cn } from '@/lib/utils';

export type LayerState = Record<CalendarLayer, boolean>;

interface CalendarSidebarProps {
  user: UserDto;
  /** Дата, к которой привязан основной календарь. */
  date: Date;
  onDateChange: (date: Date) => void;
  layers: LayerState;
  onToggleLayer: (layer: CalendarLayer) => void;
  /** Чей календарь открыт; null — свой. */
  viewUserId: string | null;
  onViewUserChange: (userId: string | null) => void;
}

/** Цветные точки слоёв (CSS-переменные темы). */
const LAYER_COLOR: Record<CalendarLayer, string> = {
  tasks: 'rgb(var(--warning))',
  mine: 'rgb(var(--event-blue))',
  department: 'rgb(var(--event-purple))',
};

const OTHER_LAYER_LABELS: Record<CalendarLayer, string> = {
  tasks: 'Задачи сотрудника',
  mine: 'События сотрудника',
  department: 'События его отдела',
};

const localDay = (date: Date) => {
  const clock = toMoscow(date);
  return new Date(clock.year, clock.month, clock.day);
};

/** Боковая колонка календаря: мини-календарь, слои и выбор сотрудника. */
export function CalendarSidebar({
  user,
  date,
  onDateChange,
  layers,
  onToggleLayer,
  viewUserId,
  onViewUserChange,
}: CalendarSidebarProps) {
  const ownerId = useId();
  const selected = localDay(date);
  const [month, setMonth] = useState(selected);
  const selectedKey = `${selected.getFullYear()}-${selected.getMonth()}`;
  useEffect(() => {
    setMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    // Мини-календарь следует за основным только при смене его месяца.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const canPickUser = user.role === 'admin' || (user.role === 'manager' && user.departmentId);
  const labels = viewUserId ? OTHER_LAYER_LABELS : CALENDAR_LAYER_LABELS;

  return (
    <div className="flex flex-col gap-5">
      <DayPicker
        mode="single"
        locale={ru}
        weekStartsOn={1}
        showOutsideDays
        month={month}
        onMonthChange={setMonth}
        selected={selected}
        today={localDay(new Date())}
        onSelect={(day) => {
          if (!day) return;
          onDateChange(
            fromMoscow({
              year: day.getFullYear(),
              month: day.getMonth(),
              day: day.getDate(),
              hours: 0,
              minutes: 0,
            }),
          );
        }}
        classNames={{
          root: 'text-[13px]',
          months: 'relative',
          month: 'flex flex-col gap-1.5',
          month_caption: 'flex h-8 items-center justify-center font-semibold capitalize',
          nav: 'absolute inset-x-0 top-0 flex h-8 items-center justify-between',
          button_previous:
            'flex size-7 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground',
          button_next:
            'flex size-7 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground',
          chevron: 'size-3.5 fill-current',
          month_grid: 'w-full border-collapse',
          weekday: 'h-7 text-[11px] font-medium text-subtle-foreground',
          day: 'p-0 text-center',
          day_button:
            'mx-auto flex size-8 items-center justify-center rounded-full transition hover:bg-fill/15',
          today: 'font-semibold text-danger-text',
          selected:
            '[&>button]:bg-primary [&>button]:font-semibold [&>button]:text-primary-foreground [&>button:hover]:bg-primary',
          outside: 'text-subtle-foreground opacity-60',
        }}
      />

      <div className="flex flex-col gap-1">
        <p className="px-1 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
          Слои
        </p>
        {CALENDAR_LAYERS.map((layer) => (
          <button
            key={layer}
            type="button"
            role="switch"
            aria-checked={layers[layer]}
            onClick={() => onToggleLayer(layer)}
            className="flex min-h-9 items-center gap-2.5 rounded-md px-1.5 text-left text-sm transition hover:bg-fill/10"
          >
            <span
              className={cn(
                'size-3.5 shrink-0 rounded-full border-2 transition',
                !layers[layer] && 'bg-transparent',
              )}
              style={{
                borderColor: LAYER_COLOR[layer],
                backgroundColor: layers[layer] ? LAYER_COLOR[layer] : undefined,
              }}
              aria-hidden
            />
            <span className={cn(!layers[layer] && 'text-subtle-foreground line-through')}>
              {labels[layer]}
            </span>
          </button>
        ))}
      </div>

      {canPickUser && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={ownerId}>Календарь сотрудника</Label>
          <UserSelect
            id={ownerId}
            value={viewUserId}
            onChange={(id) => onViewUserChange(id === user.id ? null : id)}
            placeholder="Мой календарь"
            departmentId={user.role === 'admin' ? undefined : (user.departmentId ?? undefined)}
          />
          {viewUserId && (
            <Button
              variant="secondary"
              size="sm"
              className="self-start"
              onClick={() => onViewUserChange(null)}
            >
              <UserRound aria-hidden />
              Вернуться к моему календарю
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
