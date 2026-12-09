import { and, asc, eq, getTableColumns, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import {
  DEADLINE_BUCKETS,
  TASK_ROLE_FILTERS,
  deadlineBoundaries,
  type ChecklistItemDto,
  type DeadlineBoardCounts,
  type DeadlineBucket,
  type Paginated,
  type RecurringRuleDto,
  type TaskCounters,
  type TaskDetail,
  type TaskListItem,
  type TaskListQuery,
  type TaskRoleFilter,
} from '@crm/shared';
import { db } from '../../db';
import {
  departments,
  files,
  recurringRules,
  taskChecklistItems,
  taskMembers,
  tasks,
  users,
  type RecurringRuleRow,
  type TaskRow,
  type UserRow,
} from '../../db/schema';
import { likePattern, toFileDto, toUserBrief } from '../../lib/dto';
import { notFound } from '../../lib/errors';
import { projectIdsOf, projectRefs } from '../projects/access';
import { getTaskAccess, taskVisibilitySql, type TaskAccess } from './access';

const creator = alias(users, 'creator');

// ───── Условия отбора ─────

const notDeleted = () => isNull(tasks.deletedAt);

function roleCondition(user: UserRow, role: TaskRoleFilter): SQL | undefined {
  const member = (memberRole: string) => sql`EXISTS (
    SELECT 1 FROM task_members rm
    WHERE rm.task_id = ${tasks.id} AND rm.user_id = ${user.id} AND rm.role = ${memberRole}
  )`;
  switch (role) {
    case 'doing':
      return member('assignee');
    case 'assigned':
      return eq(tasks.creatorId, user.id);
    case 'observing':
      return member('observer');
    default:
      return undefined;
  }
}

function bucketCondition(bucket: DeadlineBucket, now: Date): SQL {
  const bounds = deadlineBoundaries(now);
  const ms = (date: Date) => date.getTime();
  const open = sql`${tasks.status} <> 'done'`;
  switch (bucket) {
    case 'done':
      return sql`${tasks.status} = 'done'`;
    case 'none':
      return sql`(${open} AND ${tasks.deadline} IS NULL)`;
    case 'overdue':
      return sql`(${open} AND ${tasks.deadline} < ${ms(bounds.now)})`;
    case 'today':
      return sql`(${open} AND ${tasks.deadline} >= ${ms(bounds.now)} AND ${tasks.deadline} < ${ms(bounds.todayEnd)})`;
    case 'week':
      return sql`(${open} AND ${tasks.deadline} >= ${ms(bounds.todayEnd)} AND ${tasks.deadline} < ${ms(bounds.weekEnd)})`;
    case 'next_week':
      return sql`(${open} AND ${tasks.deadline} >= ${ms(bounds.weekEnd)} AND ${tasks.deadline} < ${ms(bounds.nextWeekEnd)})`;
    case 'later':
      return sql`(${open} AND ${tasks.deadline} >= ${ms(bounds.nextWeekEnd)})`;
  }
}

/** Число непрочитанных пользователем комментариев задачи. */
const unreadSql = (userId: string) => sql<number>`(
  SELECT COUNT(*) FROM comments uc
  WHERE uc.entity_type = 'task' AND uc.entity_id = ${tasks.id}
    AND uc.deleted_at IS NULL AND uc.author_id <> ${userId}
    AND uc.created_at > COALESCE((
      SELECT ur.last_read_at FROM entity_reads ur
      WHERE ur.entity_type = 'task' AND ur.entity_id = ${tasks.id} AND ur.user_id = ${userId}
    ), 0)
)`;

interface FilterOptions {
  /** Какие группы фильтров не применять (для счётчиков). */
  skipRole?: boolean;
  skipStatus?: boolean;
  skipFlags?: boolean;
  now?: Date;
}

function buildConditions(user: UserRow, query: TaskListQuery, options: FilterOptions = {}): SQL[] {
  const now = options.now ?? new Date();
  const conditions: (SQL | undefined)[] = [notDeleted(), taskVisibilitySql(user)];

  if (!options.skipRole) conditions.push(roleCondition(user, query.role));

  if (!options.skipStatus) {
    if (query.bucket) conditions.push(bucketCondition(query.bucket, now));
    else if (query.status.length > 0) conditions.push(inArray(tasks.status, query.status));
    else if (query.statusGroup === 'active') conditions.push(sql`${tasks.status} <> 'done'`);
    else if (query.statusGroup === 'done') conditions.push(sql`${tasks.status} = 'done'`);
  }

  if (query.search) {
    conditions.push(sql`${tasks.searchText} LIKE ${likePattern(query.search)} ESCAPE '\\'`);
  }
  if (query.assigneeId) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM task_members am
      WHERE am.task_id = ${tasks.id} AND am.user_id = ${query.assigneeId} AND am.role = 'assignee'
    )`);
  }
  if (query.creatorId) conditions.push(eq(tasks.creatorId, query.creatorId));
  if (query.priority.length > 0) conditions.push(inArray(tasks.priority, query.priority));
  if (query.departmentId) conditions.push(eq(tasks.departmentId, query.departmentId));
  if (query.projectId) conditions.push(eq(tasks.projectId, query.projectId));
  if (query.deadlineFrom) {
    conditions.push(sql`${tasks.deadline} >= ${new Date(query.deadlineFrom).getTime()}`);
  }
  if (query.deadlineTo) {
    conditions.push(sql`${tasks.deadline} <= ${new Date(query.deadlineTo).getTime()}`);
  }
  if (query.createdFrom) {
    conditions.push(sql`${tasks.createdAt} >= ${new Date(query.createdFrom).getTime()}`);
  }
  if (query.createdTo) {
    conditions.push(sql`${tasks.createdAt} <= ${new Date(query.createdTo).getTime()}`);
  }
  if (query.completedFrom) {
    conditions.push(sql`${tasks.completedAt} >= ${new Date(query.completedFrom).getTime()}`);
  }
  if (query.completedTo) {
    conditions.push(sql`${tasks.completedAt} <= ${new Date(query.completedTo).getTime()}`);
  }
  if (query.hasSubtasks) {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM tasks st WHERE st.parent_id = ${tasks.id} AND st.deleted_at IS NULL
    )`);
  }

  if (!options.skipFlags) {
    if (query.overdue) {
      conditions.push(sql`(${tasks.status} <> 'done' AND ${tasks.deadline} < ${now.getTime()})`);
    }
    if (query.unread) conditions.push(sql`${unreadSql(user.id)} > 0`);
  }

  if (query.parentId === 'root') {
    // Верхний уровень: без родителя, либо родитель пользователю не виден —
    // иначе исполнитель одной лишь подзадачи не нашёл бы её в списке.
    const parentVisible = taskVisibilitySql(user, 'pt');
    conditions.push(sql`(${tasks.parentId} IS NULL OR NOT EXISTS (
      SELECT 1 FROM tasks pt
      WHERE pt.id = ${tasks.parentId} AND pt.deleted_at IS NULL
        ${parentVisible ? sql`AND ${parentVisible}` : sql``}
    ))`);
  } else if (query.parentId) {
    conditions.push(eq(tasks.parentId, query.parentId));
  }

  return conditions.filter((condition): condition is SQL => condition !== undefined);
}

