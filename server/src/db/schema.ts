import { randomUUID } from 'node:crypto';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import type {
  ClosingDocType,
  CounterpartyType,
  Currency,
  EventColor,
  EventReminder,
  EventResponse,
  NotificationPrefs,
  InviteStatus,
  PaymentStatus,
  RecurrenceEndType,
  RecurrenceFrequency,
  Role,
  TaskPriority,
  TaskStatus,
  TaskView,
  Theme,
  UserStatus,
  VatMode,
  VatRate,
  ChatMemberRole,
  ChatPolicy,
  ChatType,
  LinkPreview,
  MessageKind,
  ProjectStatus,
  VoiceMeta,
} from '@crm/shared';

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => randomUUID());

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

const createdAt = () =>
  timestamp('created_at')
    .notNull()
    .$defaultFn(() => new Date());

export const departments = sqliteTable(
  'departments',
  {
    id: id(),
    name: text('name').notNull(),
    /** Руководитель — пользователь с ролью manager. Целостность поддерживается в коде. */
    headId: text('head_id'),
    createdAt: createdAt(),
  },
  (table) => [uniqueIndex('departments_name_idx').on(table.name)],
);

export const users = sqliteTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    lastName: text('last_name').notNull().default(''),
    firstName: text('first_name').notNull().default(''),
    middleName: text('middle_name').notNull().default(''),
    phone: text('phone').notNull().default(''),
    avatarFileId: text('avatar_file_id'),
    role: text('role').$type<Role>().notNull(),
    departmentId: text('department_id').references(() => departments.id, { onDelete: 'set null' }),
    position: text('position').notNull().default(''),
    status: text('status').$type<UserStatus>().notNull().default('active'),
    theme: text('theme').$type<Theme>().notNull().default('system'),
    tasksView: text('tasks_view').$type<TaskView>().notNull().default('deadlines'),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** Настройки уведомлений; null — значения по умолчанию. */
    notificationPrefs: text('notification_prefs', { mode: 'json' }).$type<NotificationPrefs>(),
    /** ФИО + email в нижнем регистре: SQLite не умеет регистронезависимый поиск по кириллице. */
    searchText: text('search_text').notNull().default(''),
    createdAt: createdAt(),
    lastLoginAt: timestamp('last_login_at'),
    /** Когда пользователь последний раз был в сети (закрыл последнюю вкладку). */
    lastSeenAt: timestamp('last_seen_at'),
  },
  (table) => [
    uniqueIndex('users_email_idx').on(table.email),
    index('users_department_idx').on(table.departmentId),
    index('users_status_role_idx').on(table.status, table.role),
    index('users_name_idx').on(table.lastName, table.firstName),
  ],
);

export const invites = sqliteTable(
  'invites',
  {
    id: id(),
    tokenHash: text('token_hash').notNull(),
    role: text('role').$type<Role>().notNull(),
    departmentId: text('department_id').references(() => departments.id, { onDelete: 'set null' }),
    status: text('status').$type<InviteStatus>().notNull().default('active'),
    createdById: text('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    usedById: text('used_by_id').references(() => users.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at'),
  },
  (table) => [
    uniqueIndex('invites_token_idx').on(table.tokenHash),
    index('invites_status_idx').on(table.status, table.createdAt),
  ],
);

/** Сессия = один refresh-токен. Удаление строки мгновенно завершает сессию. */
export const sessions = sqliteTable(
  'sessions',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    /** Предыдущий токен действует короткое время после ротации — на случай гонки вкладок. */
    prevTokenHash: text('prev_token_hash'),
    rotatedAt: timestamp('rotated_at'),
    remember: integer('remember', { mode: 'boolean' }).notNull().default(false),
    expiresAt: timestamp('expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('sessions_token_idx').on(table.tokenHash),
    index('sessions_prev_token_idx').on(table.prevTokenHash),
    index('sessions_user_idx').on(table.userId),
    index('sessions_expires_idx').on(table.expiresAt),
  ],
);

