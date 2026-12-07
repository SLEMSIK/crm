import {
  NOTIFICATION_TABS,
  NOTIFICATION_TAB_LABELS,
  type NotificationTab,
  type NotificationUnreadCounts,
} from '@crm/shared';
import { cn } from '@/lib/utils';

interface NotificationTabsProps {
  value: NotificationTab;
  onChange: (tab: NotificationTab) => void;
  counts: NotificationUnreadCounts;
  className?: string;
}

/** Вкладки «Все / Задачи / Счета / Календарь» с числом непрочитанных. */
export function NotificationTabs({ value, onChange, counts, className }: NotificationTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Тип уведомлений"
      className={cn(
        'scrollbar-thin inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg bg-fill/15 p-1',
        className,
      )}
    >
      {NOTIFICATION_TABS.map((tab) => {
        const active = tab === value;
        const count = counts[tab];
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 text-[13px] font-medium transition',
              active
                ? 'bg-surface/90 text-foreground shadow-glass-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {NOTIFICATION_TAB_LABELS[tab]}
            {count > 0 && (
              <span
                className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-primary-foreground"
                aria-label={`непрочитанных: ${count}`}
              >
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