// ───── Выборка ─────

const spentSql = (now: Date) => sql<number>`(
  SELECT COALESCE(SUM(CASE
    WHEN te."end" IS NULL THEN MAX(0, (${now.getTime()} - te."start") / 60000)
    ELSE te.minutes END), 0)
  FROM time_entries te WHERE te.task_id = ${tasks.id}
)`;

function selectTasks(user: UserRow, now: Date) {
  return db
    .select({
      task: getTableColumns(tasks),
      creator,
      subtasksCount: sql<number>`(
        SELECT COUNT(*) FROM tasks sc WHERE sc.parent_id = ${tasks.id} AND sc.deleted_at IS NULL
      )`,
      subtasksDone: sql<number>`(
        SELECT COUNT(*) FROM tasks sd
        WHERE sd.parent_id = ${tasks.id} AND sd.deleted_at IS NULL AND sd.status = 'done'
      )`,
      checklistTotal: sql<number>`(
        SELECT COUNT(*) FROM task_checklist_items ci WHERE ci.task_id = ${tasks.id}
      )`,
      checklistDone: sql<number>`(
        SELECT COUNT(*) FROM task_checklist_items cd WHERE cd.task_id = ${tasks.id} AND cd.done = 1
      )`,
      attachmentsCount: sql<number>`(
        SELECT COUNT(*) FROM files f
        WHERE f.owner_type = 'task' AND f.owner_id = ${tasks.id} AND f.kind = 'attachment'
      )`,
      commentsCount: sql<number>`(
        SELECT COUNT(*) FROM comments cc
        WHERE cc.entity_type = 'task' AND cc.entity_id = ${tasks.id} AND cc.deleted_at IS NULL
      )`,
      unreadComments: unreadSql(user.id),
      spentMinutes: spentSql(now),
      activeTimers: sql<string | null>`(
        SELECT GROUP_CONCAT(at.user_id) FROM time_entries at
        WHERE at.task_id = ${tasks.id} AND at."end" IS NULL
      )`,
    })
    .from(tasks)
    .innerJoin(creator, eq(tasks.creatorId, creator.id));
}

