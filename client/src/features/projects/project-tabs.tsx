import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  CalendarClock,
  CalendarPlus,
  Download,
  FileText,
  MapPin,
  Pencil,
  Plus,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DAY_MS,
  PROJECT_STATUS_LABELS,
  TASK_STATUS_GROUPS,
  TASK_STATUS_GROUP_LABELS,
  addDays,
  fullName,
  startOfMoscowDay,
  type ChatDetail,
  type EventOccurrenceDto,
  type ProjectDetail,
  type TaskListParams,
  type TaskStatusGroup,
} from '@crm/shared';
import { calendarKeys } from '@/api/calendar';
import { taskKeys, tasksApi } from '@/api/tasks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { EventCardModal, type EventTargetRef } from '@/features/calendar/event-card-modal';
import { EventFormModal, type EventFormState } from '@/features/calendar/event-form-modal';
import { messengerKeys } from '@/features/messenger/api';
import { InfoAttachments } from '@/features/messenger/info-attachments';
import { Members } from '@/features/messenger/info-panel';
import { AddMembersModal } from '@/features/messenger/info-settings';
import { TaskCardModal } from '@/features/tasks/task-card-modal';
import { TaskTile, TaskTileSkeleton } from '@/features/tasks/task-tile';
import { useTaskUi } from '@/features/tasks/task-ui-store';
import { formatDate, formatDateTime, formatTime, toMoscow } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';
import { projectKeys, projectsApi } from './api';
import { ProjectFormModal } from './project-form-modal';

const GREEN_BUTTON =
  'border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25';

const PAGE = 30;
/** Вкладка «Встречи» показывает ближайшие 90 дней. */
const MEETINGS_DAYS = 90;

