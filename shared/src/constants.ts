export const ROLES = ['admin', 'manager', 'employee', 'warehouse'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Администратор',
  manager: 'Менеджер',
  employee: 'Сотрудник',
  warehouse: 'Сотрудник склада',
};

/** deleted — удалён администратором: войти нельзя, в списках не виден, в истории остаётся. */
export const USER_STATUSES = ['active', 'blocked', 'deleted'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  active: 'Активен',
  blocked: 'Заблокирован',
  deleted: 'Удалён',
};

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  light: 'Светлая',
  dark: 'Тёмная',
  system: 'Как в системе',
};

/** Вид страницы «Задачи», запоминается за пользователем. */
export const TASK_VIEW_VALUES = ['list', 'deadlines', 'kanban', 'gantt'] as const;

export const INVITE_STATUSES = ['active', 'used', 'revoked'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const INVITE_STATUS_LABELS: Record<InviteStatus, string> = {
  active: 'Активно',
  used: 'Использовано',
  revoked: 'Отозвано',
};

/** Права, которые различаются по ролям. Всё остальное доступно всем. */
export const PERMISSIONS = [
  'users.manage',
  'invites.manage',
  'departments.manage',
  'audit.view',
  'settings.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: [],
  employee: [],
  warehouse: [],
};

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export const TIMEZONE = 'Europe/Moscow' as const;

export const PASSWORD_MIN_LENGTH = 8;

export const MAX_FILE_SIZE_MB = 200;

/** Разрешённые типы файлов: расширение → MIME. */
export const ALLOWED_FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const ALLOWED_FILE_EXTENSIONS = Object.keys(ALLOWED_FILE_TYPES);

/** MIME-типы, которые можно показать в предпросмотре прямо в браузере. */
export const PREVIEWABLE_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

export const PHONE_REGEX = /^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/;

/** События Socket.io (сервер → клиент). */
export const SOCKET_EVENTS = {
  forceLogout: 'auth:logout',
  notification: 'notification:new',
  userUpdated: 'user:updated',
  /** Задача создана/изменена/удалена или в ней новый комментарий: { id, kind }. */
  taskChanged: 'task:changed',
  /** У текущего пользователя запущен или остановлен таймер. */
  timerChanged: 'timer:changed',
  /** Событие календаря создано/изменено/удалено или получен ответ участника: { id, kind }. */
  eventChanged: 'event:changed',
  /** Заявка на оплату создана/изменена/перемещена/удалена или в ней новый комментарий: { id, kind }. */
  paymentChanged: 'payment:changed',
  /** Администратор изменил настройки системы: { section }. */
  settingsChanged: 'settings:changed',
  /** Уведомления прочитаны в другой вкладке или изменились счётчики сайдбара. */
  countersChanged: 'counters:changed',
  /** Новое сообщение в чате: ChatMessageEvent. */
  chatMessage: 'chat:message',
  /** Сообщение изменено, удалено, закреплено, получило реакцию или ответ в треде. */
  chatMessageUpdated: 'chat:message-updated',
  /** Участник дочитал чат до сообщения: ChatReadEvent. */
  chatRead: 'chat:read',
  /** Участник печатает: ChatTypingEvent. */
  chatTyping: 'chat:typing',
  /** Изменился чат, состав участников или личное состояние чата: ChatChangedEvent. */
  chatChanged: 'chat:changed',
  /** Пользователь появился в сети или вышел: PresenceEvent. */
  presence: 'presence:changed',
} as const;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
