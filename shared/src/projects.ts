import { z } from 'zod';
import { EVENT_COLORS, type EventColor } from './calendar';
import { MESSENGER_LIMITS, type ChatMemberRole } from './messenger';
import { idSchema, paginationSchema } from './schemas';
import type { FileDto, IsoDate, UserBrief } from './types';

// ───── Справочники ─────

export const PROJECT_STATUSES = ['active', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Активный',
  archived: 'В архиве',
};

/** Цвета проектов — та же палитра, что у событий календаря. */
export const PROJECT_COLORS = EVENT_COLORS;
export type ProjectColor = EventColor;

export const PROJECT_TABS = ['chat', 'tasks', 'meetings', 'files', 'members'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];
export const PROJECT_TAB_LABELS: Record<ProjectTab, string> = {
  chat: 'Чат',
  tasks: 'Задачи',
  meetings: 'Встречи',
  files: 'Файлы',
  members: 'Участники',
};

// ───── Схемы запросов ─────

const isoDateSchema = z.string().datetime({ offset: true, message: 'Некорректная дата' });

const name = z.string().trim().min(1, 'Укажите название').max(100, 'Не длиннее 100 символов');
const description = z.string().trim().max(1000, 'Не длиннее 1000 символов');

const checkDates = (
  value: { startDate?: string | null; endDate?: string | null },
  ctx: z.RefinementCtx,
) => {
  if (
    value.startDate &&
    value.endDate &&
    new Date(value.endDate).getTime() < new Date(value.startDate).getTime()
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'Окончание не может быть раньше начала',
    });
  }
};

export const createProjectSchema = z
  .object({
    name,
    description: description.default(''),
    color: z.enum(PROJECT_COLORS).default('blue'),
    counterpartyId: idSchema.nullable().default(null),
    startDate: isoDateSchema.nullable().default(null),
    endDate: isoDateSchema.nullable().default(null),
    /** Внутренние участники без создателя. */
    memberIds: z.array(idSchema).max(MESSENGER_LIMITS.membersPerRequest).default([]),
  })
  .superRefine(checkDates);
export type CreateProjectInput = z.input<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name,
    description,
    color: z.enum(PROJECT_COLORS),
    counterpartyId: idSchema.nullable(),
    startDate: isoDateSchema.nullable(),
    endDate: isoDateSchema.nullable(),
  })
  .partial()
  .superRefine(checkDates);
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const projectArchiveSchema = z.object({ archived: z.boolean() });

export const projectFilesQuerySchema = paginationSchema;

/** Период для вкладки «Встречи»: ISO-даты начала и конца. */
export const projectEventsQuerySchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
});

// ───── Ответы API ─────

/** Короткая карточка проекта — для списков выбора и подписи у задач и встреч. */
export interface ProjectBrief {
  id: string;
  name: string;
  color: ProjectColor;
  chatId: string;
  status: ProjectStatus;
}

export interface ProjectDetail extends ProjectBrief {
  description: string;
  counterparty: { id: string; name: string } | null;
  startDate: IsoDate | null;
  endDate: IsoDate | null;
  owner: UserBrief | null;
  createdAt: IsoDate;
  archivedAt: IsoDate | null;
  myRole: ChatMemberRole;
  membersCount: number;
  can: {
    /** Менять название, описание, сроки, контрагента (владелец и администраторы). */
    edit: boolean;
    /** Архивировать и возвращать из архива (владелец и администраторы). */
    archive: boolean;
    /** Ставить задачи и назначать встречи (все участники активного проекта). */
    createItems: boolean;
  };
}

/** Файл из задачи проекта — для вкладки «Файлы» (файлы чата отдаёт мессенджер). */
export interface ProjectTaskFileDto {
  file: FileDto;
  task: { id: string; title: string };
  uploadedBy: UserBrief | null;
}
