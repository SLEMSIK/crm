import { usePriorityLabels } from '@/hooks/useSettings';
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { FolderKanban, Play, Repeat, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  RECURRENCE_FREQUENCY_LABELS,
  TASK_PRIORITIES,
  formatMinutes,
  type TaskDetail,
  type TaskPriority,
  type UpdateTaskInput,
  type UserBrief,
} from '@crm/shared';
import { taskKeys, tasksApi, timeApi } from '@/api/tasks';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserCell } from '@/components/common/user-cell';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { SimpleSelect } from '@/components/ui/select';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { DeadlineChip, PriorityBadge } from '../task-bits';
import { formatElapsed, useNow } from '../timer-utils';
import { RecurringDialog } from './recurring-dialog';
import { useTaskCache } from './use-task-cache';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-subtle-foreground">
        {label}
      </dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function People({ users, empty }: { users: UserBrief[]; empty: string }) {
  if (users.length === 0) return <span className="text-subtle-foreground">{empty}</span>;
  return (
    <ul className="flex flex-col gap-2">
      {users.map((user) => (
        <li key={user.id}>
          <UserCell user={user} size="sm" secondary="" />
        </li>
      ))}
    </ul>
  );
}

/** Учёт времени: таймер «Старт / Стоп», факт / план, прогресс. */
function TimeBlock({ task }: { task: TaskDetail }) {
  const queryClient = useQueryClient();
  const canWork = task.permissions.canWork;
  const timer = useQuery({ queryKey: taskKeys.timer, queryFn: timeApi.active });
  const running = timer.data?.taskId === task.id ? timer.data : null;
  const now = useNow(1000, Boolean(running));

  const settle = () => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.timer });
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  };

  const start = useMutation({
    mutationFn: () => timeApi.start(task.id),
    onSuccess: (active) => {
      queryClient.setQueryData(taskKeys.timer, active);
      settle();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось запустить таймер')),
  });
  const stop = useMutation({
    mutationFn: timeApi.stop,
    onSuccess: () => {
      queryClient.setQueryData(taskKeys.timer, null);
      settle();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось остановить таймер')),
  });

  const estimate = task.estimateMinutes;
  const ratio = estimate ? task.spentMinutes / estimate : 0;
  const over = Boolean(estimate) && ratio > 1;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className={cn('font-semibold', over && 'text-danger-text')}>
          {formatMinutes(task.spentMinutes)}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {estimate ? `из ${formatMinutes(estimate)}` : 'план не задан'}
        </span>
      </div>
      {estimate ? (
        <div
          className="h-1.5 overflow-hidden rounded-full bg-fill/15"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={estimate}
          aria-valuenow={Math.min(task.spentMinutes, estimate)}
          aria-label="Учтённое время от плана"
        >
          <div
            className={cn(
              'h-full rounded-full transition-[width] duration-200',
              over ? 'bg-danger' : 'bg-accent',
            )}
            style={{ width: `${Math.min(100, ratio * 100)}%` }}
          />
        </div>
      ) : null}
      {canWork &&
        (running ? (
          <Button variant="danger" size="sm" onClick={() => stop.mutate()} loading={stop.isPending}>
            <Square aria-hidden />
            Стоп
            <span className="tabular-nums">
              {formatElapsed(now - new Date(running.start).getTime())}
            </span>
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => start.mutate()}
            loading={start.isPending}
            disabled={task.status === 'done'}
          >
            <Play aria-hidden />
            Старт
          </Button>
        ))}
      {canWork && !running && timer.data && (
        <p className="text-xs text-subtle-foreground">
          Идёт таймер по задаче «{timer.data.taskTitle}» — он остановится при старте.
        </p>
      )}
    </div>
  );
}

