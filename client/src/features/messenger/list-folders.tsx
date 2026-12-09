import { useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Pencil, Trash2 } from 'lucide-react';
import type { FolderDto } from '@crm/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

/** 'all', 'archive' или id папки. */
export type ListTab = string;

const tabClasses = (active: boolean) =>
  cn(
    'inline-flex h-8 shrink-0 select-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition',
    active
      ? 'bg-accent/15 text-accent-text'
      : 'text-muted-foreground hover:bg-fill/15 hover:text-foreground',
  );

function Counter({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-primary-foreground">
      {count > 99 ? '99+' : count}
    </span>
  );
}

interface FolderTabProps {
  folder: FolderDto;
  active: boolean;
  unread: number;
  onSelect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

function FolderTab({ folder, active, unread, onSelect, onEdit, onDelete }: FolderTabProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: folder.id,
  });
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <span className="relative inline-flex shrink-0">
        <button
          ref={setNodeRef}
          type="button"
          style={{ transform: CSS.Translate.toString(transform), transition }}
          className={cn(
            tabClasses(active),
            'touch-pan-x',
            isDragging && 'z-10 opacity-80 shadow-glass',
          )}
          {...attributes}
          {...listeners}
          role="tab"
          aria-selected={active}
          onClick={onSelect}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuOpen(true);
          }}
        >
          <span aria-hidden>{folder.emoji}</span>
          <span className="max-w-[9rem] truncate">{folder.name}</span>
          <Counter count={unread} />
        </button>
        {/* Невидимый якорь: меню открывается правым кликом по вкладке. */}
        <DropdownMenuTrigger asChild>
          <span className="pointer-events-none absolute bottom-0 left-0 size-0" aria-hidden />
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil aria-hidden />
          Изменить
        </DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={onDelete}>
          <Trash2 aria-hidden />
          Удалить
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface FolderTabsProps {
  folders: FolderDto[];
  tab: ListTab;
  onTabChange: (tab: ListTab) => void;
  /** Непрочитанные чаты: по папкам и всего. */
  unreadByFolder: Record<string, number>;
  unreadAll: number;
  archivedCount: number;
  onReorder: (ids: string[]) => void;
  onEdit: (folder: FolderDto) => void;
  onDelete: (folder: FolderDto) => void;
}

/** Вкладки: «Все», личные папки (перетаскиваются), «Архив». */
export function FolderTabs({
  folders,
  tab,
  onTabChange,
  unreadByFolder,
  unreadAll,
  archivedCount,
  onReorder,
  onEdit,
  onDelete,
}: FolderTabsProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const active = folders.find((folder) => folder.id === tab);

  const onDragEnd = ({ active: dragged, over }: DragEndEvent) => {
    if (!over || dragged.id === over.id) return;
    const from = folders.findIndex((folder) => folder.id === dragged.id);
    const to = folders.findIndex((folder) => folder.id === over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(folders, from, to).map((folder) => folder.id));
  };

  return (
    <div className="flex items-center gap-1">
      <div
        role="tablist"
        aria-label="Папки"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'all'}
          className={tabClasses(tab === 'all')}
          onClick={() => onTabChange('all')}
        >
          Все
          <Counter count={unreadAll} />
        </button>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext
            items={folders.map((folder) => folder.id)}
            strategy={horizontalListSortingStrategy}
          >
            {folders.map((folder) => (
              <FolderTab
                key={folder.id}
                folder={folder}
                active={tab === folder.id}
                unread={unreadByFolder[folder.id] ?? 0}
                onSelect={() => onTabChange(folder.id)}
                onEdit={() => onEdit(folder)}
                onDelete={() => onDelete(folder)}
              />
            ))}
          </SortableContext>
        </DndContext>
        {(archivedCount > 0 || tab === 'archive') && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'archive'}
            className={tabClasses(tab === 'archive')}
            onClick={() => onTabChange('archive')}
          >
            Архив
          </button>
        )}
      </div>
      {active && (
        <button
          type="button"
          aria-label={`Настроить папку «${active.name}»`}
          onClick={() => onEdit(active)}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
