import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { AppLayout } from '@/components/layout/app-layout';
import {
  GuestOnly,
  LegacyUsersRedirect,
  RequireAuth,
  RequirePermission,
} from '@/components/layout/guards';
import { FullScreenLoader } from '@/components/layout/page-fallback';

/** Код страниц подгружается по маршрутам. */
const page = {
  login: () => import('@/pages/login').then((m) => ({ Component: m.default })),
  invite: () => import('@/pages/invite').then((m) => ({ Component: m.default })),
  changePassword: () => import('@/pages/change-password').then((m) => ({ Component: m.default })),
  dashboard: () => import('@/pages/dashboard').then((m) => ({ Component: m.default })),
  messenger: () => import('@/pages/messenger').then((m) => ({ Component: m.default })),
  profile: () => import('@/pages/profile').then((m) => ({ Component: m.default })),
  employees: () => import('@/pages/employees').then((m) => ({ Component: m.default })),
  notFound: () => import('@/pages/not-found').then((m) => ({ Component: m.default })),
  tasks: () => import('@/pages/tasks').then((m) => ({ Component: m.default })),
  calendar: () => import('@/pages/calendar').then((m) => ({ Component: m.default })),
  payments: () => import('@/pages/payments').then((m) => ({ Component: m.default })),
  counterparties: () => import('@/pages/counterparties').then((m) => ({ Component: m.default })),
  analytics: () => import('@/pages/analytics').then((m) => ({ Component: m.default })),
  audit: () => import('@/pages/audit').then((m) => ({ Component: m.default })),
  settings: () => import('@/pages/settings').then((m) => ({ Component: m.default })),
  notifications: () => import('@/pages/notifications').then((m) => ({ Component: m.default })),
};

const routes: RouteObject[] = [
  {
    HydrateFallback: FullScreenLoader,
    children: [
      {
        Component: GuestOnly,
        children: [{ path: '/login', lazy: page.login }],
      },
      { path: '/invite/:token', lazy: page.invite },
      {
        Component: RequireAuth,
        children: [
          { path: '/change-password', lazy: page.changePassword },
          {
            Component: AppLayout,
            children: [
              { index: true, lazy: page.dashboard },
              // Список чатов и открытый чат — один маршрут; ?m=<id> ведёт к сообщению.
              { path: 'messenger/:chatId?', lazy: page.messenger },
              // Один маршрут на список и карточку: страница не перемонтируется при открытии задачи.
              { path: 'tasks/:taskId?', lazy: page.tasks },
              { path: 'calendar', lazy: page.calendar },
              { path: 'payments', lazy: page.payments },
              // Список и карточка контрагента — один маршрут.
              { path: 'counterparties/:counterpartyId?', lazy: page.counterparties },
              { path: 'employees', lazy: page.employees },
              { path: 'analytics', lazy: page.analytics },
              { path: 'profile', lazy: page.profile },
              { path: 'notifications', lazy: page.notifications },
              {
                element: <RequirePermission permission="users.manage" />,
                // Управление пользователями переехало в настройки системы.
                children: [{ path: 'users', element: <LegacyUsersRedirect /> }],
              },
              {
                element: <RequirePermission permission="audit.view" />,
                children: [{ path: 'audit', lazy: page.audit }],
              },
              {
                element: <RequirePermission permission="settings.manage" />,
                children: [{ path: 'settings/:section?', lazy: page.settings }],
              },
              { path: '*', lazy: page.notFound },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
