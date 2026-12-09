import { usePriorityLabels, useSettings } from '@/hooks/useSettings';
import { useId, useState, type KeyboardEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Plus, Repeat, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  TASK_PRIORITIES,
  addDays,
  atMoscowTime,
  type CreateTaskInput,
  type FileDto,
  type RecurrenceInput,
  type RichTextInput,
  type TaskDetail,
  type TaskPriority,
  type UpdateTaskInput,
} from '@crm/shared';
import { taskKeys, tasksApi } from '@/api/tasks';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { RichTextEditor } from '@/features/editor';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { AttachmentList } from './attachment-list';
import { RecurrenceFields } from './recurrence-fields';
import { defaultRecurrence, recurrenceError } from './recurrence-utils';
import { ProjectField } from '@/features/projects/project-field';
import { PRIORITY_BAR_CLASS } from './task-meta';
import type { TaskFormDefaults, TaskFormState } from './task-ui-store';

interface FormValues {
  title: string;
  description: RichTextInput | null;
  creatorId: string;
  assigneeIds: string[];
  observerIds: string[];
  deadline: Date | null;
  startDate: Date | null;
  priority: TaskPriority;
  checklist: string[];
  estimateHours: string;
  estimateMinutes: string;
  recurring: boolean;
  recurrence: RecurrenceInput;
  parent: { id: string; title: string } | null;
  attachments: FileDto[];
  projectId: string | null;
}

function initialValues(
  userId: string,
  defaults: TaskFormDefaults,
  task?: TaskDetail,
  template?: TaskDetail,
): FormValues {
  // Создание по образцу: содержание и участники берутся из задачи-образца,
  // сроки, вложения и история — нет. Постановщиком становится текущий пользователь.
  if (template) {
    return {
      title: template.title,
      description: template.description,
      creatorId: userId,
      assigneeIds: template.assignees.map((user) => user.id),
      observerIds: template.observers.map((user) => user.id),
      deadline: null,
      startDate: null,
      priority: template.priority,
      checklist: template.checklist.map((item) => item.text),
      estimateHours: template.estimateMinutes
        ? String(Math.floor(template.estimateMinutes / 60))
        : '',
      estimateMinutes: template.estimateMinutes ? String(template.estimateMinutes % 60) : '',
      recurring: false,
      recurrence: defaultRecurrence(),
      parent: template.parent,
      attachments: [],
      projectId: template.project?.id ?? null,
    };
  }
  if (task) {
    return {
      title: task.title,
      description: task.description,
      creatorId: task.creator.id,
      assigneeIds: task.assignees.map((user) => user.id),
      observerIds: task.observers.map((user) => user.id),
      deadline: task.deadline ? new Date(task.deadline) : null,
      startDate: task.startDate ? new Date(task.startDate) : null,
      priority: task.priority,
      checklist: [],
      estimateHours: task.estimateMinutes ? String(Math.floor(task.estimateMinutes / 60)) : '',
      estimateMinutes: task.estimateMinutes ? String(task.estimateMinutes % 60) : '',
      recurring: false,
      recurrence: defaultRecurrence(),
      parent: task.parent,
      attachments: [],
      projectId: task.project?.id ?? null,
    };
  }
  return {
    title: defaults.title ?? '',
    description: null,
    creatorId: userId,
    assigneeIds: [userId],
    observerIds: [],
    deadline: defaults.deadline ? new Date(defaults.deadline) : null,
    startDate: null,
    priority: 'normal',
    checklist: [],
    estimateHours: '',
    estimateMinutes: '',
    recurring: false,
    recurrence: defaultRecurrence(),
    parent: null,
    attachments: [],
    projectId: defaults.projectId ?? null,
  };
}

function estimateOf(values: FormValues): number | null {
  const total =
    (Number.parseInt(values.estimateHours, 10) || 0) * 60 +
    (Number.parseInt(values.estimateMinutes, 10) || 0);
  return total > 0 ? total : null;
}

