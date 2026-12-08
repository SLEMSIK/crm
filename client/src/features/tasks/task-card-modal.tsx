import { useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  CornerLeftUp,
  Link2,
  MoreHorizontal,
  Pencil,
  SearchX,
  Trash2,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { TaskDetail, TaskTransition } from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { inputClasses } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { ChecklistSection } from './card/checklist-section';
import { CommentsTab } from './card/comments-tab';
import { AttachmentsSection, DescriptionSection, SubtasksSection } from './card/content-sections';
import { HistoryTab } from './card/history-tab';
import { TaskSidebar } from './card/sidebar';
import { TimeTab } from './card/time-tab';
import { useTaskCache } from './card/use-task-cache';
import { requestStatusChange } from './task-actions';
import { DeadlineChip, PriorityBadge, StatusBadge } from './task-bits';
import { useTaskUi } from './task-ui-store';

export interface TaskCardModalProps {
  taskId: string;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}

const ICON_BUTTON =
  'flex size-8 shrink-0 items-center justify-center rounded-full bg-fill/15 text-muted-foreground transition hover:bg-fill/25 hover:text-foreground disabled:pointer-events-none disabled:opacity-40';

function isAccessError(error: unknown): boolean {
  return isApiError(error) && (error.status === 403 || error.status === 404);
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]') !== null
  );
}

/** Название: по клику превращается в поле (если есть право редактировать). */
function TitleField({
  task,
  editing,
  onEditingChange,
}: {
  task: TaskDetail;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const { setDetail, refresh, fail } = useTaskCache(task.id);
  const [draft, setDraft] = useState(task.title);
  const cancelled = useRef(false);

  const save = () => {
    onEditingChange(false);
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    const title = draft.trim();
    if (!title || title === task.title) return;
    tasksApi
      .update(task.id, { title })
      .then((updated) => {
        setDetail(updated);
        void refresh();
      })
      .catch((error: unknown) => fail(error, 'Не удалось переименовать задачу'));
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={300}
        aria-label="Название задачи"
        className={cn(inputClasses, 'h-10 text-[17px] font-semibold')}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            cancelled.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    );
  }

  if (!task.permissions.canEdit) {
    return (
      <DialogPrimitive.Title className="break-words text-[19px] font-semibold leading-snug">
        {task.title}
      </DialogPrimitive.Title>
    );
  }

  return (
    <DialogPrimitive.Title className="text-[19px] font-semibold leading-snug">
      <button
        type="button"
        title="Нажмите, чтобы переименовать"
        className="-mx-1.5 rounded-md px-1.5 text-left transition hover:bg-fill/10 [overflow-wrap:anywhere]"
        onClick={() => {
          setDraft(task.title);
          onEditingChange(true);
        }}
      >
        {task.title}
      </button>
    </DialogPrimitive.Title>
  );
}

