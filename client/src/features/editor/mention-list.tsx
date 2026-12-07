import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { fullName, type EmployeeDto } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

export interface MentionListHandle {
  /** Обрабатывает клавишу; true — событие поглощено. */
  onKeyDown: (event: KeyboardEvent) => boolean;
}

interface MentionListProps {
  items: EmployeeDto[];
  command: (item: { id: string; label: string }) => void;
}

/** Выпадающий список сотрудников для @упоминания. */
export const MentionList = forwardRef<MentionListHandle, MentionListProps>(
  ({ items, command }, ref) => {
    const [active, setActive] = useState(0);

    useEffect(() => setActive(0), [items]);

    const select = (index: number) => {
      const item = items[index];
      if (item) command({ id: item.id, label: fullName(item) });
    };

    useImperativeHandle(ref, () => ({
      onKeyDown: (event) => {
        if (items.length === 0) return false;
        if (event.key === 'ArrowDown') {
          setActive((value) => (value + 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowUp') {
          setActive((value) => (value - 1 + items.length) % items.length);
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          select(active);
          return true;
        }
        return false;
      },
    }));

    return (
      <div
        role="listbox"
        aria-label="Сотрудники"
        className="glass-strong w-64 overflow-hidden rounded-xl p-1 text-foreground shadow-glass"
      >
        {items.length === 0 ? (
          <p className="px-3 py-2 text-[13px] text-muted-foreground">Никого не нашли</p>
        ) : (
          items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={index === active}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition',
                index === active ? 'bg-accent/15' : 'hover:bg-fill/15',
              )}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => select(index)}
            >
              <Avatar user={item} size="xs" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{fullName(item)}</span>
                {item.position && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {item.position}
                  </span>
                )}
              </span>
            </button>
          ))
        )}
      </div>
    );
  },
);
MentionList.displayName = 'MentionList';
