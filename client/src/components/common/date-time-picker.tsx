import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { CalendarDays, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { inputClasses } from '@/components/ui/input';
import { formatDate, formatDateTime, formatTime, fromMoscow, toMoscow } from '@/lib/dates';
import { cn } from '@/lib/utils';

interface DateTimePickerProps {
  value: Date | null;
  onChange: (value: Date | null) => void;
  /** Показывать выбор времени. По умолчанию — да. */
  withTime?: boolean;
  /** Время по умолчанию при выборе дня, «ЧЧ:ММ». */
  defaultTime?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
}

function parseTime(value: string): { hours: number; minutes: number } {
  const [hours, minutes] = value.split(':').map(Number);
  return {
    hours: Number.isFinite(hours) ? (hours as number) : 0,
    minutes: Number.isFinite(minutes) ? (minutes as number) : 0,
  };
}

/**
 * Выбор даты и времени на русском. Время — московское: календарь работает
 * с «настенными» датами, а наружу отдаётся точный момент времени.
 */
export function DateTimePicker({
  value,
  onChange,
  withTime = true,
  defaultTime = '19:00',
  placeholder = 'Выберите дату',
  clearable = true,
  disabled,
  id,
  className,
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const clock = value ? toMoscow(value) : null;
  // Локальная дата с теми же числами, что на московских часах — только для отрисовки календаря
  const selectedDay = clock ? new Date(clock.year, clock.month, clock.day) : undefined;
  const time = clock ? formatTime(clock) : defaultTime;

  const handleDay = (day: Date | undefined) => {
    if (!day) return;
    const { hours, minutes } = withTime ? parseTime(time) : { hours: 0, minutes: 0 };
    onChange(
      fromMoscow({
        year: day.getFullYear(),
        month: day.getMonth(),
        day: day.getDate(),
        hours,
        minutes,
      }),
    );
    if (!withTime) setOpen(false);
  };

  const handleTime = (next: string) => {
    if (!next) return;
    const base = clock ?? toMoscow(new Date());
    onChange(fromMoscow({ ...base, ...parseTime(next) }));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          className={cn(inputClasses, 'items-center gap-2 text-left', className)}
        >
          <CalendarDays className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
          <span className={cn('flex-1 truncate', !value && 'text-subtle-foreground')}>
            {value ? (withTime ? formatDateTime(value) : formatDate(value)) : placeholder}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-3">
        <DayPicker
          mode="single"
          locale={ru}
          weekStartsOn={1}
          showOutsideDays
          selected={selectedDay}
          defaultMonth={selectedDay}
          onSelect={handleDay}
          classNames={{
            root: 'text-sm',
            months: 'relative',
            month: 'flex flex-col gap-2',
            month_caption: 'flex h-9 items-center justify-center font-semibold capitalize',
            nav: 'absolute inset-x-0 top-0 flex h-9 items-center justify-between',
            button_previous:
              'flex size-8 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground',
            button_next:
              'flex size-8 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground',
            chevron: 'size-4 fill-current',
            month_grid: 'border-collapse',
            weekday: 'size-9 text-xs font-medium text-subtle-foreground',
            day: 'size-9 p-0 text-center',
            day_button:
              'flex size-9 items-center justify-center rounded-full transition hover:bg-fill/15',
            today: 'font-semibold text-accent-text',
            selected:
              '[&>button]:bg-primary [&>button]:font-semibold [&>button]:text-primary-foreground [&>button:hover]:bg-primary',
            outside: 'text-subtle-foreground opacity-60',
            disabled: 'pointer-events-none opacity-40',
          }}
        />
        <div className="mt-3 flex items-center gap-2 border-t pt-3">
          {withTime && (
            <label className="flex flex-1 items-center gap-2 text-[13px] text-muted-foreground">
              Время
              <input
                type="time"
                value={time}
                onChange={(event) => handleTime(event.target.value)}
                className={cn(inputClasses, 'h-9 w-28 px-2')}
              />
            </label>
          )}
          {clearable && value && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              <X aria-hidden />
              Очистить
            </Button>
          )}
          <Button
            size="sm"
            className={cn(!(clearable && value) && 'ml-auto')}
            onClick={() => setOpen(false)}
          >
            Готово
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
