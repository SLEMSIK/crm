import {
  Building2,
  CalendarDays,
  ChartColumn,
  LayoutDashboard,
  MessagesSquare,
  Receipt,
  ScrollText,
  Settings,
  SquareCheckBig,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { can, type Permission, type Role } from '@crm/shared';

export interface NavItem {
  to: string;
  label: string;
  /** Короткая подпись для нижней навигации на телефоне. */
  shortLabel?: string;
  icon: LucideIcon;
  permission?: Permission;
  /** Ключ счётчика: задачи и заявки — из GET /nav-counters, мессенджер — из списка чатов. */
  counter?: 'tasks' | 'payments' | 'messenger';
  end?: boolean;
  /** Раздел временно убран из меню; страница и маршрут остаются. */
  hidden?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Дашборд', icon: LayoutDashboard, end: true },
  {
    to: '/messenger',
    label: 'Мессенджер',
    shortLabel: 'Чаты',
    icon: MessagesSquare,
    counter: 'messenger',
    hidden: true,
  },
  { to: '/tasks', label: 'Задачи', icon: SquareCheckBig, counter: 'tasks' },
  { to: '/calendar', label: 'Календарь', icon: CalendarDays },
  {
    to: '/payments',
    label: 'Оплата счетов',
    shortLabel: 'Счета',
    icon: Receipt,
    counter: 'payments',
  },
  { to: '/counterparties', label: 'Контрагенты', icon: Building2 },
  { to: '/employees', label: 'Сотрудники', icon: Users },
  { to: '/analytics', label: 'Аналитика', icon: ChartColumn },
  { to: '/audit', label: 'Журнал действий', icon: ScrollText, permission: 'audit.view' },
  { to: '/settings', label: 'Настройки', icon: Settings, permission: 'settings.manage' },
];

export function navItemsFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter(
    (item) => !item.hidden && (!item.permission || can(role, item.permission)),
  );
}

/** Пункты нижней навигации на телефоне. Остальное — в выезжающем меню. */
export const BOTTOM_NAV_PATHS = ['/', '/messenger', '/tasks', '/calendar', '/payments'] as const;

export type NavCounters = Partial<Record<NonNullable<NavItem['counter']>, number>>;