type SelectedTask = ReturnType<ReturnType<typeof selectTasks>['all']>[number];

function orderBy(query: TaskListQuery, now: Date): SQL[] {
  const direction = query.order === 'desc' ? sql`DESC` : sql`ASC`;
  const tieBreak = sql`${tasks.createdAt} DESC`;
  switch (query.sort) {
    case 'title':
      return [sql`${tasks.title} COLLATE NOCASE ${direction}`, tieBreak];
    case 'priority':
      return [
        sql`CASE ${tasks.priority} WHEN 'low' THEN 0 WHEN 'normal' THEN 1 WHEN 'high' THEN 2 ELSE 3 END ${direction}`,
        tieBreak,
      ];
    case 'status':
      return [
        sql`CASE ${tasks.status} WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'review' THEN 2 ELSE 3 END ${direction}`,
        tieBreak,
      ];
    case 'deadline':
      return [sql`${tasks.deadline} IS NULL`, sql`${tasks.deadline} ${direction}`, tieBreak];
    case 'creator':
      return [
        sql`${creator.lastName} ${direction}`,
        sql`${creator.firstName} ${direction}`,
        tieBreak,
      ];
    case 'createdAt':
      return [sql`${tasks.createdAt} ${direction}`];
    case 'spent':
      return [sql`${spentSql(now)} ${direction}`, tieBreak];
    default:
      // Завершённые — свежие сверху; остальные — по сроку, без срока в конце.
      if (query.bucket === 'done' || (!query.bucket && query.statusGroup === 'done')) {
        return [sql`${tasks.completedAt} DESC`, tieBreak];
      }
      return [sql`${tasks.deadline} IS NULL`, sql`${tasks.deadline} ASC`, tieBreak];
  }
}

/** Дополняет строки исполнителями и правами текущего пользователя. */
function hydrate(user: UserRow, rows: SelectedTask[]): (TaskListItem & { access: TaskAccess })[] {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.task.id);

  const members = db
    .select({ taskId: taskMembers.taskId, role: taskMembers.role, user: users })
    .from(taskMembers)
    .innerJoin(users, eq(taskMembers.userId, users.id))
    .where(inArray(taskMembers.taskId, ids))
    .orderBy(asc(users.lastName), asc(users.firstName))
    .all();

  const byTask = new Map<string, typeof members>();
  for (const member of members) {
    const list = byTask.get(member.taskId) ?? [];
    list.push(member);
    byTask.set(member.taskId, list);
  }

  const myProjects = projectIdsOf(user.id);
  const refs = projectRefs(rows.map((row) => row.task.projectId));

  return rows.map((row) => {
    const taskMembersList = byTask.get(row.task.id) ?? [];
    const assignees = taskMembersList.filter((member) => member.role === 'assignee');
    const access = getTaskAccess(
      user,
      row.task,
      {
        isCreator: row.task.creatorId === user.id,
        isAssignee: assignees.some((member) => member.user.id === user.id),
        isObserver: taskMembersList.some(
          (member) => member.role === 'observer' && member.user.id === user.id,
        ),
        isProjectMember: row.task.projectId !== null && myProjects.has(row.task.projectId),
      },
      assignees.map((member) => member.user.id),
    );
    const { canView: _canView, ...permissions } = access;

    return {
      id: row.task.id,
      title: row.task.title,
      priority: row.task.priority,
      status: row.task.status,
      startDate: row.task.startDate?.toISOString() ?? null,
      deadline: row.task.deadline?.toISOString() ?? null,
      createdAt: row.task.createdAt.toISOString(),
      updatedAt: row.task.updatedAt.toISOString(),
      completedAt: row.task.completedAt?.toISOString() ?? null,
      departmentId: row.task.departmentId,
      parentId: row.task.parentId,
      creator: toUserBrief(row.creator),
      assignees: assignees.map((member) => toUserBrief(member.user)),
      subtasksCount: row.subtasksCount,
      subtasksDone: row.subtasksDone,
      checklistTotal: row.checklistTotal,
      checklistDone: row.checklistDone,
      attachmentsCount: row.attachmentsCount,
      commentsCount: row.commentsCount,
      unreadComments: row.unreadComments,
      recurringRuleId: row.task.recurringRuleId,
      estimateMinutes: row.task.estimateMinutes,
      spentMinutes: Math.floor(row.spentMinutes),
      activeTimerUserIds: row.activeTimers ? row.activeTimers.split(',') : [],
      project: row.task.projectId ? (refs.get(row.task.projectId) ?? null) : null,
      permissions,
      access,
    };
  });
}

