import { eq, inArray } from 'drizzle-orm';
import { SOCKET_EVENTS, fullName, type TaskChangedEvent } from '@crm/shared';
import { db } from '../../db';
import { tasks, users } from '../../db/schema';
import { departmentRoom, emitToRooms, roleRoom, userRoom } from '../../realtime/io';
import { notify } from '../notify';
import { projectMemberIds } from '../projects/access';

/**
 * Сообщает об изменении задачи всем, кто может её видеть: участникам,
 * отделу (менеджеры видят задачи отдела) и администраторам. В событии только id —
 * клиент перезапрашивает данные, и права проверяются сервером заново.
 */
export function broadcastTask(
  taskId: string,
  kind: TaskChangedEvent['kind'],
  userIds: string[],
  departmentId: string | null,
): void {
  // Задачу проекта видят все его участники.
  const projectId = db
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .get()?.projectId;
  const audience = projectId ? [...userIds, ...projectMemberIds(projectId)] : userIds;
  const rooms = [...new Set(audience)].map(userRoom);
  if (departmentId) rooms.push(departmentRoom(departmentId));
  rooms.push(roleRoom('admin'));
  const payload: TaskChangedEvent = { id: taskId, kind };
  emitToRooms(rooms, SOCKET_EVENTS.taskChanged, payload);
  // Просрочки и непрочитанные комментарии входят в счётчик сайдбара.
  emitToRooms(rooms, SOCKET_EVENTS.countersChanged, {});
}

export type TaskNotificationType =
  | 'task_assigned'
  | 'task_observer'
  | 'task_mention'
  | 'task_comment'
  | 'task_status'
  | 'task_review'
  | 'task_returned'
  | 'task_deadline_soon'
  | 'task_overdue';

export function notifyTask(input: {
  type: TaskNotificationType;
  task: { id: string; title: string };
  userIds: string[];
  title: string;
  body?: string;
  actorId: string | null;
  groupTitle?: (count: number) => string;
}): void {
  notify({
    userIds: input.userIds,
    type: input.type,
    title: input.title,
    body: input.body ?? input.task.title,
    link: `/tasks/${input.task.id}`,
    entityType: 'task',
    entityId: input.task.id,
    actorId: input.actorId,
    groupTitle: input.groupTitle,
  });
}

/** «Иванов Иван, Петрова Анна» — для журнала изменений. */
export function namesOf(ids: string[]): string {
  if (ids.length === 0) return '—';
  const rows = db.select().from(users).where(inArray(users.id, ids)).all();
  const byId = new Map(rows.map((row) => [row.id, fullName(row)]));
  return ids.map((id) => byId.get(id) ?? '—').join(', ');
}
