import { useQuery } from '@tanstack/react-query';
import { ArrowRight, History } from 'lucide-react';
import { fullName, type HistoryEntryDto } from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { Avatar } from '@/components/ui/avatar';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';

const FIELD_LABELS: Record<string, string> = {
  title: 'Название',
  description: 'Описание',
  creator: 'Постановщик',
  creatorId: 'Постановщик',
  assignees: 'Исполнители',
  assigneeIds: 'Исполнители',
  observers: 'Наблюдатели',
  observerIds: 'Наблюдатели',
  startDate: 'Дата начала',
  deadline: 'Крайний срок',
  priority: 'Важность',
  status: 'Статус',
  parent: 'Родительская задача',
  parentId: 'Родительская задача',
  estimateMinutes: 'Плановое время',
  estimate: 'Плановое время',
  department: 'Отдел',
  project: 'Проект',
  projectId: 'Проект',
  checklist: 'Чек-лист',
  attachments: 'Вложения',
  comment: 'Комментарий',
  time: 'Время',
  minutes: 'Время',
  text: 'Текст',
  recurrence: 'Регулярность',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return ISO_DATE.test(value) ? formatDateTime(value) : value;
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.length > 0 ? value.map(formatValue).join(', ') : '—';
  return JSON.stringify(value);
}

function Entry({ entry }: { entry: HistoryEntryDto }) {
  const changes = entry.changes ? Object.entries(entry.changes) : [];
  return (
    <li className="flex gap-3 py-2.5">
      {entry.actor ? (
        <Avatar user={entry.actor} size="sm" className="mt-0.5" />
      ) : (
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-fill/15 text-muted-foreground">
          <History className="size-4" aria-hidden />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-semibold">{entry.actor ? fullName(entry.actor) : 'Система'}</span>{' '}
          <span className="text-muted-foreground">{entry.summary}</span>
        </p>
        <time className="text-xs text-subtle-foreground" dateTime={entry.createdAt}>
          {formatDateTime(entry.createdAt)}
        </time>
        {changes.length > 0 && (
          <dl className="mt-1.5 flex flex-col gap-1 text-[13px]">
            {changes.map(([field, change]) => (
              <div key={field} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <dt className="font-medium text-muted-foreground">
                  {FIELD_LABELS[field] ?? field}:
                </dt>
                <dd className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                  <span className="break-words text-subtle-foreground line-through">
                    {formatValue(change.from)}
                  </span>
                  <ArrowRight
                    className="size-3 shrink-0 translate-y-0.5 text-subtle-foreground"
                    aria-label="стало"
                  />
                  <span className="break-words">{formatValue(change.to)}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </li>
  );
}

/** Вкладка «История»: все изменения задачи из журнала — кто, что, «было → стало». */
export function HistoryTab({ taskId }: { taskId: string }) {
  const query = useQuery({
    queryKey: taskKeys.history(taskId),
    queryFn: () => tasksApi.history(taskId),
  });

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {getErrorMessage(query.error, 'Не удалось загрузить историю')}
      </p>
    );
  }
  if (query.data.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Изменений пока нет</p>;
  }
  return (
    <ol className="flex flex-col divide-y divide-border/10">
      {query.data.map((entry) => (
        <Entry key={entry.id} entry={entry} />
      ))}
    </ol>
  );
}
