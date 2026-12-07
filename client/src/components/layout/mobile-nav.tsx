import { NavLink } from 'react-router-dom';
import { Ellipsis } from 'lucide-react';
import type { Role } from '@crm/shared';
import { cn } from '@/lib/utils';
import { BOTTOM_NAV_PATHS, navItemsFor, type NavCounters } from './nav';

interface MobileNavProps {
  role: Role;
  counters?: NavCounters;
  onOpenMenu: () => void;
}

const itemClasses =
  'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition-colors';

/** Нижняя навигация на телефоне. */
export function MobileNav({ role, counters, onOpenMenu }: MobileNavProps) {
  const items = navItemsFor(role).filter((item) =>
    (BOTTOM_NAV_PATHS as readonly string[]).includes(item.to),
  );
  return (
    <nav
      aria-label="Основные разделы"
      className="glass-strong pb-safe fixed inset-x-0 bottom-0 z-30 rounded-none border-x-0 border-b-0 md:hidden"
    >
      <div className="flex h-14 items-stretch gap-1 px-2">
        {items.map((item) => {
          const count = item.counter ? (counters?.[item.counter] ?? 0) : 0;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(itemClasses, isActive ? 'text-accent-text' : 'text-muted-foreground')
              }
            >
              <item.icon className="size-[22px]" strokeWidth={1.9} aria-hidden />
              <span className="max-w-full truncate">{item.shortLabel ?? item.label}</span>
              {count > 0 && (
                <span
                  className="absolute right-[calc(50%-18px)] top-1 size-2 rounded-full bg-danger"
                  aria-hidden
                />
              )}
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={onOpenMenu}
          className={cn(itemClasses, 'text-muted-foreground')}
          aria-label="Ещё разделы"
        >
          <Ellipsis className="size-[22px]" strokeWidth={1.9} aria-hidden />
          <span>Ещё</span>
        </button>
      </div>
    </nav>
  );
}