/** Выбор родительской задачи с поиском. */
function ParentPicker({
  value,
  onChange,
  excludeId,
  id,
}: {
  value: FormValues['parent'];
  onChange: (value: FormValues['parent']) => void;
  excludeId?: string;
  id: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);
  const params = { search: debounced, limit: 10, statusGroup: 'all' as const };
  const query = useQuery({
    queryKey: taskKeys.list({ ...params, scope: 'parent-picker' }),
    queryFn: () => tasksApi.list(params),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const items = (query.data?.items ?? []).filter((task) => task.id !== excludeId);

  if (value) {
    return (
      <div className="flex h-10 items-center gap-2 rounded-md border bg-surface/60 px-3 text-sm">
        <span className="min-w-0 flex-1 truncate">{value.title}</span>
        <button
          type="button"
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-fill/20 hover:text-foreground"
          aria-label="Убрать родительскую задачу"
          onClick={() => onChange(null)}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          className="flex h-10 w-full items-center gap-2 rounded-md border bg-surface/60 px-3 text-left text-sm text-subtle-foreground shadow-glass-sm transition hover:bg-surface/80"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          Найти задачу
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-2">
        <Input
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Название задачи"
          aria-label="Поиск задачи"
        />
        <ul className="scrollbar-thin mt-2 max-h-60 overflow-y-auto">
          {items.length === 0 ? (
            <li className="px-2 py-3 text-center text-[13px] text-muted-foreground">
              {query.isPending ? 'Ищем…' : 'Ничего не найдено'}
            </li>
          ) : (
            items.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-fill/15"
                  onClick={() => {
                    onChange({ id: task.id, title: task.title });
                    setOpen(false);
                  }}
                >
                  <span
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      PRIORITY_BAR_CLASS[task.priority],
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">{task.title}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function TaskForm({
  state,
  task,
  template,
  parentTitle,
  onClose,
}: {
  state: TaskFormState;
  task?: TaskDetail;
  template?: TaskDetail;
  parentTitle?: string;
  onClose: () => void;
}) {
  const uid = useId();
  const user = useCurrentUser();
  const priorityLabels = usePriorityLabels();
  const defaultTime = useSettings().tasks.defaultDeadlineTime;
  const queryClient = useQueryClient();
  const isEdit = state.mode === 'edit';
  const defaults = state.mode === 'create' ? state.defaults : {};

  const [values, setValues] = useState<FormValues>(() => {
    const initial = initialValues(user.id, defaults, task, template);
    if (!task && defaults.parentId) {
      initial.parent = { id: defaults.parentId, title: parentTitle ?? 'Родительская задача' };
    }
    return initial;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [rootError, setRootError] = useState<string | null>(null);
  const [extraOpen, setExtraOpen] = useState(
    Boolean(defaults.parentId) ||
      Boolean(task && (task.startDate || task.estimateMinutes || task.parent)) ||
      Boolean(template && (template.estimateMinutes || template.parent)),
  );
  const [checklistDraft, setChecklistDraft] = useState('');

  const patch = (changes: Partial<FormValues>) =>
    setValues((current) => ({ ...current, ...changes }));

  const save = useMutation({
    mutationFn: async (): Promise<TaskDetail> => {
      const common = {
        title: values.title.trim(),
        description: values.description,
        creatorId: values.creatorId,
        assigneeIds: values.assigneeIds,
        observerIds: values.observerIds,
        startDate: values.startDate ? values.startDate.toISOString() : null,
        deadline: values.deadline ? values.deadline.toISOString() : null,
        priority: values.priority,
        parentId: values.parent?.id ?? null,
        estimateMinutes: estimateOf(values),
        projectId: values.projectId,
      };
      if (state.mode === 'edit') {
        const input: UpdateTaskInput = common;
        return tasksApi.update(state.taskId, input);
      }
      const input: CreateTaskInput = {
        ...common,
        checklist: values.checklist,
        attachmentIds: values.attachments.map((file) => file.id),
        recurrence: values.recurring ? values.recurrence : null,
      };
      return tasksApi.create(input);
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(taskKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      toast.success(isEdit ? 'Задача сохранена' : 'Задача создана');
      onClose();
    },
    onError: (error) => {
      if (isApiError(error) && error.fields) {
        setErrors(error.fields);
        const known = ['title', 'assigneeIds', 'creatorId', 'deadline', 'startDate', 'projectId'];
        const hasKnown = Object.keys(error.fields).some((key) => known.includes(key));
        setRootError(hasKnown ? null : error.message);
        if (Object.keys(error.fields).some((key) => key.startsWith('recurrence'))) {
          setExtraOpen(true);
        }
      } else {
        setRootError(getErrorMessage(error, 'Не удалось сохранить задачу'));
      }
    },
  });

  const submit = () => {
    if (save.isPending) return;
    const next: Record<string, string> = {};
    if (!values.title.trim()) next.title = 'Укажите название';
    if (values.assigneeIds.length === 0) next.assigneeIds = 'Нужен хотя бы один исполнитель';
    if (values.startDate && values.deadline && values.startDate > values.deadline) {
      next.startDate = 'Дата начала позже крайнего срока';
    }
    if (!isEdit && values.recurring) {
      const problem = recurrenceError(values.recurrence);
      if (problem) next.recurrence = problem;
    }
    setErrors(next);
    setRootError(null);
    if (Object.keys(next).length > 0) {
      if (next.startDate || next.recurrence) setExtraOpen(true);
      return;
    }
    save.mutate();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  const addChecklistItem = () => {
    const text = checklistDraft.trim();
    if (!text) return;
    patch({ checklist: [...values.checklist, text] });
    setChecklistDraft('');
  };

  const quickDeadlines: { label: string; value: () => Date | null }[] = [
    { label: 'Сегодня', value: () => atMoscowTime(new Date(), defaultTime) },
    { label: 'Завтра', value: () => atMoscowTime(addDays(new Date(), 1), defaultTime) },
    { label: 'Через неделю', value: () => atMoscowTime(addDays(new Date(), 7), defaultTime) },
    { label: 'Без срока', value: () => null },
  ];

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={isEdit ? 'Редактирование задачи' : values.parent ? 'Новая подзадача' : 'Новая задача'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Отмена
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {isEdit ? 'Сохранить' : 'Создать задачу'}
            <kbd className="hidden rounded-[5px] bg-primary-foreground/20 px-1.5 py-0.5 font-sans text-[11px] md:inline">
              Ctrl ↵
            </kbd>
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" onKeyDown={onKeyDown}>
        <Field label="Название" htmlFor={`${uid}-title`} error={errors.title}>
          <Input
            id={`${uid}-title`}
            autoFocus={!isEdit}
            value={values.title}
            maxLength={300}
            aria-invalid={Boolean(errors.title)}
            onChange={(event) => patch({ title: event.target.value })}
            placeholder="Что нужно сделать"
          />
        </Field>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${uid}-description`}>Описание</Label>
          <RichTextEditor
            id={`${uid}-description`}
            aria-label="Описание задачи"
            value={values.description}
            onChange={(description) => patch({ description })}
            placeholder="Подробности, ссылки, @упоминания. Файлы можно перетащить сюда"
            onSubmit={submit}
            onFiles={
              isEdit
                ? undefined
                : (files) =>
                    setValues((current) => ({
                      ...current,
                      attachments: [...current.attachments, ...files],
                    }))
            }
          />
          {isEdit && (
            <p className="text-[13px] text-subtle-foreground">
              Вложения, чек-лист и регулярность редактируются в карточке задачи.
            </p>
          )}
          <AttachmentList
            files={values.attachments}
            onRemove={(file) =>
              patch({ attachments: values.attachments.filter((item) => item.id !== file.id) })
            }
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Постановщик" htmlFor={`${uid}-creator`} error={errors.creatorId}>
            <UserSelect
              id={`${uid}-creator`}
              value={values.creatorId}
              onChange={(creatorId) => patch({ creatorId: creatorId ?? user.id })}
              clearable={false}
            />
          </Field>
          <Field label="Исполнители" htmlFor={`${uid}-assignees`} error={errors.assigneeIds}>
            <UserSelect
              id={`${uid}-assignees`}
              multiple
              value={values.assigneeIds}
              onChange={(assigneeIds) => patch({ assigneeIds })}
              aria-invalid={Boolean(errors.assigneeIds)}
            />
          </Field>
        </div>

        <Field label="Наблюдатели" htmlFor={`${uid}-observers`} error={errors.observerIds}>
          <UserSelect
            id={`${uid}-observers`}
            multiple
            value={values.observerIds}
            onChange={(observerIds) => patch({ observerIds })}
            placeholder="Кто следит за задачей"
          />
        </Field>

        <Field label="Крайний срок" htmlFor={`${uid}-deadline`} error={errors.deadline}>
          <DateTimePicker
            id={`${uid}-deadline`}
            value={values.deadline}
            onChange={(deadline) => patch({ deadline })}
            defaultTime={defaultTime}
            placeholder="Без срока"
          />
          <div className="flex flex-wrap gap-1.5">
            {quickDeadlines.map((option) => (
              <Button
                key={option.label}
                variant="secondary"
                size="sm"
                onClick={() => patch({ deadline: option.value() })}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </Field>

        <div className="flex flex-col gap-1.5">
          <Label id={`${uid}-priority`}>Важность</Label>
          <div
            role="radiogroup"
            aria-labelledby={`${uid}-priority`}
            className="flex flex-wrap gap-1.5"
          >
            {TASK_PRIORITIES.map((priority) => {
              const active = values.priority === priority;
              return (
                <button
                  key={priority}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => patch({ priority })}
                  className={cn(
                    'flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition',
                    active
                      ? 'border-accent bg-accent/15 text-foreground ring-2 ring-accent/25'
                      : 'bg-surface/50 text-muted-foreground hover:bg-fill/15',
                  )}
                >
                  <span
                    className={cn('size-2.5 rounded-full', PRIORITY_BAR_CLASS[priority])}
                    aria-hidden
                  />
                  {priorityLabels[priority]}
                </button>
              );
            })}
          </div>
        </div>

        <ProjectField
          value={values.projectId}
          onChange={(projectId) => patch({ projectId })}
          current={(task ?? template)?.project}
          error={errors.projectId}
        />

        <div className="rounded-xl border bg-fill/5">
          <button
            type="button"
            aria-expanded={extraOpen}
            onClick={() => setExtraOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-medium"
          >
            Дополнительно
            <ChevronDown
              className={cn('size-4 text-muted-foreground transition', extraOpen && 'rotate-180')}
              aria-hidden
            />
          </button>
          {extraOpen && (
            <div className="flex flex-col gap-4 border-t px-4 py-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Дата начала" htmlFor={`${uid}-start`} error={errors.startDate}>
                  <DateTimePicker
                    id={`${uid}-start`}
                    value={values.startDate}
                    onChange={(startDate) => patch({ startDate })}
                    defaultTime="09:00"
                    placeholder="Не задана"
                  />
                </Field>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`${uid}-estimate-h`}>Плановое время</Label>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Input
                      id={`${uid}-estimate-h`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={999}
                      className="w-20"
                      value={values.estimateHours}
                      onChange={(event) => patch({ estimateHours: event.target.value })}
                      aria-label="Часы"
                    />
                    ч
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={59}
                      className="w-20"
                      value={values.estimateMinutes}
                      onChange={(event) => patch({ estimateMinutes: event.target.value })}
                      aria-label="Минуты"
                    />
                    мин
                  </div>
                </div>
              </div>

              <Field label="Родительская задача" htmlFor={`${uid}-parent`} error={errors.parentId}>
                <ParentPicker
                  id={`${uid}-parent`}
                  value={values.parent}
                  onChange={(parent) => patch({ parent })}
                  excludeId={state.mode === 'edit' ? state.taskId : undefined}
                />
              </Field>

              {!isEdit && (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${uid}-checklist`}>Чек-лист</Label>
                    {values.checklist.length > 0 && (
                      <ul className="flex flex-col gap-1">
                        {values.checklist.map((text, index) => (
                          // Пункты могут повторяться, порядок стабилен — индекс в ключе уместен
                          <li
                            key={`${index}-${text}`}
                            className="flex items-center gap-2 rounded-md bg-fill/10 px-2.5 py-1.5 text-sm"
                          >
                            <span className="min-w-0 flex-1 break-words">{text}</span>
                            <button
                              type="button"
                              className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-fill/20 hover:text-foreground"
                              aria-label={`Удалить пункт «${text}»`}
                              onClick={() =>
                                patch({
                                  checklist: values.checklist.filter((_, i) => i !== index),
                                })
                              }
                            >
                              <X className="size-3.5" aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex gap-2">
                      <Input
                        id={`${uid}-checklist`}
                        value={checklistDraft}
                        maxLength={500}
                        onChange={(event) => setChecklistDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
                            event.preventDefault();
                            addChecklistItem();
                          }
                        }}
                        placeholder="Новый пункт"
                      />
                      <Button
                        variant="secondary"
                        size="icon"
                        onClick={addChecklistItem}
                        aria-label="Добавить пункт"
                      >
                        <Plus aria-hidden />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3">
                    <label className="flex items-center gap-2.5 text-sm font-medium">
                      <Checkbox
                        checked={values.recurring}
                        onCheckedChange={(checked) => patch({ recurring: checked === true })}
                      />
                      <Repeat className="size-4 text-muted-foreground" aria-hidden />
                      Сделать задачу регулярной
                    </label>
                    {values.recurring && (
                      <div className="rounded-xl border bg-surface/40 p-4">
                        <RecurrenceFields
                          value={values.recurrence}
                          onChange={(recurrence) => patch({ recurrence })}
                        />
                        {errors.recurrence && (
                          <p role="alert" className="mt-2 text-[13px] text-danger-text">
                            {errors.recurrence}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {rootError && (
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-sm text-danger-text">
            {rootError}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Форма создания и редактирования задачи. Открывается через useTaskUi. */
export function TaskFormModal({ state, onClose }: { state: TaskFormState; onClose: () => void }) {
  const editId = state.mode === 'edit' ? state.taskId : null;
  const parentId = state.mode === 'create' ? state.defaults.parentId : undefined;
  const templateId = state.mode === 'create' ? (state.defaults.templateId ?? null) : null;
  /** Задача, которую нужно загрузить перед показом формы: редактируемая или образец. */
  const sourceId = editId ?? templateId;
  const queryClient = useQueryClient();

  const taskQuery = useQuery({
    queryKey: taskKeys.detail(sourceId ?? ''),
    queryFn: () => tasksApi.get(sourceId ?? ''),
    enabled: Boolean(sourceId),
  });

  // Название родителя берём из кэша карточки, если она открыта.
  const parentTitle = parentId
    ? queryClient.getQueryData<TaskDetail>(taskKeys.detail(parentId))?.title
    : undefined;

  if (sourceId && !taskQuery.data) {
    return (
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={editId ? 'Редактирование задачи' : 'Новая задача'}
        size="lg"
      >
        {taskQuery.isError ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {getErrorMessage(taskQuery.error, 'Не удалось загрузить задачу')}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-10" />
            <Skeleton className="h-40" />
            <Skeleton className="h-10" />
          </div>
        )}
      </Modal>
    );
  }

  return (
    <TaskForm
      key={state.key}
      state={state}
      task={editId ? taskQuery.data : undefined}
      template={templateId ? taskQuery.data : undefined}
      parentTitle={parentTitle}
      onClose={onClose}
    />
  );
}
