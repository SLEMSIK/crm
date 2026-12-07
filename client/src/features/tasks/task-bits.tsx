import { CalendarClock } from 'lucide-react';
import { TASK_STATUS_LABELS, type TaskPriority, type TaskStatus } from '@crm/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { usePriorityLabels } from '@/hooks/useSettings';
import { formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { PRIORITY_BADGE_CLASS, STATUS_VARIANT, deadlineTone, type DeadlineTone } from './task-meta';

export function PriorityBadge({
  priority,
  className,
}: {
  priority: TaskPriority;
  className?: string;
}) {
  const labels = usePriorityLabels();
  return (
    <Badge className={cn(PRIORITY_BADGE_CLASS[priority], className)}>{labels[priority]}</Badge>
  );
}

export function StatusBadge({ status, className }: { status: TaskStatus; className?: string }) {
  return (
    <Badge variant={STATUS_VARIANT[status]} className={className}>
      {TASK_STATUS_LABELS[status]}
    </Badge>
  );
}

const TONE_VARIANT: Record<DeadlineTone, BadgeVariant> = {
  overdue: 'danger',
  today: 'warning',
  tomorrow: 'success',
  neutral: 'neutral',
};

export function DeadlineChip({
  deadline,
  status,
  className,
}: {
  deadline: string | null;
  status: TaskStatus;
  className?: string;
}) {
  if (!deadline) {
    return <span className={cn('text-xs text-subtle-foreground', className)}>Без срока</span>;
  }
  return (
    <Badge variant={TONE_VARIANT[deadlineTone(deadline, status)]} className={className}>
      <CalendarClock aria-hidden />
      {formatDateTime(deadline)}
    </Badge>
  );
}
