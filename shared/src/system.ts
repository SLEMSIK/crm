import { z } from 'zod';
import { ALLOWED_FILE_EXTENSIONS, MAX_FILE_SIZE_MB, TIMEZONE } from './constants';
import { CURRENCIES, type Currency } from './payments';
import { idSchema, paginationSchema } from './schemas';
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, type TaskPriority } from './tasks';
import type { IsoDate, NotificationDto, UserBrief } from './types';

// ───── Уведомления ─────

/** Группы типов уведомлений, которые пользователь может отключить в профиле. */
export const NOTIFICATION_CATEGORIES = [
  'assignments',
  'mentions',
  'comments',
  'deadlines',
  'payments',
  'events',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  assignments: 'Назначения и статусы задач',
  mentions: 'Упоминания',
  comments: 'Комментарии',
  deadlines: 'Сроки задач',
  payments: 'Счета',
  events: 'События календаря',
};
export const NOTIFICATION_CATEGORY_HINTS: Record<NotificationCategory, string> = {
  assignments: 'Вас назначили исполнителем или наблюдателем, задача сменила статус',
  mentions: 'Вас упомянули в комментарии к задаче или заявке',
  comments: 'Новые комментарии в ваших задачах и заявках',
  deadlines: 'Срок задачи подходит или уже прошёл',
  payments: 'Заявки на оплату: новые, утверждённые, отклонённые, оплаченные, сроки оплаты',
  events: 'Приглашения, изменения, отмены и напоминания о событиях',
};

/** Категория по типу уведомления. null — системное, отключить нельзя. */
export function notificationCategory(type: string): NotificationCategory | null {
  if (type === 'task_mention' || type === 'payment_mention') return 'mentions';
  if (type === 'task_comment' || type === 'payment_comment') return 'comments';
  if (type === 'task_deadline_soon' || type === 'task_overdue') return 'deadlines';
  if (type.startsWith('task_')) return 'assignments';
  if (type.startsWith('payment_')) return 'payments';
  if (type.startsWith('event_')) return 'events';
  return null;
}

/** Вкладки центра уведомлений — по типу объекта. */
export const NOTIFICATION_TABS = ['all', 'tasks', 'payments', 'calendar'] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];
export const NOTIFICATION_TAB_LABELS: Record<NotificationTab, string> = {
  all: 'Все',
  tasks: 'Задачи',
  payments: 'Счета',
  calendar: 'Календарь',
};
export const NOTIFICATION_TAB_ENTITY: Record<Exclude<NotificationTab, 'all'>, string> = {
  tasks: 'task',
  payments: 'payment',
  calendar: 'event',
};

export interface NotificationPrefs {
  /** Какие категории получать. */
  categories: Record<NotificationCategory, boolean>;
  /** Показывать системные уведомления браузера (Notification API). */
  browser: boolean;
  /** Проигрывать звук при новом уведомлении. */
  sound: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  categories: {
    assignments: true,
    mentions: true,
    comments: true,
    deadlines: true,
    payments: true,
    events: true,
  },
  browser: false,
  sound: false,
};

export const notificationPrefsSchema = z
  .object({
    categories: z
      .object(
        Object.fromEntries(NOTIFICATION_CATEGORIES.map((key) => [key, z.boolean()])) as Record<
          NotificationCategory,
          z.ZodBoolean
        >,
      )
      .partial(),
    browser: z.boolean(),
    sound: z.boolean(),
  })
  .partial();
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;