function StatusActions({ task }: { task: TaskDetail }) {
  const [pending, setPending] = useState<TaskTransition['action'] | null>(null);
  const transitions = task.permissions.transitions;
  if (transitions.length === 0) return null;

  const run = async (transition: TaskTransition) => {
    setPending(transition.action);
    await requestStatusChange(task, transition);
    setPending(null);
  };

  return (
    <div className="flex flex-wrap gap-2">
      {transitions.map((transition, index) => (
        <Button
          key={`${transition.action}-${transition.to}`}
          size="sm"
          variant={index === 0 ? 'primary' : 'secondary'}
          loading={pending === transition.action}
          disabled={pending !== null}
          onClick={() => void run(transition)}
        >
          {transition.label}
        </Button>
      ))}
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="grid gap-6 px-5 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_18rem]" aria-busy>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-28" />
        <Skeleton className="h-20" />
        <Skeleton className="h-40" />
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}

function CardBody({ task }: { task: TaskDetail }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState('comments');

  return (
    <div className="grid gap-x-8 gap-y-6 px-5 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex min-w-0 flex-col gap-6">
        {task.parent && (
          <button
            type="button"
            className="flex w-fit max-w-full items-center gap-1.5 rounded-md text-[13px] text-accent-text hover:underline"
            onClick={() => navigate(`/tasks/${task.parent?.id ?? ''}`)}
          >
            <CornerLeftUp className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Подзадача для «{task.parent.title}»</span>
          </button>
        )}
        <DescriptionSection task={task} />
        <AttachmentsSection task={task} />
        <ChecklistSection task={task} />
        <SubtasksSection task={task} />
      </div>

      <aside className="rounded-2xl border bg-fill/5 p-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
        <TaskSidebar task={task} />
      </aside>

      <Tabs value={tab} onValueChange={setTab} className="min-w-0 lg:col-start-1">
        <TabsList>
          <TabsTrigger value="comments">
            Комментарии
            {task.commentsCount > 0 && (
              <span className="ml-1.5 text-xs text-subtle-foreground">{task.commentsCount}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="history">История</TabsTrigger>
          <TabsTrigger value="time">Время</TabsTrigger>
        </TabsList>
        <TabsContent value="comments" className="pt-4">
          <CommentsTab taskId={task.id} canComment={task.permissions.canComment} />
        </TabsContent>
        <TabsContent value="history" className="pt-4">
          <HistoryTab taskId={task.id} />
        </TabsContent>
        <TabsContent value="time" className="pt-4">
          <TimeTab taskId={task.id} canWork={task.permissions.canWork} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** Карточка задачи: большое окно на десктопе, полноэкранный лист на телефоне. */
export function TaskCardModal({ taskId, onClose, onPrev, onNext }: TaskCardModalProps) {
  const queryClient = useQueryClient();
  const openEdit = useTaskUi((state) => state.openEdit);
  const openCreate = useTaskUi((state) => state.openCreate);
  const contentRef = useRef<HTMLDivElement>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const query = useQuery({
    queryKey: taskKeys.detail(taskId),
    queryFn: () => tasksApi.get(taskId),
    retry: (count, error) => !isAccessError(error) && count < 2,
  });
  const task = query.data;

  useEffect(() => {
    setEditingTitle(false);
    setConfirmDelete(false);
  }, [taskId]);

  // ← / → листают задачи, когда фокус не в поле ввода и поверх карточки нет другого окна.
  useEffect(() => {
    if (!onPrev && !onNext) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      const target = event.target;
      const inside =
        target === document.body ||
        (target instanceof Node && contentRef.current?.contains(target) === true);
      if (!inside) return;
      const handler = event.key === 'ArrowLeft' ? onPrev : onNext;
      if (handler) {
        event.preventDefault();
        handler();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onPrev, onNext]);

  const remove = useMutation({
    mutationFn: () => tasksApi.remove(taskId),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success('Задача удалена');
      onClose();
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить задачу')),
  });

  const copyLink = () => {
    const url = `${window.location.origin}/tasks/${taskId}`;
    navigator.clipboard.writeText(url).then(
      () => toast.success('Ссылка скопирована'),
      () => toast.error('Не удалось скопировать ссылку'),
    );
  };

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay/40 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          ref={contentRef}
          onEscapeKeyDown={(event) => {
            // Esc в поле названия отменяет правку, а не закрывает карточку.
            if (editingTitle) event.preventDefault();
          }}
          className={cn(
            'glass-strong fixed z-50 flex flex-col text-foreground outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out',
            'inset-0 rounded-none data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
            'md:inset-auto md:left-1/2 md:top-1/2 md:h-[min(92dvh,960px)] md:w-[calc(100vw-3rem)] md:max-w-6xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:data-[state=closed]:fade-out-0 md:data-[state=open]:fade-in-0 md:data-[state=closed]:zoom-out-95 md:data-[state=open]:zoom-in-95 md:data-[state=closed]:slide-out-to-bottom-0 md:data-[state=open]:slide-in-from-bottom-0',
          )}
        >
          <header className="pt-safe-4 flex shrink-0 flex-col gap-3 border-b px-5 pb-4 sm:px-6">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                {task ? (
                  <TitleField
                    key={task.id}
                    task={task}
                    editing={editingTitle}
                    onEditingChange={setEditingTitle}
                  />
                ) : (
                  <DialogPrimitive.Title className="text-[19px] font-semibold leading-snug">
                    {query.isError ? 'Задача недоступна' : 'Загрузка задачи…'}
                  </DialogPrimitive.Title>
                )}
                <DialogPrimitive.Description className="sr-only">
                  Карточка задачи
                </DialogPrimitive.Description>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {(onPrev || onNext) && (
                  <>
                    <button
                      type="button"
                      className={ICON_BUTTON}
                      aria-label="Предыдущая задача"
                      title="Предыдущая задача (←)"
                      disabled={!onPrev}
                      onClick={onPrev}
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={ICON_BUTTON}
                      aria-label="Следующая задача"
                      title="Следующая задача (→)"
                      disabled={!onNext}
                      onClick={onNext}
                    >
                      <ChevronRight className="size-4" aria-hidden />
                    </button>
                  </>
                )}
                {task && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className={ICON_BUTTON} aria-label="Действия с задачей">
                        <MoreHorizontal className="size-4" aria-hidden />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      {task.permissions.canEdit && (
                        <DropdownMenuItem onSelect={() => openEdit(task.id)}>
                          <Pencil aria-hidden />
                          Редактировать
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => openCreate({ templateId: task.id })}>
                        <CopyPlus aria-hidden />
                        Создать по образцу
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={copyLink}>
                        <Link2 aria-hidden />
                        Скопировать ссылку
                      </DropdownMenuItem>
                      {task.permissions.canDelete && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem destructive onSelect={() => setConfirmDelete(true)}>
                            <Trash2 aria-hidden />
                            Удалить
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                <DialogPrimitive.Close className={ICON_BUTTON} aria-label="Закрыть">
                  <X className="size-4" aria-hidden />
                </DialogPrimitive.Close>
              </div>
            </div>

            {task && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <StatusBadge status={task.status} />
                <PriorityBadge priority={task.priority} />
                <DeadlineChip deadline={task.deadline} status={task.status} />
                <div className="sm:ml-auto">
                  <StatusActions task={task} />
                </div>
              </div>
            )}
          </header>

          <div className="scrollbar-thin pb-safe-4 min-h-0 flex-1 overflow-y-auto">
            {task ? (
              <CardBody key={task.id} task={task} />
            ) : query.isError ? (
              <EmptyState
                icon={SearchX}
                className="h-full"
                title={
                  isAccessError(query.error)
                    ? 'Задача не найдена или нет доступа'
                    : 'Не удалось загрузить задачу'
                }
                description={
                  isAccessError(query.error)
                    ? 'Возможно, её удалили или вас нет среди участников.'
                    : getErrorMessage(query.error, 'Проверьте соединение и попробуйте ещё раз.')
                }
                action={
                  isAccessError(query.error) ? (
                    <Button variant="secondary" onClick={onClose}>
                      Закрыть
                    </Button>
                  ) : (
                    <Button variant="secondary" onClick={() => void query.refetch()}>
                      Повторить
                    </Button>
                  )
                }
              />
            ) : (
              <CardSkeleton />
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Удалить задачу?"
        description={
          task
            ? `«${task.title}» будет удалена вместе с подзадачами, комментариями и учтённым временем.`
            : undefined
        }
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </DialogPrimitive.Root>
  );
}
