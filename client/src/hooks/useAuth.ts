import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UserDto } from '@crm/shared';
import { authApi } from '@/api';
import { resetSession } from '@/lib/http';
import { queryKeys } from '@/lib/queryClient';

/** Текущий пользователь. Источник истины — кэш запроса ['auth', 'me']. */
export function useAuth() {
  const query = useQuery({
    queryKey: queryKeys.me,
    queryFn: authApi.me,
    staleTime: Infinity,
    retry: false,
  });
  return {
    user: query.data ?? null,
    isLoading: query.isPending,
    isError: query.isError,
    refetch: query.refetch,
  };
}

/** Пользователь внутри защищённых маршрутов (гард гарантирует, что он есть). */
export function useCurrentUser(): UserDto {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser вызван вне защищённого маршрута');
  return user;
}

export function useSetCurrentUser() {
  const queryClient = useQueryClient();
  return (user: UserDto) => queryClient.setQueryData(queryKeys.me, user);
}

export function useLogout() {
  return useMutation({
    mutationFn: authApi.logout,
    onSettled: () => resetSession(),
  });
}
