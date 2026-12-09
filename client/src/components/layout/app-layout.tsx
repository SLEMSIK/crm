import { useNavCounters } from '@/features/notifications/use-notifications';
import { useApplySettings, useSettings } from '@/hooks/useSettings';
import { CompanyBrand } from './company-brand';
import { useEffect, useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ROLE_LABELS, fullName } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { Sheet } from '@/components/ui/sheet';
import { useUnreadChatsCount } from '@/features/messenger/hooks';
import { TaskHosts } from '@/features/tasks/task-hosts';
import { useCurrentUser } from '@/hooks/useAuth';
import { useSocket } from '@/hooks/useSocket';
import { useUiStore } from '@/stores/ui';
import { Header } from './header';
import { MobileNav } from './mobile-nav';
import { PageTransition } from './page-transition';
import { Sidebar, SidebarNav } from './sidebar';

export function AppLayout() {
  const user = useCurrentUser();
  const location = useLocation();
  const collapsed = useUiStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const [menuOpen, setMenuOpen] = useState(false);

  useSocket(user.id);
  useApplySettings();
  const navCounters = useNavCounters();
  const unreadChats = useUnreadChatsCount();
  const counters = useMemo(
    () => ({ ...navCounters, messenger: unreadChats }),
    [navCounters, unreadChats],
  );
  const { companyName } = useSettings().general;

  // Непрочитанные чаты видны в заголовке вкладки: «(3) Компания».
  useEffect(() => {
    document.title = unreadChats > 0 ? `(${unreadChats}) ${companyName}` : companyName;
  }, [unreadChats, companyName]);
  // Мессенджер — один экран на список и чат: при смене чата страница не перемонтируется.
  const pageKey = location.pathname.startsWith('/messenger') ? '/messenger' : location.pathname;

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1680px] md:gap-3 md:p-3">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        К содержимому
      </a>

      <Sidebar
        role={user.role}
        collapsed={collapsed}
        counters={counters}
        onToggle={toggleSidebar}
      />

      <div className="flex min-w-0 flex-1 flex-col md:gap-3">
        <Header user={user} onOpenMenu={() => setMenuOpen(true)} />
        <main id="main" className="min-w-0 flex-1 px-4 pb-24 pt-5 md:px-1 md:pb-6 md:pt-2">
          <PageTransition key={pageKey}>
            <Outlet />
          </PageTransition>
        </main>
      </div>

      <MobileNav role={user.role} counters={counters} onOpenMenu={() => setMenuOpen(true)} />

      <Sheet open={menuOpen} onOpenChange={setMenuOpen} title="Меню">
        <div className="pt-safe-4 flex items-center px-4 pb-3">
          <CompanyBrand />
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2.5">
          <SidebarNav role={user.role} counters={counters} onNavigate={() => setMenuOpen(false)} />
        </div>
        <div className="pb-safe-3 border-t px-4 pt-3">
          <div className="flex items-center gap-3">
            <Avatar user={user} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{fullName(user)}</p>
              <p className="truncate text-xs text-muted-foreground">{ROLE_LABELS[user.role]}</p>
            </div>
          </div>
        </div>
      </Sheet>

      <TaskHosts />
    </div>
  );
}
