import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import {
  ArrowRight,
  CopyPlus,
  Ellipsis,
  FolderKanban,
  Link2,
  ListChecks,
  ListTree,
  MessageSquare,
  Paperclip,
  Repeat,
  Timer,
} from 'lucide-react';
import { fullName, type TaskListItem } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { requestStatusChange } from './task-actions';
import { DeadlineChip } from './task-bits';
import { PRIORITY_BAR_CLASS } from './task-meta';
import { useTaskUi } from './task-ui-store';
import { copyTaskLink } from './views/task-nav';

const MAX_ASSIGNEES = 3;

/** Меню «…» с быстрыми действиями: смена статуса по правам и копирование ссылки. */
export function TaskQuickMenu({ task, className }: { task: TaskListItem; className?: string }) {
  const openCreate = useTaskUi((state) => state.openCreate);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Действия с задачей «${task.title}»`}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-fill/20 hover:text-foreground',
            className,
          )}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Ellipsis className="size-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {task.permissions.transitions.map((transition) => (
          <DropdownMenuItem
            key={transition.to}
            onSelect={() => void requestStatusChange(task, transition)}
          >
            <ArrowRight aria-hidden />
            {transition.label}
          </DropdownMenuItem>
        ))}
        {task.permissions.transitions.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => openCreate({ templateId: task.id })}>
          <CopyPlus aria-hidden />
          Создать по образцу
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyTaskLink(task.id)}>
          <Link2 aria-hidden />
          Копировать ссылку
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Meta({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Paperclip;
  label: string;
  children?: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {children}
        <span className="sr-only">{label}</span>
      </span>
    </Tooltip>
  );
}

interface TaskTileProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  task: TaskListItem;
  /** Плитка «в воздухе» при перетаскивании. */
  dragging?: boolean;
  /** Приглушить (исходное место перетаскиваемой плитки, колонка «Завершены»). */
  dimmed?: boolean;
  onOpen?: (taskId: string) => void;
}

/** Карточка задачи в колонке — общая для видов «Сроки» и «Канбан». */
export const TaskTile = forwardRef<HTMLDivElement, TaskTileProps>(
  ({ task, dragging, dimmed, onOpen, className, ...props }, ref) => {
    const extraAssignees = task.assignees.length - MAX_ASSIGNEES;
    const timerRunning = task.activeTimerUserIds.length > 0;

    return (
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        aria-label={`Задача «${task.title}»`}
        onClick={() => onOpen?.(task.id)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onOpen?.(task.id);
          }
        }}
        className={cn(
          'group relative cursor-pointer overflow-hidden rounded-xl border bg-surface/80 py-2.5 pl-4 pr-2.5 text-left shadow-glass-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-glass-md motion-reduce:transition-none motion-reduce:hover:translate-y-0',
          dragging && 'rotate-1 cursor-grabbing shadow-glass-lg',
          dimmed && 'opacity-50',
          className,
        )}
        {...props}
      >
        <span
          className={cn('absolute inset-y-0 left-0 w-1', PRIORITY_BAR_CLASS[task.priority])}
          aria-hidden
        />

        <div className="flex items-start gap-1.5">
          <p
            className={cn(
              'line-clamp-3 min-w-0 flex-1 break-words text-sm font-medium leading-snug',
              task.status === 'done' && 'text-muted-foreground line-through',
            )}
          >
            {task.title}
          </p>
          {task.unreadComments > 0 && (
            <Tooltip label="Непрочитанные комментарии">
              <span className="mt-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center gap-0.5 rounded-full bg-success px-1.5 text-[11px] font-semibold text-background">
                <MessageSquare className="size-3" aria-hidden />
                {task.unreadComments > 99 ? '99+' : task.unreadComments}
                <span className="sr-only">непрочитанных комментариев</span>
              </span>
            </Tooltip>
          )}
          <TaskQuickMenu
            task={task}
            className="-mr-1 -mt-0.5 opacity-100 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <DeadlineChip deadline={task.deadline} status={task.status} />
          {task.checklistTotal > 0 && (
            <Meta icon={ListChecks} label="Чек-лист">
              <span className="tabular-nums">
                {task.checklistDone}/{task.checklistTotal}
              </span>
            </Meta>
          )}
          {task.attachmentsCount > 0 && (
            <Meta icon={Paperclip} label="Вложения">
              <span className="tabular-nums">{task.attachmentsCount}</span>
            </Meta>
          )}
          {task.subtasksCount > 0 && (
            <Meta icon={ListTree} label="Подзадачи">
              <span className="tabular-nums">
                {task.subtasksDone}/{task.subtasksCount}
              </span>
            </Meta>
          )}
          {task.recurringRuleId && <Meta icon={Repeat} label="Регулярная задача" />}
          {task.project && (
            <Meta icon={FolderKanban} label={`Проект: ${task.project.name}`}>
              <span className="max-w-[9rem] truncate">{task.project.name}</span>
            </Meta>
          )}
          {timerRunning && (
            <Tooltip label="Идёт таймер">
              <span className="flex items-center gap-1 text-xs font-medium text-danger-text">
                <Timer className="size-3.5 animate-pulse motion-reduce:animate-none" aria-hidden />
                <span className="sr-only">Идёт таймер</span>
              </span>
            </Tooltip>
          )}
        </div>

        <div className="mt-2.5 flex items-center gap-1.5">
          <Tooltip label={`Постановщик: ${fullName(task.creator)}`}>
            <span className="flex">
              <Avatar user={task.creator} size="xs" />
            </span>
          </Tooltip>
          <ArrowRight className="size-3 text-subtle-foreground" aria-hidden />
          <span className="flex -space-x-1.5">
            {task.assignees.slice(0, MAX_ASSIGNEES).map((assignee) => (
              <Tooltip key={assignee.id} label={`Исполнитель: ${fullName(assignee)}`}>
                <span className="flex rounded-full ring-2 ring-surface">
                  <Avatar user={assignee} size="xs" />
                </span>
              </Tooltip>
            ))}
          </span>
          {extraAssignees > 0 && (
            <span className="text-xs text-muted-foreground">+{extraAssignees}</span>
          )}
        </div>
      </div>
    );
  },
);
TaskTile.displayName = 'TaskTile';

export function TaskTileSkeleton() {
  return (
    <div className="space-y-2.5 rounded-xl border bg-surface/60 p-3">
      <div className="h-4 w-4/5 animate-pulse rounded bg-fill/20" />
      <div className="h-4 w-1/2 animate-pulse rounded bg-fill/20" />
      <div className="flex gap-1.5">
        <div className="size-6 animate-pulse rounded-full bg-fill/20" />
        <div className="size-6 animate-pulse rounded-full bg-fill/20" />
      </div>
    </div>
  );
}