export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: id(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    /** Человекочитаемое описание: «Заблокирован пользователь ivanov@…». */
    summary: text('summary').notNull().default(''),
    changes: text('changes', { mode: 'json' }).$type<AuditChanges>(),
    ip: text('ip'),
    /** Описание и изменения в нижнем регистре — для поиска по тексту. */
    searchText: text('search_text').notNull().default(''),
    createdAt: createdAt(),
  },
  (table) => [
    index('audit_created_idx').on(table.createdAt),
    index('audit_entity_idx').on(table.entityType, table.entityId, table.createdAt),
    index('audit_actor_idx').on(table.actorId, table.createdAt),
    index('audit_action_idx').on(table.action, table.createdAt),
  ],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    link: text('link'),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    actorId: text('actor_id'),
    /** Сколько одинаковых непрочитанных событий собрано в этой записи. */
    count: integer('count').notNull().default(1),
    readAt: timestamp('read_at'),
    createdAt: createdAt(),
  },
  (table) => [
    index('notifications_user_idx').on(table.userId, table.readAt, table.createdAt),
    index('notifications_entity_idx').on(table.userId, table.entityType, table.entityId),
  ],
);

/** Настройки системы: по строке на раздел. */
export const settings = sqliteTable('settings', {
  section: text('section').primaryKey(),
  value: text('value', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  updatedById: text('updated_by_id'),
});

export const files = sqliteTable(
  'files',
  {
    id: id(),
    originalName: text('original_name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    /** Путь относительно UPLOAD_DIR. */
    path: text('path').notNull(),
    uploadedById: text('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    /** К какому объекту прикреплён файл: по нему проверяются права на скачивание. */
    ownerType: text('owner_type'),
    ownerId: text('owner_id'),
    /** Роль файла у объекта: 'attachment' — вложение, 'inline' — картинка в тексте. */
    kind: text('kind').$type<'attachment' | 'inline'>(),
    createdAt: createdAt(),
  },
  (table) => [
    index('files_owner_idx').on(table.ownerType, table.ownerId),
    index('files_uploader_idx').on(table.uploadedById),
  ],
);

// ───── Задачи ─────

/** Шаблон, по которому создаются экземпляры регулярной задачи. */
export interface RecurringTemplate {
  title: string;
  description: { json: unknown; html: string } | null;
  creatorId: string;
  assigneeIds: string[];
  observerIds: string[];
  priority: TaskPriority;
  checklist: string[];
  estimateMinutes: number | null;
  parentId: string | null;
}

export const recurringRules = sqliteTable(
  'recurring_rules',
  {
    id: id(),
    /** Кто создал правило — он (и admin) может его менять. */
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    template: text('template', { mode: 'json' }).$type<RecurringTemplate>().notNull(),
    frequency: text('frequency').$type<RecurrenceFrequency>().notNull(),
    weekDays: text('week_days', { mode: 'json' }).$type<number[]>().notNull(),
    /** Число месяца; 0 — последний день. */
    monthDay: integer('month_day').notNull().default(1),
    yearMonth: integer('year_month').notNull().default(1),
    yearDay: integer('year_day').notNull().default(1),
    time: text('time').notNull(),
    deadlineOffsetDays: integer('deadline_offset_days'),
    deadlineTime: text('deadline_time').notNull().default('18:00'),
    endType: text('end_type').$type<RecurrenceEndType>().notNull().default('never'),
    endDate: timestamp('end_date'),
    endCount: integer('end_count'),
    createdCount: integer('created_count').notNull().default(0),
    /** Когда создавать следующий экземпляр; null — правило отработало. */
    nextRunAt: timestamp('next_run_at'),
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [index('recurring_next_idx').on(table.nextRunAt)],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: id(),
    title: text('title').notNull(),
    descriptionJson: text('description_json', { mode: 'json' }).$type<unknown>(),
    descriptionHtml: text('description_html').notNull().default(''),
    /** Название + текст описания в нижнем регистре — для поиска. */
    searchText: text('search_text').notNull().default(''),
    /** Постановщик. */
    creatorId: text('creator_id')
      .notNull()
      .references(() => users.id),
    startDate: timestamp('start_date'),
    deadline: timestamp('deadline'),
    priority: text('priority').$type<TaskPriority>().notNull().default('normal'),
    status: text('status').$type<TaskStatus>().notNull().default('new'),
    /** Отдел постановщика на момент постановки. */
    departmentId: text('department_id').references(() => departments.id, { onDelete: 'set null' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => tasks.id, {
      onDelete: 'set null',
    }),
    estimateMinutes: integer('estimate_minutes'),
    /** Проект, к которому относится задача: её видят все участники проекта. */
    projectId: text('project_id').references((): AnySQLiteColumn => projects.id, {
      onDelete: 'set null',
    }),
    recurringRuleId: text('recurring_rule_id').references(() => recurringRules.id, {
      onDelete: 'set null',
    }),
    /** Плановый момент создания экземпляра — защита от дублей при перезапуске. */
    occurrenceAt: timestamp('occurrence_at'),
    /** Отметки cron: уведомления «остался час» и «просрочена» уже отправлены. */
    deadlineSoonNotifiedAt: timestamp('deadline_soon_notified_at'),
    overdueNotifiedAt: timestamp('overdue_notified_at'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
    completedAt: timestamp('completed_at'),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('tasks_status_deadline_idx').on(table.deletedAt, table.status, table.deadline),
    index('tasks_creator_idx').on(table.creatorId, table.status, table.deadline),
    index('tasks_department_idx').on(table.departmentId, table.status, table.deadline),
    index('tasks_parent_idx').on(table.parentId),
    index('tasks_project_idx').on(table.projectId),
    index('tasks_deadline_idx').on(table.deadline),
    index('tasks_created_idx').on(table.createdAt),
    index('tasks_completed_idx').on(table.completedAt),
    uniqueIndex('tasks_occurrence_idx').on(table.recurringRuleId, table.occurrenceAt),
  ],
);

export type TaskMemberRole = 'assignee' | 'observer';

export const taskMembers = sqliteTable(
  'task_members',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<TaskMemberRole>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.userId, table.role] }),
    index('task_members_user_idx').on(table.userId, table.role, table.taskId),
  ],
);

export const taskChecklistItems = sqliteTable(
  'task_checklist_items',
  {
    id: id(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    doneById: text('done_by_id').references(() => users.id, { onDelete: 'set null' }),
    doneAt: timestamp('done_at'),
    position: integer('position').notNull().default(0),
  },
  (table) => [index('checklist_task_idx').on(table.taskId, table.position)],
);

export const timeEntries = sqliteTable(
  'time_entries',
  {
    id: id(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    start: timestamp('start').notNull(),
    /** null — таймер идёт. */
    end: timestamp('end'),
    minutes: integer('minutes').notNull().default(0),
    comment: text('comment').notNull().default(''),
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
  },
  (table) => [
    index('time_task_idx').on(table.taskId, table.start),
    index('time_user_idx').on(table.userId, table.end),
    index('time_user_start_idx').on(table.userId, table.start),
  ],
);

/** Комментарии к любым объектам (задачи, позже — заявки на оплату). */
export const comments = sqliteTable(
  'comments',
  {
    id: id(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    parentId: text('parent_id'),
    bodyJson: text('body_json', { mode: 'json' }).$type<unknown>(),
    bodyHtml: text('body_html').notNull().default(''),
    bodyText: text('body_text').notNull().default(''),
    createdAt: createdAt(),
    editedAt: timestamp('edited_at'),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('comments_entity_idx').on(table.entityType, table.entityId, table.createdAt),
    index('comments_author_idx').on(table.authorId, table.createdAt),
  ],
);

export const commentReactions = sqliteTable(
  'comment_reactions',
  {
    commentId: text('comment_id')
      .notNull()
      .references(() => comments.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    emoji: text('emoji').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.commentId, table.userId, table.emoji] })],
);

/** Когда пользователь последний раз читал обсуждение объекта. */
export const entityReads = sqliteTable(
  'entity_reads',
  {
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadAt: timestamp('last_read_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.entityType, table.entityId, table.userId] })],
);

export const taskPresets = sqliteTable(
  'task_presets',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    filters: text('filters', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('task_presets_user_idx').on(table.userId)],
);

// ───── Календарь ─────

export const events = sqliteTable(
  'events',
  {
    id: id(),
    title: text('title').notNull(),
    descriptionJson: text('description_json', { mode: 'json' }).$type<unknown>(),
    descriptionHtml: text('description_html').notNull().default(''),
    location: text('location').notNull().default(''),
    start: timestamp('start').notNull(),
    end: timestamp('end').notNull(),
    allDay: integer('all_day', { mode: 'boolean' }).notNull().default(false),
    organizerId: text('organizer_id')
      .notNull()
      .references(() => users.id),
    color: text('color').$type<EventColor>().notNull().default('blue'),
    /** Отдел, которому видно событие. */
    departmentId: text('department_id').references(() => departments.id, { onDelete: 'set null' }),
    /** Проект, к которому относится встреча: её видят все участники проекта. */
    projectId: text('project_id').references((): AnySQLiteColumn => projects.id, {
      onDelete: 'set null',
    }),
    /** За сколько минут до начала напоминать. */
    reminders: text('reminders', { mode: 'json' }).$type<EventReminder[]>().notNull(),
    /** Правило повтора; null — событие не регулярное. */
    frequency: text('frequency').$type<RecurrenceFrequency>(),
    weekDays: text('week_days', { mode: 'json' }).$type<number[]>().notNull(),
    endType: text('end_type').$type<RecurrenceEndType>().notNull().default('never'),
    endDate: timestamp('end_date'),
    endCount: integer('end_count'),
    /** Отменённые и заменённые вхождения серии: плановое начало, мс. */
    exDates: text('ex_dates', { mode: 'json' }).$type<number[]>().notNull(),
    /** Для изменённого вхождения («только это событие»): серия и плановое начало. */
    seriesId: text('series_id').references((): AnySQLiteColumn => events.id, {
      onDelete: 'cascade',
    }),
    originalStart: timestamp('original_start'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('events_range_idx').on(table.deletedAt, table.start, table.end),
    index('events_organizer_idx').on(table.organizerId),
    index('events_department_idx').on(table.departmentId),
    index('events_series_idx').on(table.seriesId),
    index('events_project_idx').on(table.projectId),
  ],
);

export const eventParticipants = sqliteTable(
  'event_participants',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    response: text('response').$type<EventResponse>().notNull().default('pending'),
    respondedAt: timestamp('responded_at'),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    index('event_participants_user_idx').on(table.userId, table.eventId),
  ],
);

/** Какие напоминания уже отправлены — защита от повторов. */
export const eventReminderLog = sqliteTable(
  'event_reminder_log',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    occurrenceAt: timestamp('occurrence_at').notNull(),
    minutes: integer('minutes').notNull(),
    sentAt: timestamp('sent_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.occurrenceAt, table.minutes] })],
);

export type EventRow = typeof events.$inferSelect;
export type EventParticipantRow = typeof eventParticipants.$inferSelect;
// ───── Контрагенты и заявки на оплату ─────

export const counterparties = sqliteTable(
  'counterparties',
  {
    id: id(),
    name: text('name').notNull(),
    /** Название и ИНН в нижнем регистре — для поиска. */
    searchText: text('search_text').notNull().default(''),
    type: text('type').$type<CounterpartyType>().notNull().default('legal'),
    /** null — ИНН не указан (уникальность проверяется только для указанных). */
    inn: text('inn'),
    kpp: text('kpp').notNull().default(''),
    ogrn: text('ogrn').notNull().default(''),
    address: text('address').notNull().default(''),
    contactPerson: text('contact_person').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    bik: text('bik').notNull().default(''),
    bankName: text('bank_name').notNull().default(''),
    account: text('account').notNull().default(''),
    corrAccount: text('corr_account').notNull().default(''),
    comment: text('comment').notNull().default(''),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    createdById: text('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [
    uniqueIndex('counterparties_inn_idx').on(table.inn),
    index('counterparties_name_idx').on(table.archived, table.name),
  ],
);

export const paymentRequests = sqliteTable(
  'payment_requests',
  {
    id: id(),
    /** Порядковый номер: из него строится «СЧ-000001». */
    seq: integer('seq').notNull(),
    createdById: text('created_by_id')
      .notNull()
      .references(() => users.id),
    counterpartyId: text('counterparty_id').references(() => counterparties.id),
    /** Контрагент свободным текстом, если не выбран из справочника. */
    counterpartyName: text('counterparty_name').notNull().default(''),
    /** Даты без времени: московская полночь. */
    desiredPaymentDate: timestamp('desired_payment_date'),
    payBefore: timestamp('pay_before'),
    /** Суммы в копейках. */
    amount: integer('amount').notNull(),
    currency: text('currency').$type<Currency>().notNull().default('RUB'),
    vatMode: text('vat_mode').$type<VatMode>().notNull().default('none'),
    vatRate: integer('vat_rate').$type<VatRate>().notNull().default(20),
    vatAmount: integer('vat_amount').notNull().default(0),
    total: integer('total').notNull(),
    comment: text('comment').notNull().default(''),
    /** Номер, контрагент и комментарий в нижнем регистре — для поиска. */
    searchText: text('search_text').notNull().default(''),
    status: text('status').$type<PaymentStatus>().notNull().default('approval'),
    /** «Кем передвинут» — обновляется только при смене статуса. */
    lastMovedById: text('last_moved_by_id').references(() => users.id, { onDelete: 'set null' }),
    lastMovedAt: timestamp('last_moved_at'),
    /** Отдел создателя на момент создания. */
    departmentId: text('department_id').references(() => departments.id, { onDelete: 'set null' }),
    /** Отметки cron: напоминания о дате «Оплатить» уже отправлены. */
    payBeforeSoonNotifiedAt: timestamp('pay_before_soon_notified_at'),
    payBeforeOverdueNotifiedAt: timestamp('pay_before_overdue_notified_at'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    uniqueIndex('payments_seq_idx').on(table.seq),
    index('payments_status_idx').on(table.deletedAt, table.status, table.createdAt),
    index('payments_creator_idx').on(table.createdById, table.status),
    index('payments_department_idx').on(table.departmentId, table.status),
    index('payments_counterparty_idx').on(table.counterpartyId),
    index('payments_pay_before_idx').on(table.payBefore),
    index('payments_created_idx').on(table.createdAt),
    index('payments_moved_idx').on(table.status, table.lastMovedAt),
  ],
);

/** Полная история перемещений заявки между статусами. */
export const paymentStatusHistory = sqliteTable(
  'payment_status_history',
  {
    id: id(),
    paymentId: text('payment_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    /** null — создание заявки. */
    from: text('from_status').$type<PaymentStatus>(),
    to: text('to_status').$type<PaymentStatus>().notNull(),
    byId: text('by_id').references(() => users.id, { onDelete: 'set null' }),
    at: timestamp('at').notNull(),
    comment: text('comment').notNull().default(''),
  },
  (table) => [index('payment_history_idx').on(table.paymentId, table.at)],
);

/** Файлы заявки: скан счёта и закрывающие документы. */
export const paymentFiles = sqliteTable(
  'payment_files',
  {
    paymentId: text('payment_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    fileId: text('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    role: text('role').$type<'invoice' | 'closing'>().notNull(),
    docType: text('doc_type').$type<ClosingDocType>(),
    addedById: text('added_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.paymentId, table.fileId] }),
    index('payment_files_file_idx').on(table.fileId),
  ],
);

/** Упомянутые в обсуждении: получают доступ к заявке. */
export const paymentWatchers = sqliteTable(
  'payment_watchers',
  {
    paymentId: text('payment_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.paymentId, table.userId] }),
    index('payment_watchers_user_idx').on(table.userId),
  ],
);

export type CounterpartyRow = typeof counterparties.$inferSelect;
export type PaymentRow = typeof paymentRequests.$inferSelect;
export type PaymentFileRow = typeof paymentFiles.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type ChecklistItemRow = typeof taskChecklistItems.$inferSelect;
export type TimeEntryRow = typeof timeEntries.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type RecurringRuleRow = typeof recurringRules.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type DepartmentRow = typeof departments.$inferSelect;
export type InviteRow = typeof invites.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type FileRow = typeof files.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;

// ───── Мессенджер ─────

export const chats = sqliteTable(
  'chats',
  {
    id: id(),
    type: text('type').$type<ChatType>().notNull(),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    avatarFileId: text('avatar_file_id'),
    createdById: text('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    /** Личный чат: «idA:idB» (id отсортированы) — один чат на пару. */
    directKey: text('direct_key'),
    whoCanPost: text('who_can_post').$type<ChatPolicy>().notNull().default('all'),
    whoCanInvite: text('who_can_invite').$type<ChatPolicy>().notNull().default('all'),
    isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(false),
    /** Связанный объект (задача, проект) — этап 9. */
    linkedType: text('linked_type'),
    linkedId: text('linked_id'),
    /** Последнее сообщение основной ленты — для списка чатов. */
    lastMessageId: text('last_message_id'),
    lastMessageAt: timestamp('last_message_at'),
    /** Название в нижнем регистре — для поиска. */
    searchText: text('search_text').notNull().default(''),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('chats_direct_idx').on(table.directKey),
    index('chats_type_public_idx').on(table.type, table.isPublic),
    index('chats_linked_idx').on(table.linkedType, table.linkedId),
  ],
);

export const chatMembers = sqliteTable(
  'chat_members',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<ChatMemberRole>().notNull().default('member'),
    joinedAt: timestamp('joined_at')
      .notNull()
      .$defaultFn(() => new Date()),
    /** До какого сообщения (messages.seq) участник дочитал. */
    lastReadSeq: integer('last_read_seq').notNull().default(0),
    lastReadAt: timestamp('last_read_at'),
    mutedUntil: timestamp('muted_until'),
    pinnedAt: timestamp('pinned_at'),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    markedUnread: integer('marked_unread', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.chatId, table.userId] }),
    index('chat_members_user_idx').on(table.userId),
  ],
);

export const messages = sqliteTable(
  'messages',
  {
    /** Сквозной возрастающий номер: порядок в ленте, курсор подгрузки, отметка прочтения. */
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id')
      .notNull()
      .$defaultFn(() => randomUUID()),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    /** Идентификатор от клиента: повторная отправка возвращает то же сообщение. */
    clientId: text('client_id'),
    kind: text('kind').$type<MessageKind>().notNull().default('text'),
    contentJson: text('content_json', { mode: 'json' }).$type<unknown>(),
    contentHtml: text('content_html').notNull().default(''),
    text: text('text').notNull().default(''),
    replyToId: text('reply_to_id'),
    /** Ответ в обсуждении: такие сообщения не попадают в основную ленту. */
    threadRootId: text('thread_root_id'),
    threadCount: integer('thread_count').notNull().default(0),
    threadLastAt: timestamp('thread_last_at'),
    forwardedChatTitle: text('forwarded_chat_title'),
    forwardedAuthorName: text('forwarded_author_name'),
    mentionAll: integer('mention_all', { mode: 'boolean' }).notNull().default(false),
    linkPreview: text('link_preview', { mode: 'json' }).$type<LinkPreview>(),
    /** Данные карточки (задача, встреча) — этап 9. */
    payload: text('payload', { mode: 'json' }).$type<unknown>(),
    /** Есть ли в тексте ссылки — для вкладки «Ссылки». */
    hasLinks: integer('has_links', { mode: 'boolean' }).notNull().default(false),
    pinnedAt: timestamp('pinned_at'),
    pinnedById: text('pinned_by_id'),
    views: integer('views').notNull().default(0),
    editedAt: timestamp('edited_at'),
    deletedAt: timestamp('deleted_at'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('messages_id_idx').on(table.id),
    index('messages_chat_idx').on(table.chatId, table.threadRootId, table.seq),
    uniqueIndex('messages_client_idx').on(table.chatId, table.authorId, table.clientId),
    index('messages_thread_idx').on(table.threadRootId, table.seq),
    index('messages_pinned_idx').on(table.chatId, table.pinnedAt),
  ],
);

export const messageFiles = sqliteTable(
  'message_files',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    fileId: text('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    /** media — изображение, voice — голосовое, file — остальное. */
    kind: text('kind').$type<'media' | 'voice' | 'file'>().notNull().default('file'),
    width: integer('width'),
    height: integer('height'),
    voice: text('voice', { mode: 'json' }).$type<VoiceMeta>(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.fileId] }),
    index('message_files_file_idx').on(table.fileId),
    index('message_files_chat_idx').on(table.chatId, table.kind),
  ],
);

export const messageReactions = sqliteTable(
  'message_reactions',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    emoji: text('emoji').notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.userId, table.emoji] })],
);

/** Кого упомянули в сообщении: значок «@» в списке чатов и переход к упоминанию. */
export const messageMentions = sqliteTable(
  'message_mentions',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.userId] }),
    index('message_mentions_user_idx').on(table.userId, table.chatId, table.seq),
  ],
);

