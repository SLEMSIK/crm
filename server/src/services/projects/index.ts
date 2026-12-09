import type { Request } from 'express';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  fullName,
  type Paginated,
  type ProjectBrief,
  type ProjectDetail,
  type ProjectTaskFileDto,
  type UpdateProjectInput,
  type createProjectSchema,
} from '@crm/shared';
import { db } from '../../db';
import {
  chatMembers,
  chats,
  counterparties,
  files,
  projects,
  tasks,
  users,
  type ProjectRow,
  type UserRow,
} from '../../db/schema';
import { toFileDto, toUserBrief } from '../../lib/dto';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { audit } from '../audit';
import { findMember, isChatAdmin } from '../messenger/access';
import { createChat, notifyChat, updateChat } from '../messenger/chats';
import { postSystemMessage } from '../messenger/messages';
import { taskVisibilitySql } from '../tasks/access';
import { findProject } from './access';

type CreateData = z.output<typeof createProjectSchema>;

const shortName = (user: UserRow) => `${user.lastName} ${user.firstName.charAt(0)}.`;

function assertCounterparty(id: string | null): void {
  if (!id) return;
  const row = db
    .select({ id: counterparties.id })
    .from(counterparties)
    .where(eq(counterparties.id, id))
    .get();
  if (!row) throw badRequest('Контрагент не найден', { counterpartyId: 'Выберите из справочника' });
}

const toBrief = (row: ProjectRow): ProjectBrief => ({
  id: row.id,
  name: row.name,
  color: row.color,
  chatId: row.chatId,
  status: row.status,
});

/** Проект и членство пользователя: не участнику проект не виден вовсе. */
function loadProject(user: UserRow, projectId: string) {
  const project = findProject(projectId);
  const member = project ? findMember(project.chatId, user.id) : undefined;
  if (!project || !member) throw notFound('Проект не найден');
  return { project, member };
}

function toDetail(user: UserRow, projectId: string): ProjectDetail {
  const { project, member } = loadProject(user, projectId);
  const counterparty = project.counterpartyId
    ? db
        .select({ id: counterparties.id, name: counterparties.name })
        .from(counterparties)
        .where(eq(counterparties.id, project.counterpartyId))
        .get()
    : undefined;
  const owner = project.ownerId
    ? db.select().from(users).where(eq(users.id, project.ownerId)).get()
    : undefined;
  const membersCount =
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, project.chatId))
      .get()?.value ?? 0;
  const admin = isChatAdmin(member.role);
  const active = project.status === 'active';
  return {
    ...toBrief(project),
    description: project.description,
    counterparty: counterparty ?? null,
    startDate: project.startDate?.toISOString() ?? null,
    endDate: project.endDate?.toISOString() ?? null,
    owner: owner ? toUserBrief(owner) : null,
    createdAt: project.createdAt.toISOString(),
    archivedAt: project.archivedAt?.toISOString() ?? null,
    myRole: member.role,
    membersCount,
    can: { edit: admin && active, archive: admin, createItems: active },
  };
}

/** Проекты пользователя: сначала активные, по названию. */
export function listProjects(user: UserRow): ProjectBrief[] {
  return db
    .select({ project: projects })
    .from(projects)
    .innerJoin(chatMembers, eq(chatMembers.chatId, projects.chatId))
    .where(eq(chatMembers.userId, user.id))
    .orderBy(asc(projects.status), sql`${projects.name} COLLATE NOCASE`)
    .all()
    .map((row) => toBrief(row.project));
}

export function getProject(user: UserRow, projectId: string): ProjectDetail {
  return toDetail(user, projectId);
}

/** Проект по его чату — так его открывает мессенджер. */
export function getProjectByChat(user: UserRow, chatId: string): ProjectDetail {
  const project = db.select().from(projects).where(eq(projects.chatId, chatId)).get();
  if (!project) throw notFound('Проект не найден');
  return toDetail(user, project.id);
}

export function createProject(user: UserRow, input: CreateData, req?: Request): ProjectDetail {
  assertCounterparty(input.counterpartyId);
  const chat = createChat(
    user,
    {
      type: 'project',
      title: input.name,
      description: input.description,
      avatarFileId: null,
      memberIds: input.memberIds,
      whoCanInvite: 'all',
      isPublic: false,
    },
    req,
  );
  const project = db.transaction((tx) => {
    const row = tx
      .insert(projects)
      .values({
        name: input.name,
        description: input.description,
        color: input.color,
        counterpartyId: input.counterpartyId,
        startDate: input.startDate ? new Date(input.startDate) : null,
        endDate: input.endDate ? new Date(input.endDate) : null,
        ownerId: user.id,
        chatId: chat.id,
      })
      .returning()
      .get();
    tx.update(chats)
      .set({ linkedType: 'project', linkedId: row.id })
      .where(eq(chats.id, chat.id))
      .run();
    return row;
  });
  notifyChat(chat.id, 'updated');
  audit({
    req,
    action: 'create',
    entityType: 'project',
    entityId: project.id,
    summary: `Создан проект «${project.name}», участников: ${chat.membersCount}`,
  });
  return toDetail(user, project.id);
}

