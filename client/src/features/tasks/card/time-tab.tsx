import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Timer, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatMinutes, fullName, type TimeEntryDto } from '@crm/shared';
import { taskKeys, timeApi } from '@/api/tasks';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { formatElapsed, useNow } from '../timer-utils';

interface EntryFormValues {
  start: Date;
  minutes: string;
  comment: string;
}

function EntryForm({
  initial,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial: EntryFormValues;
  submitLabel: string;
  pending: boolean;
  onSubmit: (values: { start: string; minutes: number; comment: string }) => void;
  onCancel: () => void;
}) {
  const uid = useId();
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const minutes = Number.parseInt(values.minutes, 10);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
      setError('От 1 до 1440 минут');
      return;
    }
    setError(null);
    onSubmit({ start: values.start.toISOString(), minutes, comment: values.comment.trim() });
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-fill/5 p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field label="Начало" htmlFor={`${uid}-start`}>
          <DateTimePicker
            id={`${uid}-start`}
            value={values.start}
            clearable={false}
            defaultTime="09:00"
            onChange={(start) => start && setValues((current) => ({ ...current, start }))}
          />
        </Field>
        <Field label="Минут" htmlFor={`${uid}-minutes`} error={error ?? undefined}>
          <Input
            id={`${uid}-minutes`}
            type="number"
            inputMode="numeric"
            min={1}
            max={1440}
            value={values.minutes}
            aria-invalid={Boolean(error)}
            onChange={(event) =>
              setValues((current) => ({ ...current, minutes: event.target.value }))
            }
          />
        </Field>
      </div>
      <Field label="Комментарий" htmlFor={`${uid}-comment`}>
        <Input
          id={`${uid}-comment`}
          value={values.comment}
          maxLength={500}
          placeholder="Что было сделано"
          onChange={(event) =>
            setValues((current) => ({ ...current, comment: event.target.value }))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={pending}>
          Отмена
        </Button>
        <Button size="sm" onClick={submit} loading={pending}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}

function EntryRow({ entry, onChanged }: { entry: TimeEntryDto; onChanged: () => void }) {
  const running = entry.end === null;
  const now = useNow(1000, running);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const update = useMutation({
    mutationFn: (values: { start: string; minutes: number; comment: string }) =>
      timeApi.update(entry.id, values),
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить запись')),
  });
  const remove = useMutation({
    mutationFn: () => timeApi.remove(entry.id),
    onSuccess: () => {
      setConfirmDelete(false);
      onChanged();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить запись')),
  });

  if (editing) {
    return (
      <li className="py-2">
        <EntryForm
          initial={{
            start: new Date(entry.start),
            minutes: String(entry.minutes),
            comment: entry.comment,
          }}
          submitLabel="Сохранить"
          pending={update.isPending}
          onSubmit={(values) => update.mutate(values)}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="flex items-start gap-3 py-2.5">
      <Avatar user={entry.user} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-semibold">{fullName(entry.user)}</span>
          {running ? (
            <Badge variant="accent">
              <Timer aria-hidden />
              <span className="tabular-nums">
                {formatElapsed(now - new Date(entry.start).getTime())}
              </span>
            </Badge>
          ) : (
            <span className="font-medium">{formatMinutes(entry.minutes)}</span>
          )}
          {entry.manual && <Badge>вручную</Badge>}
        </p>
        <p className="text-xs text-subtle-foreground">
          {formatDateTime(entry.start)}
          {entry.end ? ` — ${formatDateTime(entry.end)}` : ' — идёт сейчас'}
        </p>
        {entry.comment && <p className="mt-1 break-words text-[13px]">{entry.comment}</p>}
      </div>
      {entry.canEdit && !running && (
        <div className="flex shrink-0 gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Изменить запись"
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-danger-text"
            aria-label="Удалить запись"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Удалить запись времени?"
        description={`${formatMinutes(entry.minutes)} будут вычтены из учтённого времени.`}
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </li>
  );
}

/** Вкладка «Время»: записи учёта, ручное добавление, правка и удаление своих. */
export function TimeTab({ taskId, canWork }: { taskId: string; canWork: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: taskKeys.time(taskId), queryFn: () => timeApi.list(taskId) });
  const [adding, setAdding] = useState(false);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  };

  const add = useMutation({
    mutationFn: (values: { start: string; minutes: number; comment: string }) =>
      timeApi.addManual(taskId, values),
    onSuccess: () => {
      setAdding(false);
      refresh();
    },
    onError: (error) =>
      toast.error(
        isApiError(error) && error.fields
          ? (Object.values(error.fields)[0] ?? error.message)
          : getErrorMessage(error, 'Не удалось добавить запись'),
      ),
  });

  const entries = query.data ?? [];
  const total = entries.reduce((sum, entry) => sum + entry.minutes, 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Всего учтено:{' '}
          <span className="font-semibold text-foreground">{formatMinutes(total)}</span>
        </p>
        {canWork && !adding && (
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            Добавить время
          </Button>
        )}
      </div>

      {adding && (
        <EntryForm
          initial={{ start: new Date(), minutes: '30', comment: '' }}
          submitLabel="Добавить"
          pending={add.isPending}
          onSubmit={(values) => add.mutate(values)}
          onCancel={() => setAdding(false)}
        />
      )}

      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : query.isError ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {getErrorMessage(query.error, 'Не удалось загрузить записи времени')}
        </p>
      ) : entries.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Время по задаче ещё не учитывалось
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border/10">
          {entries.map((entry) => (
            <EntryRow key={entry.id} entry={entry} onChanged={refresh} />
          ))}
        </ul>
      )}
    </div>
  );
}
