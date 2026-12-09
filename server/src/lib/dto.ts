import { eq, getTableColumns } from 'drizzle-orm';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type EmployeeDto,
  type FileDto,
  type NotificationPrefs,
  type UserBrief,
  type UserDto,
} from '@crm/shared';
import { db } from '../db';
import { departments, users, type FileRow, type UserRow } from '../db/schema';

export type UserWithDepartment = UserRow & { departmentName: string | null };

/** Базовый запрос пользователей с названием отдела. */
export const selectUsers = () =>
  db
    .select({ ...getTableColumns(users), departmentName: departments.name })
    .from(users)
    .leftJoin(departments, eq(users.departmentId, departments.id));

export function findUserWithDepartment(id: string): UserWithDepartment | undefined {
  return selectUsers().where(eq(users.id, id)).get();
}

/** Личные настройки уведомлений с подставленными значениями по умолчанию. */
export function resolvePrefs(stored: NotificationPrefs | null): NotificationPrefs {
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    ...stored,
    categories: { ...DEFAULT_NOTIFICATION_PREFS.categories, ...stored?.categories },
    messenger: { ...DEFAULT_NOTIFICATION_PREFS.messenger, ...stored?.messenger },
  };
}

export function toUserBrief(row: UserRow): UserBrief {
  return {
    id: row.id,
    email: row.email,
    lastName: row.lastName,
    firstName: row.firstName,
    middleName: row.middleName,
    avatarFileId: row.avatarFileId,
  };
}

export function toEmployeeDto(row: UserWithDepartment): EmployeeDto {
  return {
    ...toUserBrief(row),
    phone: row.phone,
    role: row.role,
    departmentId: row.departmentId,
    departmentName: row.departmentName,
    position: row.position,
  };
}

export function toUserDto(row: UserWithDepartment): UserDto {
  return {
    ...toEmployeeDto(row),
    status: row.status,
    theme: row.theme,
    tasksView: row.tasksView,
    mustChangePassword: row.mustChangePassword,
    notificationPrefs: resolvePrefs(row.notificationPrefs),
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  };
}

export function toFileDto(row: FileRow): FileDto {
  return {
    id: row.id,
    originalName: row.originalName,
    mime: row.mime,
    size: row.size,
    uploadedById: row.uploadedById,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Строка для регистронезависимого поиска по ФИО и email. */
export function buildSearchText(
  user: Pick<UserRow, 'lastName' | 'firstName' | 'middleName' | 'email'>,
): string {
  return [user.lastName, user.firstName, user.middleName, user.email]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** Экранирует спецсимволы LIKE; использовать вместе с ESCAPE '\'. */
export function likePattern(search: string): string {
  return `%${search.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