export function updateProject(
  user: UserRow,
  projectId: string,
  input: UpdateProjectInput,
  req?: Request,
): ProjectDetail {
  const { project, member } = loadProject(user, projectId);
  if (!isChatAdmin(member.role)) {
    throw forbidden('Изменять проект может владелец или администратор проекта');
  }
  if (project.status !== 'active') throw badRequest('Проект в архиве — изменения недоступны');

  const startDate =
    input.startDate === undefined
      ? project.startDate
      : input.startDate
        ? new Date(input.startDate)
        : null;
  const endDate =
    input.endDate === undefined ? project.endDate : input.endDate ? new Date(input.endDate) : null;
  if (startDate && endDate && endDate.getTime() < startDate.getTime()) {
    throw badRequest('Некорректные сроки', {
      endDate: 'Окончание не может быть раньше начала',
    });
  }
  if (input.counterpartyId !== undefined) assertCounterparty(input.counterpartyId);

  // Название и описание меняются через чат: он пишет системное сообщение и рассылает событие.
  if (input.name !== undefined || input.description !== undefined) {
    updateChat(user, project.chatId, { title: input.name, description: input.description }, req);
  }

  const patch: Partial<ProjectRow> = {};
  if (input.color !== undefined && input.color !== project.color) patch.color = input.color;
  if (input.counterpartyId !== undefined && input.counterpartyId !== project.counterpartyId) {
    patch.counterpartyId = input.counterpartyId;
  }
  if ((startDate?.getTime() ?? null) !== (project.startDate?.getTime() ?? null)) {
    patch.startDate = startDate;
  }
  if ((endDate?.getTime() ?? null) !== (project.endDate?.getTime() ?? null)) {
    patch.endDate = endDate;
  }
  if (Object.keys(patch).length > 0) {
    db.update(projects).set(patch).where(eq(projects.id, project.id)).run();
    notifyChat(project.chatId, 'updated');
    audit({
      req,
      action: 'update',
      entityType: 'project',
      entityId: project.id,
      summary: `Изменён проект «${input.name ?? project.name}»`,
    });
  }
  return toDetail(user, projectId);
}

/** Архив: чат проекта становится только для чтения, задачи и встречи не добавляются. */
export function setProjectArchived(
  user: UserRow,
  projectId: string,
  archived: boolean,
  req?: Request,
): ProjectDetail {
  const { project, member } = loadProject(user, projectId);
  if (!isChatAdmin(member.role)) {
    throw forbidden('Архивировать проект может владелец или администратор проекта');
  }
  const status = archived ? 'archived' : 'active';
  if (project.status !== status) {
    db.update(projects)
      .set({ status, archivedAt: archived ? new Date() : null })
      .where(eq(projects.id, project.id))
      .run();
    const chat = db.select().from(chats).where(eq(chats.id, project.chatId)).get();
    if (chat) {
      postSystemMessage(
        chat,
        `${shortName(user)} ${archived ? 'отправил(а) проект в архив' : 'вернул(а) проект из архива'}`,
        user.id,
      );
    }
    notifyChat(project.chatId, 'updated');
    audit({
      req,
      action: 'update',
      entityType: 'project',
      entityId: project.id,
      summary: `${fullName(user)} ${archived ? 'отправил(а) в архив' : 'вернул(а) из архива'} проект «${project.name}»`,
    });
  }
  return toDetail(user, projectId);
}

/** Файлы, приложенные к задачам проекта, — свежие сверху. */
export function listProjectTaskFiles(
  user: UserRow,
  projectId: string,
  query: { page: number; limit: number },
): Paginated<ProjectTaskFileDto> {
  loadProject(user, projectId);
  const where = and(
    eq(files.ownerType, 'task'),
    eq(files.kind, 'attachment'),
    eq(tasks.projectId, projectId),
    isNull(tasks.deletedAt),
    taskVisibilitySql(user),
  );
  const total =
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(files)
      .innerJoin(tasks, eq(tasks.id, files.ownerId))
      .where(where)
      .get()?.value ?? 0;
  const rows = db
    .select({ file: files, taskId: tasks.id, taskTitle: tasks.title })
    .from(files)
    .innerJoin(tasks, eq(tasks.id, files.ownerId))
    .where(where)
    .orderBy(desc(files.createdAt))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();
  const uploaderIds = [...new Set(rows.flatMap((row) => row.file.uploadedById ?? []))];
  const uploaders = new Map(
    uploaderIds.length > 0
      ? db
          .select()
          .from(users)
          .where(inArray(users.id, uploaderIds))
          .all()
          .map((row) => [row.id, toUserBrief(row)])
      : [],
  );
  return {
    items: rows.map((row) => ({
      file: toFileDto(row.file),
      task: { id: row.taskId, title: row.taskTitle },
      uploadedBy: row.file.uploadedById ? (uploaders.get(row.file.uploadedById) ?? null) : null,
    })),
    total,
    page: query.page,
    limit: query.limit,
  };
}