/** Отметки пользователя на сообщении: просмотр поста канала, прослушивание голосового. */
export const messageMarks = sqliteTable(
  'message_marks',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'view' | 'listen'>().notNull(),
    createdAt: createdAt(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.userId, table.kind] })],
);

/** Личные папки чатов. */
export const chatFolders = sqliteTable(
  'chat_folders',
  {
    id: id(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    emoji: text('emoji').notNull().default('📁'),
    position: integer('position').notNull().default(0),
    createdAt: createdAt(),
  },
  (table) => [index('chat_folders_owner_idx').on(table.ownerId, table.position)],
);

export const chatFolderItems = sqliteTable(
  'chat_folder_items',
  {
    folderId: text('folder_id')
      .notNull()
      .references(() => chatFolders.id, { onDelete: 'cascade' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.folderId, table.chatId] }),
    index('chat_folder_items_chat_idx').on(table.chatId),
  ],
);

/** Черновики: синхронизируются между устройствами. */
export const chatDrafts = sqliteTable(
  'chat_drafts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    contentJson: text('content_json', { mode: 'json' }).$type<unknown>(),
    contentHtml: text('content_html').notNull().default(''),
    text: text('text').notNull().default(''),
    updatedAt: timestamp('updated_at')
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => [primaryKey({ columns: [table.userId, table.chatId] })],
);

