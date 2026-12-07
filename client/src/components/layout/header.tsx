import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Menu, Search, User } from 'lucide-react';
import { ROLE_LABELS, fullName, type UserDto } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { HeaderTimer } from '@/features/tasks/header-timer';
import { useLogout } from '@/hooks/useAuth';
import { ThemeToggle } from './theme-toggle';

interface HeaderProps {
  user: UserDto;
  onOpenMenu: () => void;
}

export function Header({ user, onOpenMenu }: HeaderProps) {
  const navigate = useNavigate();
  const logout = useLogout();

  return (
    <header className="glass sticky top-0 z-20 flex h-14 items-center gap-1.5 rounded-none border-x-0 border-t-0 px-3 md:top-3 md:h-[60px] md:gap-2 md:rounded-2xl md:border md:px-3.5">
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden"
        onClick={onOpenMenu}
        aria-label="Открыть меню"
      >
        <Menu className="!size-5" aria-hidden />
      </Button>

      {/* Глобальный поиск появится вместе с задачами и заявками */}
      <Tooltip label="Поиск появится на следующих этапах" side="bottom">
        <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md bg-fill/10 px-3 text-sm text-subtle-foreground">
          <Search className="size-4 shrink-0" aria-hidden />
          <input
            type="search"
            disabled
            aria-label="Глобальный поиск"
            placeholder="Поиск: задачи, заявки, контрагенты, сотрудники"
            className="min-w-0 flex-1 cursor-not-allowed truncate bg-transparent outline-none placeholder:text-subtle-foreground"
          />
          <kbd className="hidden rounded-[6px] border bg-surface/60 px-1.5 py-0.5 font-sans text-[11px] font-medium sm:inline">
            ⌘K
          </kbd>
        </div>
      </Tooltip>

      <div className="ml-auto flex min-w-0 items-center gap-0.5 md:gap-1">
        <HeaderTimer />
        <NotificationBell />

        <ThemeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-1 rounded-full transition hover:opacity-90"
              aria-label="Меню пользователя"
            >
              <Avatar user={user} size="sm" className="md:size-9" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <div className="px-2.5 py-2">
              <p className="truncate text-sm font-semibold">{fullName(user)}</p>
              <p className="truncate text-xs text-muted-foreground">
                {ROLE_LABELS[user.role]}
                {user.departmentName ? ` · ${user.departmentName}` : ''}
              </p>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/profile">
                <User aria-hidden />
                Профиль
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              destructive
              onSelect={() => {
                logout.mutate(undefined, { onSettled: () => navigate('/login') });
              }}
            >
              <LogOut aria-hidden />
              Выход
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
