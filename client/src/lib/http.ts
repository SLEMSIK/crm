import axios, { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import type { ApiErrorBody, AuthResponse } from '@crm/shared';
import { ApiError } from './errors';
import { queryClient, queryKeys } from './queryClient';

export const http = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: { Accept: 'application/json' },
});

interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

/** Запросы, для которых 401 — обычный ответ, а не повод обновлять токен. */
const NO_REFRESH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout', '/invites/register'];

let refreshPromise: Promise<boolean> | null = null;

function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post<AuthResponse>('/api/auth/refresh', null, { withCredentials: true })
      .then((response) => {
        queryClient.setQueryData(queryKeys.me, response.data.user);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/** Сбрасывает сессию на клиенте: гарды роутера сами уведут на страницу входа. */
export function resetSession(): void {
  queryClient.setQueryData(queryKeys.me, null);
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== 'auth',
  });
}

function isErrorBody(data: unknown): data is ApiErrorBody {
  if (typeof data !== 'object' || data === null || !('error' in data)) return false;
  const inner = (data as { error: unknown }).error;
  return typeof inner === 'object' && inner !== null && 'message' in inner;
}

function toApiError(error: AxiosError): ApiError {
  const status = error.response?.status ?? 0;
  const data: unknown = error.response?.data;
  if (isErrorBody(data)) {
    return new ApiError(status, data.error.code, data.error.message, data.error.fields);
  }
  if (!error.response) {
    return new ApiError(0, 'network_error', 'Нет связи с сервером. Проверьте подключение.');
  }
  if (status === 413) {
    return new ApiError(status, 'file_too_large', 'Файл слишком большой.');
  }
  if (status === 429) {
    return new ApiError(status, 'rate_limited', 'Слишком много попыток. Попробуйте позже.');
  }
  return new ApiError(status, 'unknown_error', 'Ошибка сервера. Попробуйте ещё раз.');
}

http.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error)) throw error;
    const config = error.config as RetriableConfig | undefined;
    const url = config?.url ?? '';
    const canRefresh =
      error.response?.status === 401 &&
      config !== undefined &&
      !config._retried &&
      !NO_REFRESH_PATHS.some((path) => url.startsWith(path));

    if (canRefresh && config) {
      config._retried = true;
      const refreshed = await refreshSession();
      if (refreshed) return http.request(config);
      resetSession();
    }
    throw toApiError(error);
  },
);

export async function get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const response = await http.get<T>(url, config);
  return response.data;
}

export async function post<T>(
  url: string,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<T> {
  const response = await http.post<T>(url, body, config);
  return response.data;
}

export async function patch<T>(url: string, body?: unknown): Promise<T> {
  const response = await http.patch<T>(url, body);
  return response.data;
}

export async function put<T>(url: string, body?: unknown): Promise<T> {
  const response = await http.put<T>(url, body);
  return response.data;
}

export async function del(url: string): Promise<void> {
  await http.delete(url);
}
