import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Menu, User } from 'lucide-react';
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
import { NotificationBell } from '@/features/notifications/notification-bell';
import { HeaderTimer } from '@/features/tasks/header-timer';
import { useLogout } from '@/hooks/useAuth';
import { GlobalSearch } from './global-search';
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

      <GlobalSearch />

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
