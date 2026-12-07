import { sql, type SQL } from 'drizzle-orm';
import { getTaskTransitions, type TaskPermissions, type TaskStatus } from '@crm/shared';
import type { UserRow } from '../../db/schema';

export interface TaskMembership {
  isCreator: boolean;
  isAssignee: boolean;
  isObserver: boolean;
}

export interface TaskAccess extends TaskPermissions {
  canView: boolean;
}

interface TaskAccessSubject {
  status: TaskStatus;
  creatorId: string;
  departmentId: string | null;
}

/**
 * Права пользователя на задачу. Единственное место, где они вычисляются:
 * им пользуются и списки (поле permissions), и каждая мутация.
 */
export function getTaskAccess(
  user: UserRow,
  task: TaskAccessSubject,
  membership: TaskMembership,
  assigneeIds: string[],
): TaskAccess {
  const isAdmin = user.role === 'admin';
  const isParticipant = membership.isCreator || membership.isAssignee || membership.isObserver;
  const sameDepartment =
    user.role === 'manager' &&
    task.departmentId !== null &&
    task.departmentId === user.departmentId;

  // Менеджер редактирует как постановщик только задачи, где он участник.
  const isManagerOfTask = membership.isCreator || (user.role === 'manager' && isParticipant);
  const canView = isAdmin || isParticipant || sameDepartment;
  const canEdit = isAdmin || isManagerOfTask;

  return {
    canView,
    canEdit,
    canDelete: canEdit,
    canWork: canEdit || membership.isAssignee,
    canComment: canView,
    transitions: canView
      ? getTaskTransitions(task.status, {
          role: user.role,
          isManagerOfTask,
          isAssignee: membership.isAssignee,
          creatorIsSoleAssignee: assigneeIds.length === 1 && assigneeIds[0] === task.creatorId,
        })
      : [],
  };
}

/**
 * SQL-условие видимости задач для пользователя: сотрудник — где он участник;
 * менеджер — плюс задачи своего отдела; admin — все (undefined).
 * alias — имя таблицы задач в запросе ('tasks' или псевдоним подзапроса).
 */
export function taskVisibilitySql(user: UserRow, alias = 'tasks'): SQL | undefined {
  if (user.role === 'admin') return undefined;
  const t = sql.raw(`"${alias}"`);
  const participant = sql`(${t}.creator_id = ${user.id} OR EXISTS (
    SELECT 1 FROM task_members vm WHERE vm.task_id = ${t}.id AND vm.user_id = ${user.id}
  ))`;
  if (user.role === 'manager' && user.departmentId) {
    return sql`(${participant} OR ${t}.department_id = ${user.departmentId})`;
  }
  return participant;
}
