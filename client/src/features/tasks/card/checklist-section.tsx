import { useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, ListChecks, Plus, Trash2 } from 'lucide-react';
import { shortName, type ChecklistItemDto, type TaskDetail } from '@crm/shared';
import { tasksApi } from '@/api/tasks';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { useTaskCache } from './use-task-cache';

function Row({
  item,
  editable,
  onToggle,
  onRename,
  onRemove,
}: {
  item: ChecklistItemDto;
  editable: boolean;
  onToggle: (done: boolean) => void;
  onRename: (text: string) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !editable,
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);

  const commit = () => {
    setEditing(false);
    const text = draft.trim();
    if (text && text !== item.text) onRename(text);
    else setDraft(item.text);
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group flex items-start gap-2 rounded-md px-1.5 py-1.5 transition-colors hover:bg-fill/10',
        isDragging && 'relative z-10 bg-surface shadow-glass',
      )}
    >
      {editable && (
        <button
          type="button"
          className="mt-0.5 flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-subtle-foreground hover:text-foreground active:cursor-grabbing"
          aria-label="Перетащить пункт"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      )}
      <Checkbox
        className="mt-0.5"
        checked={item.done}
        disabled={!editable}
        onCheckedChange={(checked) => onToggle(checked === true)}
        aria-label={item.text}
      />
      <div className="min-w-0 flex-1">
        {editing ? (
          <Input
            autoFocus
            value={draft}
            maxLength={500}
            className="h-8"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit();
              if (event.key === 'Escape') {
                event.stopPropagation();
                setDraft(item.text);
                setEditing(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            disabled={!editable}
            onClick={() => setEditing(true)}
            className={cn(
              'block w-full break-words text-left text-sm',
              item.done && 'text-muted-foreground line-through',
            )}
          >
            {item.text}
          </button>
        )}
        {item.done && item.doneBy && (
          <p className="text-xs text-subtle-foreground">
            {shortName(item.doneBy)}, {formatDateTime(item.doneAt)}
          </p>
        )}
      </div>
      {editable && (
        <button
          type="button"
          className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 transition hover:bg-danger/15 hover:text-danger-text focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100"
          aria-label={`Удалить пункт «${item.text}»`}
          onClick={onRemove}
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      )}
    </li>
  );
}

/** Чек-лист: добавить, отметить, переименовать, удалить, перетащить для сортировки. */
export function ChecklistSection({ task }: { task: TaskDetail }) {
  const editable = task.permissions.canWork;
  const { patchDetail, refresh, fail } = useTaskCache(task.id);
  const [draft, setDraft] = useState('');
  const items = task.checklist;
  const done = items.filter((item) => item.done).length;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const apply = (
    optimistic: ChecklistItemDto[],
    request: Promise<ChecklistItemDto[]>,
    fallback: string,
  ) => {
    patchDetail({ checklist: optimistic });
    request
      .then((checklist) => {
        patchDetail({ checklist });
        void refresh();
      })
      .catch((error: unknown) => fail(error, fallback));
  };

  const add = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    tasksApi
      .addChecklistItem(task.id, text)
      .then((checklist) => {
        patchDetail({ checklist });
        void refresh();
      })
      .catch((error: unknown) => fail(error, 'Не удалось добавить пункт'));
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = items.findIndex((item) => item.id === active.id);
    const to = items.findIndex((item) => item.id === over.id);
    if (from < 0 || to < 0) return;
    const next = arrayMove(items, from, to);
    apply(
      next,
      tasksApi.reorderChecklist(
        task.id,
        next.map((item) => item.id),
      ),
      'Не удалось изменить порядок',
    );
  };

  if (items.length === 0 && !editable) return null;

  return (
    <section aria-labelledby={`checklist-${task.id}`} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <ListChecks className="size-4 text-muted-foreground" aria-hidden />
        <h3 id={`checklist-${task.id}`} className="text-sm font-semibold">
          Чек-лист
        </h3>
        {items.length > 0 && (
          <span className="text-[13px] text-muted-foreground">
            {done}/{items.length}
          </span>
        )}
      </div>

      {items.length > 0 && (
        <div
          className="h-1.5 overflow-hidden rounded-full bg-fill/15"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={items.length}
          aria-valuenow={done}
          aria-label="Выполнено пунктов"
        >
          <div
            className="h-full rounded-full bg-success transition-[width] duration-200"
            style={{ width: `${(done / items.length) * 100}%` }}
          />
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext
          items={items.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="flex flex-col">
            {items.map((item) => (
              <Row
                key={item.id}
                item={item}
                editable={editable}
                onToggle={(next) =>
                  apply(
                    items.map((row) => (row.id === item.id ? { ...row, done: next } : row)),
                    tasksApi.updateChecklistItem(task.id, item.id, { done: next }),
                    'Не удалось отметить пункт',
                  )
                }
                onRename={(text) =>
                  apply(
                    items.map((row) => (row.id === item.id ? { ...row, text } : row)),
                    tasksApi.updateChecklistItem(task.id, item.id, { text }),
                    'Не удалось изменить пункт',
                  )
                }
                onRemove={() =>
                  apply(
                    items.filter((row) => row.id !== item.id),
                    tasksApi.removeChecklistItem(task.id, item.id),
                    'Не удалось удалить пункт',
                  )
                }
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      {editable && (
        <div className="flex gap-2">
          <Input
            value={draft}
            maxLength={500}
            className="h-9"
            placeholder="Добавить пункт"
            aria-label="Новый пункт чек-листа"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            className="h-9"
            onClick={add}
            disabled={!draft.trim()}
          >
            <Plus aria-hidden />
            Добавить
          </Button>
        </div>
      )}
    </section>
  );
}