/** Кеш карточек ссылок (Open Graph). data = null — у страницы нет данных для карточки. */
export const linkPreviews = sqliteTable('link_previews', {
  url: text('url').primaryKey(),
  data: text('data', { mode: 'json' }).$type<LinkPreview | null>(),
  fetchedAt: timestamp('fetched_at')
    .notNull()
    .$defaultFn(() => new Date()),
});

// ───── Проекты ─────

/** Проект — рабочее пространство: чат типа project, задачи, встречи и файлы. */
export const projects = sqliteTable(
  'projects',
  {
    id: id(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    color: text('color').$type<EventColor>().notNull().default('blue'),
    counterpartyId: text('counterparty_id').references(() => counterparties.id, {
      onDelete: 'set null',
    }),
    startDate: timestamp('start_date'),
    endDate: timestamp('end_date'),
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id, { onDelete: 'cascade' }),
    status: text('status').$type<ProjectStatus>().notNull().default('active'),
    createdAt: createdAt(),
    archivedAt: timestamp('archived_at'),
  },
  (table) => [
    uniqueIndex('projects_chat_idx').on(table.chatId),
    index('projects_status_idx').on(table.status),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
export type ChatRow = typeof chats.$inferSelect;
export type ChatMemberRow = typeof chatMembers.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type MessageFileRow = typeof messageFiles.$inferSelect;
export type ChatFolderRow = typeof chatFolders.$inferSelect;