function Empty({ children }: { children: string }) {
  return <p className="px-2 py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

function Pane({ children }: { children: React.ReactNode }) {
  return (
    <div className="scrollbar-thin pb-safe-4 min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
      {children}
    </div>
  );
}

function MoreButton({
  query,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
}) {
  if (!query.hasNextPage) return null;
  return (
    <div className="flex justify-center pt-3">
      <Button
        variant="secondary"
        size="sm"
        loading={query.isFetchingNextPage}
        onClick={() => void query.fetchNextPage()}
      >
        Показать ещё
      </Button>
    </div>
  );
}

// ───── Задачи ─────

export function ProjectTasksTab({ project }: { project: ProjectDetail }) {
  const openCreate = useTaskUi((state) => state.openCreate);
  const [group, setGroup] = useState<TaskStatusGroup>('active');
  const [taskId, setTaskId] = useState<string | null>(null);

  const params: TaskListParams = { projectId: project.id, statusGroup: group, limit: PAGE };
  // Ключ начинается с 'tasks' — событие task:changed обновляет список само.
  const query = useInfiniteQuery({
    queryKey: taskKeys.list({ ...params, scope: 'project-tab' }),
    queryFn: ({ pageParam }) => tasksApi.list({ ...params, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const total = query.data?.pages[0]?.total ?? 0;

  return (
    <Pane>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Статус задач"
          className="flex rounded-lg border bg-surface/50 p-0.5"
        >
          {TASK_STATUS_GROUPS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={group === value}
              onClick={() => setGroup(value)}
              className={cn(
                'rounded-md px-2.5 py-1 text-[13px] font-medium transition',
                group === value
                  ? 'bg-accent/15 text-accent-text'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {TASK_STATUS_GROUP_LABELS[value]}
            </button>
          ))}
        </div>
        {query.isSuccess && <span className="text-[13px] text-muted-foreground">{total}</span>}
        {project.can.createItems && (
          <Button
            size="sm"
            className={cn('ml-auto', GREEN_BUTTON)}
            onClick={() => openCreate({ projectId: project.id })}
          >
            <Plus aria-hidden />
            Создать задачу
          </Button>
        )}
      </div>

      {query.isPending ? (
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          <TaskTileSkeleton />
          <TaskTileSkeleton />
          <TaskTileSkeleton />
        </div>
      ) : query.isError ? (
        <Empty>{getErrorMessage(query.error, 'Не удалось загрузить задачи')}</Empty>
      ) : items.length === 0 ? (
        <Empty>
          {group === 'done' ? 'Завершённых задач пока нет' : 'В проекте пока нет задач'}
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {items.map((task) => (
              <TaskTile key={task.id} task={task} onOpen={setTaskId} />
            ))}
          </div>
          <MoreButton query={query} />
        </>
      )}

      {taskId && <TaskCardModal taskId={taskId} onClose={() => setTaskId(null)} />}
    </Pane>
  );
}

// ───── Встречи ─────

function eventTime(event: EventOccurrenceDto): string {
  if (event.allDay) return 'Весь день';
  const sameDay = formatDate(event.start) === formatDate(event.end);
  return sameDay
    ? `${formatDateTime(event.start)} – ${formatTime(toMoscow(new Date(event.end)))}`
    : `${formatDateTime(event.start)} – ${formatDateTime(event.end)}`;
}

let formKey = 0;

export function ProjectMeetingsTab({
  project,
  chat,
  meId,
}: {
  project: ProjectDetail;
  chat: ChatDetail;
  meId: string;
}) {
  const [target, setTarget] = useState<EventTargetRef | null>(null);
  const [form, setForm] = useState<EventFormState | null>(null);

  const { from, to } = useMemo(() => {
    const start = startOfMoscowDay(new Date());
    return { from: start.toISOString(), to: addDays(start, MEETINGS_DAYS).toISOString() };
  }, []);
  // Ключ под префиксом событий календаря — event:changed обновляет вкладку.
  const query = useQuery({
    queryKey: [...calendarKeys.eventsAll, 'project', project.id, from, to],
    queryFn: () => projectsApi.events(project.id, from, to),
  });

  const days = useMemo(() => {
    const result: { day: string; events: EventOccurrenceDto[] }[] = [];
    for (const event of query.data ?? []) {
      const day = formatDate(event.start);
      const last = result[result.length - 1];
      if (last && last.day === day) last.events.push(event);
      else result.push({ day, events: [event] });
    }
    return result;
  }, [query.data]);

  const create = () => {
    const now = Date.now();
    const hour = 3_600_000;
    const start = new Date(Math.ceil(now / hour) * hour);
    setForm({
      mode: 'create',
      key: (formKey += 1),
      defaults: {
        start,
        end: new Date(start.getTime() + hour),
        allDay: false,
        expanded: true,
        participantIds: chat.members.map((member) => member.user.id).filter((id) => id !== meId),
        projectId: project.id,
      },
    });
  };

  return (
    <Pane>
      <div className="mb-3 flex items-center gap-2">
        <p className="text-[13px] text-muted-foreground">Ближайшие {MEETINGS_DAYS} дней</p>
        {project.can.createItems && (
          <Button size="sm" className={cn('ml-auto', GREEN_BUTTON)} onClick={create}>
            <CalendarPlus aria-hidden />
            Назначить встречу
          </Button>
        )}
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : query.isError ? (
        <Empty>{getErrorMessage(query.error, 'Не удалось загрузить встречи')}</Empty>
      ) : days.length === 0 ? (
        <Empty>Встреч в ближайшее время нет</Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {days.map(({ day, events }) => (
            <section key={day}>
              <h3 className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {day}
              </h3>
              <ul className="flex flex-col gap-2">
                {events.map((event) => (
                  <li key={event.key}>
                    <button
                      type="button"
                      onClick={() =>
                        setTarget({ id: event.id, occurrenceStart: event.occurrenceStart })
                      }
                      className="flex w-full items-start gap-3 rounded-xl border bg-surface/80 px-3 py-2.5 text-left shadow-glass-sm transition hover:shadow-glass-md"
                    >
                      <span
                        className="mt-1 size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: `rgb(var(--event-${event.color}))` }}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{event.title}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock className="size-3.5" aria-hidden />
                            {eventTime(event)}
                          </span>
                          {event.location && (
                            <span className="inline-flex min-w-0 items-center gap-1">
                              <MapPin className="size-3.5 shrink-0" aria-hidden />
                              <span className="truncate">{event.location}</span>
                            </span>
                          )}
                          <span>Организатор: {fullName(event.organizer)}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {target && (
        <EventCardModal
          key={`${target.id}:${target.occurrenceStart ?? ''}`}
          target={target}
          onClose={() => setTarget(null)}
          onEdit={(event, scope) => {
            setTarget(null);
            setForm({ mode: 'edit', event, scope, key: (formKey += 1) });
          }}
        />
      )}
      {form && <EventFormModal key={form.key} state={form} onClose={() => setForm(null)} />}
    </Pane>
  );
}

// ───── Файлы ─────

function TaskFiles({ project }: { project: ProjectDetail }) {
  const [taskId, setTaskId] = useState<string | null>(null);
  // Ключ под префиксом задач: вложение меняется вместе с задачей.
  const query = useInfiniteQuery({
    queryKey: [...taskKeys.all, 'project-files', project.id],
    queryFn: ({ pageParam }) => projectsApi.taskFiles(project.id, pageParam, PAGE),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  if (query.isPending) return <Skeleton className="h-12 w-full" />;
  if (query.isError) {
    return <Empty>{getErrorMessage(query.error, 'Не удалось загрузить файлы')}</Empty>;
  }
  if (items.length === 0) {
    return <p className="px-1 py-3 text-[13px] text-muted-foreground">Файлов в задачах пока нет</p>;
  }
  return (
    <>
      <ul className="flex flex-col">
        {items.map(({ file, task, uploadedBy }) => (
          <li key={file.id} className="flex items-center gap-2.5 rounded-md px-1.5 py-1.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent-text">
              <FileText className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{file.originalName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {formatFileSize(file.size)} · {formatDate(file.createdAt)}
                {uploadedBy ? ` · ${fullName(uploadedBy)}` : ''} ·{' '}
                <button
                  type="button"
                  className="text-accent-text hover:underline"
                  onClick={() => setTaskId(task.id)}
                >
                  {task.title}
                </button>
              </span>
            </span>
            <a
              href={fileUrl(file.id, 'download')}
              download={file.originalName}
              aria-label={`Скачать ${file.originalName}`}
              title="Скачать"
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
            >
              <Download className="size-4" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      <MoreButton query={query} />
      {taskId && <TaskCardModal taskId={taskId} onClose={() => setTaskId(null)} />}
    </>
  );
}

export function ProjectFilesTab({
  project,
  chat,
  onOpenMessage,
}: {
  project: ProjectDetail;
  chat: ChatDetail;
  onOpenMessage: (messageId: string) => void;
}) {
  return (
    <Pane>
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <section>
          <h3 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Из чата
          </h3>
          <InfoAttachments chat={chat} onOpenMessage={onOpenMessage} />
        </section>
        <section>
          <h3 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Из задач
          </h3>
          <TaskFiles project={project} />
        </section>
      </div>
    </Pane>
  );
}

// ───── Участники и сведения ─────

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

function projectDates(project: ProjectDetail): string {
  if (project.startDate && project.endDate) {
    return `${formatDate(project.startDate)} – ${formatDate(project.endDate)}`;
  }
  if (project.startDate) return `с ${formatDate(project.startDate)}`;
  if (project.endDate) return `до ${formatDate(project.endDate)}`;
  return 'Не заданы';
}

export function ProjectMembersTab({ project, chat }: { project: ProjectDetail; chat: ChatDetail }) {
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const archived = project.status === 'archived';

  const archive = useMutation({
    mutationFn: () => projectsApi.setArchived(project.id, !archived),
    onSuccess: (saved) => {
      queryClient.setQueryData(projectKeys.byChat(saved.chatId), saved);
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chat(saved.chatId) });
      setConfirmArchive(false);
      toast.success(archived ? 'Проект возвращён из архива' : 'Проект отправлен в архив');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось изменить проект')),
  });

  const overdue =
    !archived && project.endDate && new Date(project.endDate).getTime() + DAY_MS < Date.now();

  return (
    <Pane>
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <section className="rounded-xl border bg-surface/60 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span
              className="size-3 shrink-0 rounded-full"
              style={{ backgroundColor: `rgb(var(--event-${project.color}))` }}
              aria-hidden
            />
            <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{project.name}</h3>
            <Badge variant={archived ? 'neutral' : 'success'}>
              {PROJECT_STATUS_LABELS[project.status]}
            </Badge>
          </div>
          <dl className="flex flex-col gap-2">
            <InfoRow label="Описание">
              {project.description ? (
                <span className="whitespace-pre-wrap">{project.description}</span>
              ) : (
                <span className="text-muted-foreground">Не указано</span>
              )}
            </InfoRow>
            <InfoRow label="Контрагент">
              {project.counterparty?.name ?? (
                <span className="text-muted-foreground">Не указан</span>
              )}
            </InfoRow>
            <InfoRow label="Сроки">
              <span className={cn(overdue && 'text-danger-text')}>{projectDates(project)}</span>
            </InfoRow>
            <InfoRow label="Владелец">{project.owner ? fullName(project.owner) : '—'}</InfoRow>
            <InfoRow label="Создан">{formatDate(project.createdAt)}</InfoRow>
            {project.archivedAt && (
              <InfoRow label="В архиве с">{formatDate(project.archivedAt)}</InfoRow>
            )}
          </dl>
          {(project.can.edit || project.can.archive) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {project.can.edit && (
                <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
                  <Pencil aria-hidden />
                  Изменить
                </Button>
              )}
              {project.can.archive && (
                <Button variant="secondary" size="sm" onClick={() => setConfirmArchive(true)}>
                  {archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
                  {archived ? 'Вернуть из архива' : 'В архив'}
                </Button>
              )}
            </div>
          )}
        </section>

        <section className="rounded-xl border bg-surface/60 p-3">
          <div className="mb-2 flex items-center gap-2 px-1">
            <h3 className="flex-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Участники · {chat.membersCount}
            </h3>
            {chat.can.invite && (
              <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
                <UserPlus aria-hidden />
                Добавить
              </Button>
            )}
          </div>
          <Members chat={chat} />
        </section>
      </div>

      <ProjectFormModal open={editOpen} onOpenChange={setEditOpen} project={project} />
      <AddMembersModal chat={chat} open={addOpen} onOpenChange={setAddOpen} />
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={archived ? 'Вернуть проект из архива?' : 'Отправить проект в архив?'}
        description={
          archived
            ? 'В чат снова можно будет писать, а в проект — добавлять задачи и встречи.'
            : 'Чат станет доступен только для чтения, новые задачи и встречи добавить будет нельзя. Проект можно вернуть из архива.'
        }
        confirmLabel={archived ? 'Вернуть' : 'В архив'}
        loading={archive.isPending}
        onConfirm={() => archive.mutate()}
      />
    </Pane>
  );
}
