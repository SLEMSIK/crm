import type { NotificationPrefs } from './system';
import type { InviteStatus, Role, TASK_VIEW_VALUES, Theme, UserStatus } from './constants';

/** Все даты в API — строки ISO 8601 (UTC). */
export type IsoDate = string;

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Ошибки по полям: путь → сообщение. */
    fields?: Record<string, string>;
  };
}

/** Краткие сведения о пользователе — для списков, чипов, аватаров. */
export interface UserBrief {
  id: string;
  email: string;
  lastName: string;
  firstName: string;
  middleName: string;
  avatarFileId: string | null;
}

/** Публичный профиль сотрудника — виден всем авторизованным. */
export interface EmployeeDto extends UserBrief {
  phone: string;
  role: Role;
  departmentId: string | null;
  departmentName: string | null;
  position: string;
}

/** Полные сведения — для самого пользователя и администратора. */
export interface UserDto extends EmployeeDto {
  status: UserStatus;
  theme: Theme;
  tasksView: (typeof TASK_VIEW_VALUES)[number];
  mustChangePassword: boolean;
  notificationPrefs: NotificationPrefs;
  createdAt: IsoDate;
  lastLoginAt: IsoDate | null;
}

export interface AuthResponse {
  user: UserDto;
}

export interface DepartmentDto {
  id: string;
  name: string;
  headId: string | null;
  head: UserBrief | null;
  membersCount: number;
  createdAt: IsoDate;
}

export interface InviteDto {
  id: string;
  role: Role;
  departmentId: string | null;
  departmentName: string | null;
  status: InviteStatus;
  createdAt: IsoDate;
  createdBy: UserBrief | null;
  usedBy: UserBrief | null;
  usedAt: IsoDate | null;
}

export interface CreateInviteResponse {
  invite: InviteDto;
  /** Одноразовый токен. Показывается только один раз — в базе хранится хеш. */
  token: string;
}

export interface InviteCheckResponse {
  valid: boolean;
  role?: Role;
  departmentName?: string | null;
}

export interface FileDto {
  id: string;
  originalName: string;
  mime: string;
  size: number;
  uploadedById: string | null;
  createdAt: IsoDate;
}

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  actor: UserBrief | null;
  /** Сколько одинаковых непрочитанных событий собрано в этом уведомлении. */
  count: number;
  readAt: IsoDate | null;
  createdAt: IsoDate;
}
