import { useFileRules } from '@/hooks/useSettings';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CornerDownRight, FileText, LoaderCircle, Paperclip, Pencil, Plus } from 'lucide-react';
import type { FileDto, RichTextInput, TaskDetail } from '@crm/shared';
import { tasksApi } from '@/api/tasks';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { RichTextEditor, RichTextView, uploadFiles } from '@/features/editor';
import { cn } from '@/lib/utils';
import { AttachmentList } from '../attachment-list';
import { DeadlineChip, StatusBadge } from '../task-bits';
import { PRIORITY_BAR_CLASS } from '../task-meta';
import { useTaskUi } from '../task-ui-store';
import { useTaskCache } from './use-task-cache';

function SectionTitle({
  icon: Icon,
  id,
  children,
}: {
  icon: typeof FileText;
  id: string;
  children: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      <h3 id={id} className="text-sm font-semibold">
        {children}
      </h3>
    </div>
  );
}

/** Описание: просмотр, по клику — редактор с «Сохранить / Отмена». */
export function DescriptionSection({ task }: { task: TaskDetail }) {
  const canEdit = task.permissions.canEdit;
  const { setDetail, patchDetail, refresh, fail } = useTaskCache(task.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RichTextInput | null>(task.description);
  const [saving, setSaving] = useState(false);

  const start = () => {
    setDraft(task.description);
    setEditing(true);
  };

  const save = () => {
    if (saving) return;
    setSaving(true);
    tasksApi
      .update(task.id, { description: draft })
      .then((updated) => {
        setDetail(updated);
        setEditing(false);
        void refresh();
      })
      .catch((error: unknown) => fail(error, 'Не удалось сохранить описание'))
      .finally(() => setSaving(false));
  };

  // Не-картинки, перетащенные в редактор, сразу становятся вложениями задачи.
  const attach = (files: FileDto[]) => {
    void (async () => {
      try {
        let attachments = task.attachments;
        for (const file of files) attachments = await tasksApi.attachFile(task.id, file.id);
        patchDetail({ attachments });
        void refresh();
      } catch (error) {
        fail(error, 'Не удалось прикрепить файл');
      }
    })();
  };

  return (
    <section aria-labelledby={`description-${task.id}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle icon={FileText} id={`description-${task.id}`}>
          Описание
        </SectionTitle>
        {canEdit && !editing && (
          <Button variant="ghost" size="sm" onClick={start}>
            <Pencil aria-hidden />
            {task.description ? 'Изменить' : 'Добавить'}
          </Button>
        )}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <RichTextEditor
            autoFocus
            aria-label="Описание задачи"
            value={draft}
            onChange={setDraft}
            onSubmit={save}
            onFiles={task.permissions.canWork ? attach : undefined}
            placeholder="Подробности, ссылки, @упоминания"
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Отмена
            </Button>
            <Button size="sm" onClick={save} loading={saving}>
              Сохранить
            </Button>
          </div>
        </div>
      ) : task.description ? (
        <div
          className={cn('rounded-md', canEdit && 'cursor-text')}
          onDoubleClick={canEdit ? start : undefined}
          title={canEdit ? 'Двойной клик — редактировать' : undefined}
        >
          <RichTextView value={task.description} />
        </div>
      ) : (
        <p className="text-sm text-subtle-foreground">Описания нет</p>
      )}
    </section>
  );
}

/** Вложения задачи: добавить, предпросмотр, скачать, удалить. */
export function AttachmentsSection({ task }: { task: TaskDetail }) {
  const editable = task.permissions.canWork;
  const fileRules = useFileRules();
  const { patchDetail, refresh, fail } = useTaskCache(task.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    try {
      const uploaded = await uploadFiles(files);
      let attachments = task.attachments;
      for (const file of uploaded) attachments = await tasksApi.attachFile(task.id, file.id);
      if (uploaded.length > 0) {
        patchDetail({ attachments });
        void refresh();
      }
    } catch (error) {
      fail(error, 'Не удалось прикрепить файл');
    } finally {
      setBusy(false);
    }
  };

  const remove = (file: FileDto) => {
    patchDetail({ attachments: task.attachments.filter((item) => item.id !== file.id) });
    tasksApi
      .detachFile(task.id, file.id)
      .then((attachments) => {
        patchDetail({ attachments });
        void refresh();
      })
      .catch((error: unknown) => fail(error, 'Не удалось удалить файл'));
  };

  if (task.attachments.length === 0 && !editable) return null;

  return (
    <section
      aria-labelledby={`attachments-${task.id}`}
      className={cn(
        'flex flex-col gap-2 rounded-md transition',
        dragOver && 'bg-accent/10 outline-dashed outline-2 outline-accent/50',
      )}
      onDragOver={(event) => {
        if (!editable || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (!editable) return;
        event.preventDefault();
        setDragOver(false);
        void add(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <SectionTitle icon={Paperclip} id={`attachments-${task.id}`}>
          Вложения
        </SectionTitle>
        {editable && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
            Добавить файл
          </Button>
        )}
      </div>
      {task.attachments.length > 0 ? (
        <AttachmentList files={task.attachments} onRemove={editable ? remove : undefined} />
      ) : (
        <p className="text-sm text-subtle-foreground">
          Перетащите файлы сюда или нажмите «Добавить файл»
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={fileRules.accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void add(files);
        }}
      />
    </section>
  );
}

/** Подзадачи: список со статусами и кнопка создания. */
export function SubtasksSection({ task }: { task: TaskDetail }) {
  const navigate = useNavigate();
  const openCreate = useTaskUi((state) => state.openCreate);
  const editable = task.permissions.canWork;

  if (task.subtasks.length === 0 && !editable) return null;

  return (
    <section aria-labelledby={`subtasks-${task.id}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionTitle icon={CornerDownRight} id={`subtasks-${task.id}`}>
            Подзадачи
          </SectionTitle>
          {task.subtasks.length > 0 && (
            <span className="text-[13px] text-muted-foreground">
              {task.subtasks.filter((item) => item.status === 'done').length}/{task.subtasks.length}
            </span>
          )}
        </div>
        {editable && (
          <Button variant="ghost" size="sm" onClick={() => openCreate({ parentId: task.id })}>
            <Plus aria-hidden />
            Создать подзадачу
          </Button>
        )}
      </div>
      {task.subtasks.length > 0 && (
        <ul className="flex flex-col gap-1">
          {task.subtasks.map((subtask) => (
            <li key={subtask.id}>
              <button
                type="button"
                onClick={() => navigate(`/tasks/${subtask.id}`)}
                className="flex w-full items-center gap-2.5 rounded-md border bg-surface/40 px-3 py-2 text-left transition hover:bg-fill/10"
              >
                <span
                  className={cn(
                    'h-6 w-1 shrink-0 rounded-full',
                    PRIORITY_BAR_CLASS[subtask.priority],
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-sm font-medium',
                    subtask.status === 'done' && 'text-muted-foreground line-through',
                  )}
                >
                  {subtask.title}
                </span>
                <DeadlineChip
                  deadline={subtask.deadline}
                  status={subtask.status}
                  className="hidden sm:inline-flex"
                />
                <StatusBadge status={subtask.status} />
                <span className="hidden shrink-0 -space-x-1.5 sm:flex">
                  {subtask.assignees.slice(0, 3).map((user) => (
                    <Avatar key={user.id} user={user} size="xs" className="ring-2 ring-surface" />
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
