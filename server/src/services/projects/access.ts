import { and, eq, inArray } from 'drizzle-orm';
import type { TaskProjectRef } from '@crm/shared';
import { db } from '../../db';
import { chatMembers, projects, type ProjectRow, type UserRow } from '../../db/schema';
import { badRequest } from '../../lib/errors';

/**
 * Участие в проектах. Участник проекта — участник его чата: отдельного списка нет,
 * поэтому состав проекта и состав чата не могут разойтись.
 */

export function findProject(projectId: string): ProjectRow | undefined {
  return db.select().from(projects).where(eq(projects.id, projectId)).get();
}

export function findProjectByChat(chatId: string): ProjectRow | undefined {
  return db.select().from(projects).where(eq(projects.chatId, chatId)).get();
}

/** Проекты, в которых состоит пользователь. */
export function projectIdsOf(userId: string): Set<string> {
  const rows = db
    .select({ id: projects.id })
    .from(projects)
    .innerJoin(chatMembers, eq(chatMembers.chatId, projects.chatId))
    .where(eq(chatMembers.userId, userId))
    .all();
  return new Set(rows.map((row) => row.id));
}

export function isProjectMember(userId: string, projectId: string | null): boolean {
  if (!projectId) return false;
  const row = db
    .select({ id: projects.id })
    .from(projects)
    .innerJoin(chatMembers, eq(chatMembers.chatId, projects.chatId))
    .where(and(eq(projects.id, projectId), eq(chatMembers.userId, userId)))
    .get();
  return row !== undefined;
}

/** Идентификаторы участников проекта — для рассылки событий. */
export function projectMemberIds(projectId: string): string[] {
  return db
    .select({ userId: chatMembers.userId })
    .from(projects)
    .innerJoin(chatMembers, eq(chatMembers.chatId, projects.chatId))
    .where(eq(projects.id, projectId))
    .all()
    .map((row) => row.userId);
}

/**
 * Проект, в который пользователь добавляет задачу или встречу: он должен быть
 * участником, а проект — активным. field — имя поля формы для текста ошибки.
 */
export function requireProjectForItem(user: UserRow, projectId: string): ProjectRow {
  const project = findProject(projectId);
  if (!project || !isProjectMember(user.id, projectId)) {
    throw badRequest('Проект не найден', { projectId: 'Выберите проект из списка' });
  }
  if (project.status !== 'active') {
    throw badRequest('Проект в архиве', { projectId: 'Проект в архиве — изменения недоступны' });
  }
  return project;
}

/** Подписи проектов для задач и встреч. */
export function projectRefs(ids: readonly (string | null)[]): Map<string, TaskProjectRef> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  const result = new Map<string, TaskProjectRef>();
  if (unique.length === 0) return result;
  const rows = db.select().from(projects).where(inArray(projects.id, unique)).all();
  for (const row of rows) {
    result.set(row.id, { id: row.id, name: row.name, color: row.color, chatId: row.chatId });
  }
  return result;
}
