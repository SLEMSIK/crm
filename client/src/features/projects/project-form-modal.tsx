import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  EVENT_COLOR_LABELS,
  PROJECT_COLORS,
  type CounterpartyBrief,
  type ProjectColor,
  type ProjectDetail,
} from '@crm/shared';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Input, inputClasses } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { CounterpartyCombobox } from '@/features/counterparties/counterparty-combobox';
import { messengerKeys } from '@/features/messenger/api';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { projectKeys, projectsApi } from './api';

interface ProjectFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Проект для правки; без него — создание. */
  project?: ProjectDetail | null;
  onSaved?: (project: ProjectDetail) => void;
}

interface Values {
  name: string;
  description: string;
  color: ProjectColor;
  counterparty: CounterpartyBrief | null;
  startDate: Date | null;
  endDate: Date | null;
  memberIds: string[];
}

const initial = (project: ProjectDetail | null | undefined): Values => ({
  name: project?.name ?? '',
  description: project?.description ?? '',
  color: project?.color ?? 'blue',
  counterparty: project?.counterparty
    ? { ...project.counterparty, inn: '', archived: false }
    : null,
  startDate: project?.startDate ? new Date(project.startDate) : null,
  endDate: project?.endDate ? new Date(project.endDate) : null,
  memberIds: [],
});

/** Создание и правка проекта: название, описание, цвет, контрагент, сроки, участники. */
export function ProjectFormModal({ open, onOpenChange, project, onSaved }: ProjectFormModalProps) {
  const queryClient = useQueryClient();
  const editing = Boolean(project);
  const [values, setValues] = useState<Values>(() => initial(project));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  useEffect(() => {
    if (!open) return;
    setValues(initial(project));
    setErrors({});
    // Форма заполняется заново при каждом открытии.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  const save = useMutation({
    mutationFn: () => {
      const common = {
        name: values.name.trim(),
        description: values.description.trim(),
        color: values.color,
        counterpartyId: values.counterparty?.id ?? null,
        startDate: values.startDate?.toISOString() ?? null,
        endDate: values.endDate?.toISOString() ?? null,
      };
      return project
        ? projectsApi.update(project.id, common)
        : projectsApi.create({ ...common, memberIds: values.memberIds });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(projectKeys.byChat(saved.chatId), saved);
      void queryClient.invalidateQueries({ queryKey: projectKeys.all });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chat(saved.chatId) });
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (error) => {
      if (isApiError(error) && error.fields && Object.keys(error.fields).length > 0) {
        setErrors(error.fields);
      } else {
        toast.error(
          getErrorMessage(
            error,
            editing ? 'Не удалось сохранить проект' : 'Не удалось создать проект',
          ),
        );
      }
    },
  });

  const submit = () => {
    const next: Record<string, string> = {};
    if (!values.name.trim()) next.name = 'Укажите название';
    if (
      values.startDate &&
      values.endDate &&
      values.endDate.getTime() < values.startDate.getTime()
    ) {
      next.endDate = 'Окончание не может быть раньше начала';
    }
    if (Object.keys(next).length > 0) {
      setErrors(next);
      return;
    }
    save.mutate();
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Проект' : 'Новый проект'}
      description={
        editing
          ? 'Название, описание, сроки и контрагент проекта'
          : 'Рабочее пространство с общим чатом, задачами, встречами и файлами'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {editing ? 'Сохранить' : 'Создать'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label="Название" htmlFor="project-name" error={errors.name}>
          <Input
            id="project-name"
            autoFocus
            value={values.name}
            maxLength={100}
            aria-invalid={errors.name !== undefined}
            onChange={(event) => set('name', event.target.value)}
            placeholder="Например, «Запуск склада в Казани»"
          />
        </Field>
        <Field label="Описание" htmlFor="project-description" error={errors.description}>
          <textarea
            id="project-description"
            value={values.description}
            maxLength={1000}
            rows={3}
            onChange={(event) => set('description', event.target.value)}
            placeholder="Цель и состав работ (необязательно)"
            className={cn(inputClasses, 'h-auto resize-none py-2')}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span id="project-color" className="text-[13px] font-medium">
            Цвет
          </span>
          <div role="radiogroup" aria-labelledby="project-color" className="flex flex-wrap gap-2">
            {PROJECT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={values.color === color}
                aria-label={EVENT_COLOR_LABELS[color]}
                title={EVENT_COLOR_LABELS[color]}
                onClick={() => set('color', color)}
                style={{ backgroundColor: `rgb(var(--event-${color}))` }}
                className={cn(
                  'size-7 rounded-full transition',
                  values.color === color
                    ? 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-surface'
                    : 'opacity-80 hover:opacity-100',
                )}
              />
            ))}
          </div>
        </div>
        <Field
          label="Контрагент"
          htmlFor="project-counterparty"
          hint="Необязательно"
          error={errors.counterpartyId}
        >
          <CounterpartyCombobox
            id="project-counterparty"
            clearable
            value={values.counterparty}
            onChange={(value) => {
              set('counterparty', value);
              setErrors((current) => ({ ...current, counterpartyId: undefined }));
            }}
            placeholder="Выберите из справочника"
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Начало" htmlFor="project-start" error={errors.startDate}>
            <DateTimePicker
              id="project-start"
              withTime={false}
              value={values.startDate}
              onChange={(value) => set('startDate', value)}
              placeholder="Не задано"
            />
          </Field>
          <Field label="Окончание" htmlFor="project-end" error={errors.endDate}>
            <DateTimePicker
              id="project-end"
              withTime={false}
              value={values.endDate}
              onChange={(value) => set('endDate', value)}
              placeholder="Не задано"
            />
          </Field>
        </div>
        {!editing && (
          <Field
            label="Участники"
            htmlFor="project-members"
            hint="Вы добавляетесь автоматически. Остальных можно пригласить и позже."
          >
            <UserSelect
              id="project-members"
              multiple
              value={values.memberIds}
              onChange={(ids) => set('memberIds', ids)}
              placeholder="Выберите сотрудников"
            />
          </Field>
        )}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
