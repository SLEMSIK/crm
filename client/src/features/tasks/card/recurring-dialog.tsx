import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { RecurrenceInput, RecurringRuleDto } from '@crm/shared';
import { recurringApi, taskKeys } from '@/api/tasks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { RecurrenceFields } from '../recurrence-fields';
import { recurrenceError, recurrenceFromRule } from '../recurrence-utils';

function RuleForm({ rule, onClose }: { rule: RecurringRuleDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<RecurrenceInput>(() => recurrenceFromRule(rule));
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const done = (updated: RecurringRuleDto | null) => {
    if (updated) queryClient.setQueryData(taskKeys.recurringRule(rule.id), updated);
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  };

  const save = useMutation({
    mutationFn: () => recurringApi.update(rule.id, { recurrence: value }),
    onSuccess: (updated) => {
      done(updated);
      toast.success('Расписание сохранено. Изменения коснутся будущих задач');
      onClose();
    },
    onError: (cause) => setError(getErrorMessage(cause, 'Не удалось сохранить расписание')),
  });

  const togglePause = useMutation({
    mutationFn: () => recurringApi.update(rule.id, { paused: !rule.paused }),
    onSuccess: (updated) => {
      done(updated);
      toast.success(updated.paused ? 'Повторение приостановлено' : 'Повторение возобновлено');
    },
    onError: (cause) => toast.error(getErrorMessage(cause, 'Не удалось изменить шаблон')),
  });

  const remove = useMutation({
    mutationFn: () => recurringApi.remove(rule.id),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: taskKeys.recurringRule(rule.id) });
      done(null);
      toast.success('Шаблон удалён. Новые задачи создаваться не будут');
      onClose();
    },
    onError: (cause) => toast.error(getErrorMessage(cause, 'Не удалось удалить шаблон')),
  });

  const submit = () => {
    const problem = recurrenceError(value);
    setError(problem);
    if (!problem) save.mutate();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
        <Badge variant={rule.paused ? 'warning' : rule.nextRunAt ? 'success' : 'neutral'}>
          {rule.paused ? 'Приостановлено' : rule.nextRunAt ? 'Активно' : 'Завершено'}
        </Badge>
        <span>Создано задач: {rule.createdCount}</span>
        {rule.nextRunAt && !rule.paused && <span>Следующая: {formatDateTime(rule.nextRunAt)}</span>}
      </div>

      <RecurrenceFields value={value} onChange={setValue} disabled={!rule.canManage} />

      {error && (
        <p role="alert" className="text-[13px] text-danger-text">
          {error}
        </p>
      )}

      {rule.canManage ? (
        <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center">
          <Button
            variant="secondary"
            onClick={() => togglePause.mutate()}
            loading={togglePause.isPending}
          >
            {rule.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
            {rule.paused ? 'Возобновить' : 'Приостановить'}
          </Button>
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 aria-hidden />
            Удалить шаблон
          </Button>
          <Button className="sm:ml-auto" onClick={submit} loading={save.isPending}>
            Сохранить
          </Button>
        </div>
      ) : (
        <p className="border-t pt-4 text-[13px] text-muted-foreground">
          Изменять расписание может постановщик или администратор.
        </p>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Удалить шаблон?"
        description="Новые задачи по расписанию создаваться не будут. Уже созданные задачи останутся."
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

/** Шаблон регулярной задачи: расписание, пауза, удаление. */
export function RecurringDialog({ ruleId, onClose }: { ruleId: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: taskKeys.recurringRule(ruleId),
    queryFn: () => recurringApi.get(ruleId),
    retry: false,
  });
  const [formKey, setFormKey] = useState(0);
  // Форма пересоздаётся, когда шаблон поменялся на сервере (пауза, правка расписания).
  useEffect(() => setFormKey((key) => key + 1), [query.dataUpdatedAt]);

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Регулярная задача"
      description={query.data?.title}
      size="md"
    >
      {query.data ? (
        <RuleForm key={formKey} rule={query.data} onClose={onClose} />
      ) : query.isError ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {getErrorMessage(query.error, 'Шаблон не найден — возможно, он был удалён')}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-24" />
        </div>
      )}
    </Modal>
  );
}
