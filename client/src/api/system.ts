import type {
  AuditListParams,
  AuditLogDto,
  ClientSettings,
  NavCountersDto,
  NotificationListParams,
  NotificationPage,
  NotificationPrefsInput,
  NotificationTab,
  NotificationUnreadCounts,
  Paginated,
  PublicSettings,
  SettingsSection,
  StorageUsageDto,
  SystemSettings,
  UserDto,
} from '@crm/shared';
import { fileNameFrom } from '@/lib/download';
import { get, http, patch, post } from '@/lib/http';

/** Убирает пустые значения из параметров запроса. */
function clean(params: object): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number') result[key] = value;
    else if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const notificationsApi = {
  list: (params: NotificationListParams) =>
    get<NotificationPage>('/notifications', { params: clean(params) }),
  unreadCount: () => get<NotificationUnreadCounts>('/notifications/unread-count'),
  read: (id: string) => post<void>(`/notifications/${id}/read`),
  readAll: (tab: NotificationTab) => post<void>('/notifications/read-all', { tab }),
  updatePrefs: (input: NotificationPrefsInput) => patch<UserDto>('/profile/notifications', input),
};

export const navApi = {
  counters: () => get<NavCountersDto>('/nav-counters'),
};

export const auditApi = {
  list: (params: AuditListParams) =>
    get<Paginated<AuditLogDto>>('/audit', { params: clean(params) }),
  /** Выгрузка текущей выборки в Excel. */
  exportXlsx: async (params: AuditListParams): Promise<{ blob: Blob; fileName: string }> => {
    const response = await http.get<Blob>('/audit/export', {
      params: clean(params),
      responseType: 'blob',
    });
    return {
      blob: response.data,
      fileName: fileNameFrom(response.headers['content-disposition'], 'Журнал действий.xlsx'),
    };
  },
};

export const settingsApi = {
  client: () => get<ClientSettings>('/settings'),
  full: () => get<SystemSettings>('/settings/full'),
  public: () => get<PublicSettings>('/public/settings'),
  update: <S extends SettingsSection>(section: S, value: SystemSettings[S]) =>
    patch<SystemSettings>(`/settings/${section}`, value),
  storage: () => get<StorageUsageDto>('/settings/storage'),
};

/** Адрес логотипа компании; version меняется при замене файла и обходит кеш. */
export const logoUrl = (version: string | null) =>
  `/api/public/logo${version ? `?v=${encodeURIComponent(version)}` : ''}`;

/** Всё про уведомления начинается с 'notifications' — сбрасывается одним префиксом. */
export const notificationKeys = {
  all: ['notifications'] as const,
  list: (params: unknown) => ['notifications', 'list', params] as const,
  unread: ['notifications', 'unread-count'] as const,
};

export const navKeys = {
  counters: ['nav-counters'] as const,
};

export const auditKeys = {
  all: ['audit'] as const,
  list: (params: unknown) => ['audit', 'list', params] as const,
};

export const settingsKeys = {
  all: ['settings'] as const,
  client: ['settings', 'client'] as const,
  full: ['settings', 'full'] as const,
  public: ['settings', 'public'] as const,
  storage: ['settings', 'storage'] as const,
};
