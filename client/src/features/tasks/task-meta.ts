import { addDays, deadlineBoundaries, type TaskPriority, type TaskStatus } from '@crm/shared';
import type { BadgeVariant } from '@/components/ui/badge';

/**
 * Фон цветной полосы/точки важности. Сам цвет задаётся в настройках системы
 * и приходит через CSS-переменные --priority-<уровень>.
 */
export const PRIORITY_BAR_CLASS: Record<TaskPriority, string> = {
  low: 'bg-[rgb(var(--priority-low))]',
  normal: 'bg-[rgb(var(--priority-normal))]',
  high: 'bg-[rgb(var(--priority-high))]',
  critical: 'bg-[rgb(var(--priority-critical))]',
};

/** Цвет бейджа важности: полупрозрачный фон и читаемый текст того же оттенка. */
export const PRIORITY_BADGE_CLASS: Record<TaskPriority, string> = {
  low: 'bg-[rgb(var(--priority-low)/0.16)] text-[color:color-mix(in_srgb,rgb(var(--priority-low))_var(--event-ink-mix),rgb(var(--foreground)))]',
  normal:
    'bg-[rgb(var(--priority-normal)/0.16)] text-[color:color-mix(in_srgb,rgb(var(--priority-normal))_var(--event-ink-mix),rgb(var(--foreground)))]',
  high: 'bg-[rgb(var(--priority-high)/0.16)] text-[color:color-mix(in_srgb,rgb(var(--priority-high))_var(--event-ink-mix),rgb(var(--foreground)))]',
  critical:
    'bg-[rgb(var(--priority-critical)/0.16)] text-[color:color-mix(in_srgb,rgb(var(--priority-critical))_var(--event-ink-mix),rgb(var(--foreground)))]',
};

export const STATUS_VARIANT: Record<TaskStatus, BadgeVariant> = {
  new: 'neutral',
  in_progress: 'accent',
  review: 'warning',
  done: 'success',
};

export type DeadlineTone = 'overdue' | 'today' | 'tomorrow' | 'neutral';

/** Тон чипа срока: просрочено — красный, сегодня — оранжевый, завтра — зелёный. */
export function deadlineTone(
  deadline: string | null,
  status: TaskStatus,
  now: Date = new Date(),
): DeadlineTone {
  if (!deadline || status === 'done') return 'neutral';
  const time = new Date(deadline).getTime();
  const bounds = deadlineBoundaries(now);
  if (time < now.getTime()) return 'overdue';
  if (time < bounds.todayEnd.getTime()) return 'today';
  if (time < addDays(bounds.todayEnd, 1).getTime()) return 'tomorrow';
  return 'neutral';
}