/** GET /notifications — подгрузка «курсором»: before = createdAt последнего показанного. */
export const notificationListQuerySchema = z.object({
  tab: z.enum(NOTIFICATION_TABS).default('all'),
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  before: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export interface NotificationListParams {
  tab?: NotificationTab;
  unread?: 'true';
  before?: string;
  limit?: number;
}
export interface NotificationPage {
  items: NotificationDto[];
  /** Значение before для следующей страницы; null — больше нет. */
  nextBefore: IsoDate | null;
}

/** POST /notifications/read-all */
export const notificationReadAllSchema = z.object({
  tab: z.enum(NOTIFICATION_TABS).default('all'),
});

/** GET /notifications/unread-count */
export type NotificationUnreadCounts = Record<NotificationTab, number>;

/** GET /nav-counters — счётчики на пунктах сайдбара. */
export interface NavCountersDto {
  /** Просроченные задачи пользователя + непрочитанные комментарии. */
  tasks: number;
  /** Заявки, которые ждут действия пользователя. */
  payments: number;
}

// ───── Журнал действий ─────

export const AUDIT_ACTIONS = [
  'create',
  'update',
  'delete',
  'status_change',
  'login',
  'login_failed',
  'logout',
  'block',
  'unblock',
  'password_change',
  'password_reset',
  'invite_create',
  'invite_revoke',
  'invite_use',
  'comment_create',
  'comment_update',
  'comment_delete',
  'time_add',
  'time_update',
  'time_delete',
  'attach',
  'detach',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Создание',
  update: 'Изменение',
  delete: 'Удаление',
  status_change: 'Смена статуса',
  login: 'Вход',
  login_failed: 'Неудачный вход',
  logout: 'Выход',
  block: 'Блокировка',
  unblock: 'Разблокировка',
  password_change: 'Смена пароля',
  password_reset: 'Сброс пароля',
  invite_create: 'Создание приглашения',
  invite_revoke: 'Отзыв приглашения',
  invite_use: 'Регистрация по приглашению',
  comment_create: 'Новый комментарий',
  comment_update: 'Изменение комментария',
  comment_delete: 'Удаление комментария',
  time_add: 'Запись времени',
  time_update: 'Изменение времени',
  time_delete: 'Удаление времени',
  attach: 'Прикрепление файла',
  detach: 'Открепление файла',
};

export const AUDIT_ENTITIES = [
  'task',
  'event',
  'payment',
  'counterparty',
  'user',
  'settings',
  'auth',
  'department',
  'invite',
  'file',
  'recurring_rule',
] as const;
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];
export const AUDIT_ENTITY_LABELS: Record<AuditEntity, string> = {
  task: 'Задача',
  event: 'Событие',
  payment: 'Заявка на оплату',
  counterparty: 'Контрагент',
  user: 'Пользователь',
  settings: 'Настройки',
  auth: 'Вход в систему',
  department: 'Отдел',
  invite: 'Приглашение',
  file: 'Файл',
  recurring_rule: 'Регулярная задача',
};

export const auditListQuerySchema = paginationSchema.extend({
  actorId: idSchema.optional(),
  entityType: z.enum(AUDIT_ENTITIES).optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;
export interface AuditListParams {
  page?: number;
  limit?: number;
  search?: string;
  actorId?: string;
  entityType?: AuditEntity;
  action?: AuditAction;
  from?: string;
  to?: string;
  order?: 'asc' | 'desc';
}

export interface AuditLogDto {
  id: string;
  createdAt: IsoDate;
  /** null — действие системы или неизвестный пользователь (неудачный вход). */
  actor: UserBrief | null;
  action: AuditAction;
  entityType: AuditEntity;
  entityId: string | null;
  /** Путь в клиенте к объекту; null — открыть нечего (объект удалён или у него нет страницы). */
  link: string | null;
  summary: string;
  /** Поля «было → стало». */
  changes: Record<string, { from: unknown; to: unknown }> | null;
  ip: string | null;
}

// ───── Настройки системы ─────

/** Палитра цветов уровней важности — имена токенов (--event-<цвет>). */
export const PRIORITY_COLORS = [
  'gray',
  'blue',
  'teal',
  'green',
  'orange',
  'red',
  'pink',
  'purple',
] as const;
export type PriorityColor = (typeof PRIORITY_COLORS)[number];
export const PRIORITY_COLOR_LABELS: Record<PriorityColor, string> = {
  gray: 'Серый',
  blue: 'Синий',
  teal: 'Бирюзовый',
  green: 'Зелёный',
  orange: 'Оранжевый',
  red: 'Красный',
  pink: 'Розовый',
  purple: 'Фиолетовый',
};

export const SETTINGS_TIMEZONES = [
  'Europe/Kaliningrad',
  'Europe/Moscow',
  'Europe/Samara',
  'Asia/Yekaterinburg',
  'Asia/Omsk',
  'Asia/Novosibirsk',
  'Asia/Krasnoyarsk',
  'Asia/Irkutsk',
  'Asia/Yakutsk',
  'Asia/Vladivostok',
  'Asia/Magadan',
  'Asia/Kamchatka',
] as const;
export type SettingsTimezone = (typeof SETTINGS_TIMEZONES)[number];
export const SETTINGS_TIMEZONE_LABELS: Record<SettingsTimezone, string> = {
  'Europe/Kaliningrad': 'Калининград (UTC+2)',
  'Europe/Moscow': 'Москва (UTC+3)',
  'Europe/Samara': 'Самара (UTC+4)',
  'Asia/Yekaterinburg': 'Екатеринбург (UTC+5)',
  'Asia/Omsk': 'Омск (UTC+6)',
  'Asia/Novosibirsk': 'Новосибирск (UTC+7)',
  'Asia/Krasnoyarsk': 'Красноярск (UTC+7)',
  'Asia/Irkutsk': 'Иркутск (UTC+8)',
  'Asia/Yakutsk': 'Якутск (UTC+9)',
  'Asia/Vladivostok': 'Владивосток (UTC+10)',
  'Asia/Magadan': 'Магадан (UTC+11)',
  'Asia/Kamchatka': 'Камчатка (UTC+12)',
};

export interface PrioritySetting {
  label: string;
  color: PriorityColor;
}

export interface SystemSettings {
  general: {
    companyName: string;
    /** Файл логотипа; отдаётся без авторизации по GET /public/logo. */
    logoFileId: string | null;
    timezone: SettingsTimezone;
  };
  tasks: {
    priorities: Record<TaskPriority, PrioritySetting>;
    /** Время срока по умолчанию, ЧЧ:ММ. */
    defaultDeadlineTime: string;
    /** Рабочие дни: 1 — понедельник … 7 — воскресенье. */
    workDays: number[];
  };
  payments: {
    currencies: Currency[];
    /** Ставки НДС в процентах. */
    vatRates: number[];
    /** Кому слать уведомления о новых заявках. */
    newRequestRecipients: {
      departmentHead: boolean;
      admins: boolean;
      userIds: string[];
    };
  };
  files: {
    maxSizeMb: number;
    /** Разрешённые расширения — подмножество ALLOWED_FILE_EXTENSIONS. */
    allowedExtensions: string[];
  };
  audit: {
    retentionDays: number;
  };
}
export type SettingsSection = keyof SystemSettings;
export const SETTINGS_SECTIONS = ['general', 'tasks', 'payments', 'files', 'audit'] as const;

export const DEFAULT_SETTINGS: SystemSettings = {
  general: { companyName: 'CRM', logoFileId: null, timezone: TIMEZONE },
  tasks: {
    priorities: {
      low: { label: TASK_PRIORITY_LABELS.low, color: 'gray' },
      normal: { label: TASK_PRIORITY_LABELS.normal, color: 'blue' },
      high: { label: TASK_PRIORITY_LABELS.high, color: 'orange' },
      critical: { label: TASK_PRIORITY_LABELS.critical, color: 'red' },
    },
    defaultDeadlineTime: '19:00',
    workDays: [1, 2, 3, 4, 5],
  },
  payments: {
    currencies: [...CURRENCIES],
    vatRates: [0, 10, 20],
    newRequestRecipients: { departmentHead: true, admins: true, userIds: [] },
  },
  files: { maxSizeMb: MAX_FILE_SIZE_MB, allowedExtensions: [...ALLOWED_FILE_EXTENSIONS] },
  audit: { retentionDays: 365 },
};

const prioritySettingSchema = z.object({
  label: z.string().trim().min(1, 'Укажите название').max(30, 'Не длиннее 30 символов'),
  color: z.enum(PRIORITY_COLORS),
});

const uniqueSorted = <T extends number | string>(values: T[]): T[] =>
  [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Схемы разделов. PATCH /settings/<раздел> принимает раздел целиком. */
export const settingsSchemas = {
  general: z.object({
    companyName: z.string().trim().min(1, 'Укажите название').max(60, 'Не длиннее 60 символов'),
    /** Уже загруженное изображение (POST /files) или null — убрать логотип. */
    logoFileId: idSchema.nullable(),
    timezone: z.enum(SETTINGS_TIMEZONES),
  }),
  tasks: z.object({
    priorities: z.object(
      Object.fromEntries(TASK_PRIORITIES.map((key) => [key, prioritySettingSchema])) as Record<
        TaskPriority,
        typeof prioritySettingSchema
      >,
    ),
    defaultDeadlineTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Формат ЧЧ:ММ'),
    workDays: z
      .array(z.number().int().min(1).max(7))
      .min(1, 'Выберите хотя бы один день')
      .transform(uniqueSorted),
  }),
  payments: z.object({
    currencies: z
      .array(z.enum(CURRENCIES))
      .min(1, 'Оставьте хотя бы одну валюту')
      .transform((values) => CURRENCIES.filter((item) => values.includes(item))),
    vatRates: z
      .array(
        z
          .number()
          .min(0)
          .max(100)
          .refine((value) => Number.isInteger(value * 10), 'Не больше одного знака после запятой'),
      )
      .min(1, 'Оставьте хотя бы одну ставку')
      .max(10)
      .transform(uniqueSorted),
    newRequestRecipients: z.object({
      departmentHead: z.boolean(),
      admins: z.boolean(),
      userIds: z.array(idSchema).max(50),
    }),
  }),
  files: z.object({
    maxSizeMb: z
      .number()
      .int('Целое число мегабайт')
      .min(1, 'Не меньше 1 МБ')
      .max(MAX_FILE_SIZE_MB, `Не больше ${MAX_FILE_SIZE_MB} МБ`),
    allowedExtensions: z
      .array(z.string().refine((value) => ALLOWED_FILE_EXTENSIONS.includes(value)))
      .min(1, 'Оставьте хотя бы один тип')
      // Порядок — как в справочнике типов.
      .transform((values) => ALLOWED_FILE_EXTENSIONS.filter((item) => values.includes(item))),
  }),
  audit: z.object({
    retentionDays: z.number().int().min(30, 'Не меньше 30 дней').max(3650, 'Не больше 3650 дней'),
  }),
} satisfies Record<SettingsSection, z.ZodTypeAny>;

/** GET /settings — то, что нужно интерфейсу любого пользователя. */
export interface ClientSettings {
  general: SystemSettings['general'];
  tasks: SystemSettings['tasks'];
  payments: Pick<SystemSettings['payments'], 'currencies' | 'vatRates'>;
  files: SystemSettings['files'];
}

/** GET /public/settings — без авторизации, для страницы входа. */
export interface PublicSettings {
  companyName: string;
  hasLogo: boolean;
  /** Меняется при замене логотипа — добавлять к адресу картинки (?v=), чтобы обойти кеш. */
  logoVersion: string | null;
}

/** GET /settings/storage */
export interface StorageUsageDto {
  filesCount: number;
  /** Суммарный размер загруженных файлов, байты. */
  usedBytes: number;
  /** Свободно на диске с файлами, байты; null — узнать не удалось. */
  freeBytes: number | null;
  totalBytes: number | null;
}

export interface SettingsChangedEvent {
  section: SettingsSection;
}