const stripAccess = ({ access: _access, ...item }: TaskListItem & { access: TaskAccess }) => item;

export function listTasks(user: UserRow, query: TaskListQuery): Paginated<TaskListItem> {
  const now = new Date();
  const where = and(...buildConditions(user, query, { now }));

  const total =
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(tasks)
      .where(where)
      .get()?.value ?? 0;

  // Сначала — только идентификаторы страницы: иначе SQLite считает подзапросы
  // со счётчиками для каждой строки выборки, а не для одной страницы.
  const pageIds = db
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(creator, eq(tasks.creatorId, creator.id))
    .where(where)
    .orderBy(...orderBy(query, now))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all()
    .map((row) => row.id);

  const found =
    pageIds.length > 0 ? selectTasks(user, now).where(inArray(tasks.id, pageIds)).all() : [];
  const byId = new Map(found.map((row) => [row.task.id, row]));
  const rows = pageIds.flatMap((id) => byId.get(id) ?? []);

  return {
    items: hydrate(user, rows).map(stripAccess),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export function getTaskCounters(user: UserRow, query: TaskListQuery): TaskCounters {
  const count = (conditions: SQL[]) =>
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(tasks)
      .where(and(...conditions))
      .get()?.value ?? 0;

  // Счётчики ролей: текущие фильтры, но роль перебирается.
  const base = buildConditions(user, { ...query, bucket: undefined }, { skipRole: true });
  const roles = Object.fromEntries(
    TASK_ROLE_FILTERS.map((role) => {
      const condition = roleCondition(user, role);
      return [role, count(condition ? [...base, condition] : base)];
    }),
  ) as Record<TaskRoleFilter, number>;

  // «Просрочены» и «Комментарии» не зависят от фильтра статуса и самих флажков.
  const scope = buildConditions(
    user,
    { ...query, bucket: undefined },
    { skipStatus: true, skipFlags: true },
  );
  const now = Date.now();
  const overdue = count([
    ...scope,
    sql`(${tasks.status} <> 'done' AND ${tasks.deadline} < ${now})`,
  ]);
  const unreadComments =
    db
      .select({ value: sql<number>`COALESCE(SUM(${unreadSql(user.id)}), 0)` })
      .from(tasks)
      .where(and(...scope))
      .get()?.value ?? 0;

  return { roles, overdue, unreadComments };
}

export function getBoardCounts(user: UserRow, query: TaskListQuery): DeadlineBoardCounts {
  const now = new Date();
  const base = buildConditions(user, { ...query, bucket: undefined }, { skipStatus: true, now });
  const counts = Object.fromEntries(
    DEADLINE_BUCKETS.map((bucket) => [bucket, 0]),
  ) as DeadlineBoardCounts;

  for (const bucket of DEADLINE_BUCKETS) {
    counts[bucket] =
      db
        .select({ value: sql<number>`COUNT(*)` })
        .from(tasks)
        .where(and(...base, bucketCondition(bucket, now)))
        .get()?.value ?? 0;
  }
  return counts;
}

// ───── Одна задача ─────

export interface LoadedTask {
  row: TaskRow;
  item: TaskListItem;
  access: TaskAccess;
}

/** Загружает задачу и права на неё. Невидимая задача неотличима от несуществующей. */
export function loadTask(user: UserRow, id: string): LoadedTask {
  const row = selectTasks(user, new Date())
    .where(and(eq(tasks.id, id), notDeleted()))
    .get();
  const [hydrated] = row ? hydrate(user, [row]) : [];
  if (!row || !hydrated || !hydrated.access.canView) throw notFound('Задача не найдена');
  return { row: row.task, item: stripAccess(hydrated), access: hydrated.access };
}

export function listChecklist(taskId: string): ChecklistItemDto[] {
  const doneBy = alias(users, 'done_by');
  return db
    .select({ item: taskChecklistItems, doneBy })
    .from(taskChecklistItems)
    .leftJoin(doneBy, eq(taskChecklistItems.doneById, doneBy.id))
    .where(eq(taskChecklistItems.taskId, taskId))
    .orderBy(asc(taskChecklistItems.position))
    .all()
    .map(({ item, doneBy: by }) => ({
      id: item.id,
      text: item.text,
      done: item.done,
      doneBy: by ? toUserBrief(by) : null,
      doneAt: item.doneAt?.toISOString() ?? null,
      order: item.position,
    }));
}

export function listAttachments(taskId: string) {
  return db
    .select()
    .from(files)
    .where(
      and(eq(files.ownerType, 'task'), eq(files.ownerId, taskId), eq(files.kind, 'attachment')),
    )
    .orderBy(asc(files.createdAt))
    .all()
    .map(toFileDto);
}

export function toRecurringRuleDto(rule: RecurringRuleRow, user: UserRow): RecurringRuleDto {
  return {
    id: rule.id,
    title: rule.template.title,
    frequency: rule.frequency,
    weekDays: rule.weekDays,
    monthDay: rule.monthDay === 0 ? 'last' : rule.monthDay,
    yearMonth: rule.yearMonth,
    yearDay: rule.yearDay,
    time: rule.time,
    deadlineOffsetDays: rule.deadlineOffsetDays,
    deadlineTime: rule.deadlineTime,
    endType: rule.endType,
    endDate: rule.endDate?.toISOString() ?? null,
    endCount: rule.endCount,
    createdCount: rule.createdCount,
    paused: rule.paused,
    nextRunAt: rule.nextRunAt?.toISOString() ?? null,
    canManage: user.role === 'admin' || rule.ownerId === user.id,
  };
}

export function getTaskDetail(user: UserRow, id: string): TaskDetail {
  const { row, item } = loadTask(user, id);

  const observers = db
    .select({ user: users })
    .from(taskMembers)
    .innerJoin(users, eq(taskMembers.userId, users.id))
    .where(and(eq(taskMembers.taskId, id), eq(taskMembers.role, 'observer')))
    .orderBy(asc(users.lastName), asc(users.firstName))
    .all()
    .map((member) => toUserBrief(member.user));

  const department = row.departmentId
    ? db.select().from(departments).where(eq(departments.id, row.departmentId)).get()
    : undefined;

  // Родитель показывается, только если он виден пользователю.
  let parent: TaskDetail['parent'] = null;
  if (row.parentId) {
    try {
      const loaded = loadTask(user, row.parentId);
      parent = { id: loaded.row.id, title: loaded.row.title };
    } catch {
      parent = null;
    }
  }

  const now = new Date();
  const subtaskRows = selectTasks(user, now)
    .where(and(eq(tasks.parentId, id), notDeleted(), taskVisibilitySql(user)))
    .orderBy(asc(tasks.createdAt))
    .limit(200)
    .all();

  const rule = row.recurringRuleId
    ? db
        .select()
        .from(recurringRules)
        .where(and(eq(recurringRules.id, row.recurringRuleId), isNull(recurringRules.deletedAt)))
        .get()
    : undefined;

  return {
    ...item,
    description: row.descriptionHtml
      ? { json: row.descriptionJson ?? null, html: row.descriptionHtml }
      : null,
    departmentName: department?.name ?? null,
    observers,
    checklist: listChecklist(id),
    attachments: listAttachments(id),
    parent,
    subtasks: hydrate(user, subtaskRows).map(stripAccess),
    recurringRule: rule ? toRecurringRuleDto(rule, user) : null,
  };
}

/** Все участники задачи: постановщик, исполнители, наблюдатели. */
export function getParticipantIds(taskId: string, creatorId: string) {
  const members = db.select().from(taskMembers).where(eq(taskMembers.taskId, taskId)).all();
  const assigneeIds = members.filter((m) => m.role === 'assignee').map((m) => m.userId);
  const observerIds = members.filter((m) => m.role === 'observer').map((m) => m.userId);
  return {
    assigneeIds,
    observerIds,
    all: [...new Set([creatorId, ...assigneeIds, ...observerIds])],
  };
}
