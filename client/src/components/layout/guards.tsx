import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { can, type Permission } from '@crm/shared';
import { useAuth } from '@/hooks/useAuth';
import { FullScreenLoader } from './page-fallback';

/** Только для авторизованных. При mustChangePassword — на экран смены пароля. */
export function RequireAuth() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullScreenLoader />;
  if (!user) {
    const from = location.pathname + location.search;
    return <Navigate to="/login" replace state={from === '/' ? undefined : { from }} />;
  }
  if (user.mustChangePassword && location.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />;
  }
  return <Outlet />;
}

/** Только для гостей: вошедшего пользователя отправляет в систему. */
export function GuestOnly() {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullScreenLoader />;
  if (user) {
    const state = location.state as { from?: string } | null;
    return <Navigate to={state?.from ?? '/'} replace />;
  }
  return <Outlet />;
}

/** Раздел только для ролей с нужным правом. Сервер проверяет права независимо. */
export function RequirePermission({ permission }: { permission: Permission }) {
  const { user } = useAuth();
  if (!user || !can(user.role, permission)) return <Navigate to="/" replace />;
  return <Outlet />;
}

/** Старый адрес /users (в том числе с ?tab=) ведёт в нужный раздел настроек. */
export function LegacyUsersRedirect() {
  const [searchParams] = useSearchParams();
  const tab = searchParams.get('tab');
  if (tab === 'departments') return <Navigate to="/settings/departments" replace />;
  return (
    <Navigate to={tab === 'invites' ? '/settings/users?tab=invites' : '/settings/users'} replace />
  );
}