/** Правая колонка карточки: участники, срок, важность, регулярность, время, отдел, даты. */
export function TaskSidebar({ task }: { task: TaskDetail }) {
  const priorityLabels = usePriorityLabels();
  const priorityOptions = TASK_PRIORITIES.map((value) => ({ value, label: priorityLabels[value] }));
  const canEdit = task.permissions.canEdit;
  const { setDetail, refresh, fail } = useTaskCache(task.id);
  const [ruleOpen, setRuleOpen] = useState(false);

  const update = (input: UpdateTaskInput) => {
    tasksApi
      .update(task.id, input)
      .then((updated) => {
        setDetail(updated);
        void refresh();
      })
      .catch((error: unknown) => fail(error, 'Не удалось сохранить изменения'));
  };

  const rule = task.recurringRule;

  return (
    <dl className="flex flex-col gap-4">
      <Row label="Постановщик">
        {canEdit ? (
          <UserSelect
            value={task.creator.id}
            clearable={false}
            onChange={(creatorId) => {
              if (creatorId && creatorId !== task.creator.id) update({ creatorId });
            }}
          />
        ) : (
          <UserCell user={task.creator} size="sm" secondary="" />
        )}
      </Row>

      <Row label="Исполнители">
        {canEdit ? (
          <UserSelect
            multiple
            value={task.assignees.map((user) => user.id)}
            onChange={(assigneeIds) => {
              if (assigneeIds.length === 0) {
                toast.error('Нужен хотя бы один исполнитель');
                return;
              }
              update({ assigneeIds });
            }}
          />
        ) : (
          <People users={task.assignees} empty="Не назначены" />
        )}
      </Row>

      <Row label="Наблюдатели">
        {canEdit ? (
          <UserSelect
            multiple
            value={task.observers.map((user) => user.id)}
            onChange={(observerIds) => update({ observerIds })}
            placeholder="Добавить наблюдателя"
          />
        ) : (
          <People users={task.observers} empty="Нет" />
        )}
      </Row>

      <Row label="Крайний срок">
        {canEdit ? (
          <DateTimePicker
            value={task.deadline ? new Date(task.deadline) : null}
            onChange={(deadline) => update({ deadline: deadline ? deadline.toISOString() : null })}
            placeholder="Без срока"
          />
        ) : (
          <DeadlineChip deadline={task.deadline} status={task.status} />
        )}
      </Row>

      <Row label="Важность">
        {canEdit ? (
          <SimpleSelect
            value={task.priority}
            onValueChange={(priority) => update({ priority: priority as TaskPriority })}
            options={priorityOptions}
          />
        ) : (
          <PriorityBadge priority={task.priority} />
        )}
      </Row>

      {task.startDate && <Row label="Дата начала">{formatDateTime(task.startDate)}</Row>}

      {task.recurringRuleId && (
        <Row label="Регулярность">
          <button
            type="button"
            onClick={() => setRuleOpen(true)}
            className="flex items-center gap-2 rounded-md text-left text-accent-text hover:underline"
          >
            <Repeat className="size-4 shrink-0" aria-hidden />
            {rule
              ? `${RECURRENCE_FREQUENCY_LABELS[rule.frequency]}, ${rule.time}${rule.paused ? ' · на паузе' : ''}`
              : 'Шаблон регулярной задачи'}
          </button>
          {ruleOpen && (
            <RecurringDialog ruleId={task.recurringRuleId} onClose={() => setRuleOpen(false)} />
          )}
        </Row>
      )}

      <Row label="Учёт времени">
        <TimeBlock task={task} />
      </Row>

      {task.project && (
        <Row label="Проект">
          <Link
            to={`/messenger/${task.project.chatId}`}
            className="inline-flex max-w-full items-center gap-1.5 text-accent-text hover:underline"
          >
            <FolderKanban className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{task.project.name}</span>
          </Link>
        </Row>
      )}

      <Row label="Отдел">
        {task.departmentName ?? <span className="text-subtle-foreground">Без отдела</span>}
      </Row>

      <div className="flex flex-col gap-1 border-t pt-3 text-xs text-subtle-foreground">
        <span>Создана: {formatDateTime(task.createdAt)}</span>
        <span>Изменена: {formatDateTime(task.updatedAt)}</span>
        {task.completedAt && <span>Завершена: {formatDateTime(task.completedAt)}</span>}
      </div>
    </dl>
  );
}
