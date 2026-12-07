import { QueryClient } from '@tanstack/react-query';
import { isApiError } from './errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
        return failureCount < 2;
      },
    },
  },
});

export const queryKeys = {
  me: ['auth', 'me'] as const,
  users: (params?: unknown) => (params ? (['users', params] as const) : (['users'] as const)),
  invites: (params?: unknown) => (params ? (['invites', params] as const) : (['invites'] as const)),
  inviteCheck: (token: string) => ['invite-check', token] as const,
  departments: ['departments'] as const,
  employees: (params?: unknown) =>
    params ? (['employees', params] as const) : (['employees'] as const),
  employee: (id: string) => ['employee', id] as const,
  notifications: ['notifications'] as const,
};
