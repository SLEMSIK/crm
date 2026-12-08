import { z } from 'zod';
import {
  DEFAULT_PAGE_SIZE,
  INVITE_STATUSES,
  MAX_PAGE_SIZE,
  PASSWORD_MIN_LENGTH,
  PHONE_REGEX,
  ROLES,
  TASK_VIEW_VALUES,
  THEMES,
  USER_STATUSES,
} from './constants';

const trimmed = (max: number) => z.string().trim().max(max, `Не длиннее ${max} символов`);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Укажите email')
  .email('Некорректный email')
  .max(254);

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Минимум ${PASSWORD_MIN_LENGTH} символов`)
  .max(72, 'Не длиннее 72 символов');

export const idSchema = z.string().uuid('Некорректный идентификатор');

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  search: z.string().trim().max(100).optional(),
});

// ───── Авторизация ─────

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Введите пароль').max(72),
  remember: z.boolean().default(false),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Введите текущий пароль').max(72),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

// ───── Приглашения ─────

export const createInviteSchema = z.object({
  role: z.enum(ROLES),
  departmentId: idSchema.nullable().optional(),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const registerByInviteSchema = z.object({
  token: z.string().min(20).max(200),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterByInviteInput = z.infer<typeof registerByInviteSchema>;

export const inviteListQuerySchema = paginationSchema.extend({
  status: z.enum(INVITE_STATUSES).optional(),
});
export type InviteListQuery = z.infer<typeof inviteListQuerySchema>;

// ───── Пользователи ─────

export const userListQuerySchema = paginationSchema.extend({
  role: z.enum(ROLES).optional(),
  departmentId: z.union([idSchema, z.literal('none')]).optional(),
  /** Удалённые пользователи в списке не показываются. */
  status: z.enum(USER_STATUSES).exclude(['deleted']).optional(),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

export const updateUserSchema = z
  .object({
    role: z.enum(ROLES),
    departmentId: idSchema.nullable(),
    position: trimmed(120),
  })
  .partial();
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const resetPasswordSchema = z.object({
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

// ───── Отделы ─────

export const departmentSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(120, 'Не длиннее 120 символов'),
  headId: idSchema.nullable().optional(),
});
export type DepartmentInput = z.infer<typeof departmentSchema>;

// ───── Профиль ─────

export const updateProfileSchema = z
  .object({
    lastName: trimmed(60),
    firstName: trimmed(60),
    middleName: trimmed(60),
    phone: z.union([z.literal(''), z.string().regex(PHONE_REGEX, 'Формат: +7 (999) 123-45-67')]),
    theme: z.enum(THEMES),
    tasksView: z.enum(TASK_VIEW_VALUES),
  })
  .partial();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const setAvatarSchema = z.object({
  fileId: idSchema,
});

// ───── Сотрудники ─────

export const employeeListQuerySchema = paginationSchema.extend({
  role: z.enum(ROLES).optional(),
  departmentId: z.union([idSchema, z.literal('none')]).optional(),
  /** Список id через запятую — для подгрузки уже выбранных в UserSelect. */
  ids: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : undefined))
    .pipe(z.array(idSchema).max(MAX_PAGE_SIZE).optional()),
});
export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;
