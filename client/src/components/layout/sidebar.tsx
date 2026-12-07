import { CompanyBrand } from './company-brand';
import { NavLink } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Role } from '@crm/shared';
import { CountBadge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { navItemsFor, type NavCounters } from './nav';

interface SidebarNavProps {
  role: Role;
  collapsed?: boolean;
  counters?: NavCounters;
  onNavigate?: () => void;
}

/** Список разделов — общий для сайдбара и выезжающего меню. */
export function SidebarNav({ role, collapsed = false, counters, onNavigate }: SidebarNavProps) {
  return (
    <nav aria-label="Разделы" className="flex flex-col gap-0.5">
      {navItemsFor(role).map((item) => {
        const count = item.counter ? (counters?.[item.counter] ?? 0) : 0;
        return (
          <Tooltip key={item.to} label={item.label} side="right" disabled={!collapsed}>
            <NavLink
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              aria-label={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'group relative flex h-10 items-center gap-3 rounded-md px-2.5 text-sm font-medium transition-colors',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-muted-foreground hover:bg-fill/15 hover:text-foreground',
                )
              }
            >
              <item.icon className="size-[18px] shrink-0" strokeWidth={2} aria-hidden />
              {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
              {count > 0 &&
                (collapsed ? (
                  <span
                    className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger"
                    aria-hidden
                  />
                ) : (
                  <CountBadge count={count} />
                ))}
            </NavLink>
          </Tooltip>
        );
      })}
    </nav>
  );
}

interface SidebarProps {
  role: Role;
  collapsed: boolean;
  counters?: NavCounters;
  onToggle: () => void;
}

/** Сайдбар для планшета и десктопа. Сворачивается до иконок. */
export function Sidebar({ role, collapsed, counters, onToggle }: SidebarProps) {
  return (
    <aside
      className={cn(
        'glass sticky top-3 z-30 hidden h-[calc(100dvh-1.5rem)] shrink-0 flex-col rounded-2xl p-2.5 transition-[width] duration-200 md:flex',
        collapsed ? 'w-[68px]' : 'w-[248px]',
      )}
    >
      <div
        className={cn(
          'mb-3 flex h-11 items-center gap-2.5 px-1.5',
          collapsed && 'justify-center px-0',
        )}
      >
        <CompanyBrand collapsed={collapsed} className={collapsed ? undefined : 'px-1.5'} />
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <SidebarNav role={role} collapsed={collapsed} counters={counters} />
      </div>
      <Tooltip label="Развернуть меню" side="right" disabled={!collapsed}>
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
          aria-expanded={!collapsed}
          className={cn(
            'mt-2 flex h-10 items-center gap-3 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-fill/15 hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-[18px]" aria-hidden />
          ) : (
            <>
              <PanelLeftClose className="size-[18px]" aria-hidden />
              <span>Свернуть</span>
            </>
          )}
        </button>
      </Tooltip>
    </aside>
  );
}
