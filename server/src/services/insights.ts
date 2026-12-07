import ExcelJS from 'exceljs';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  ANALYTICS_MAX_RANGE_DAYS,
  ANALYTICS_PERIOD_DAYS,
  ANALYTICS_PERIOD_LABELS,
  CURRENCIES,
  DAY_MS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_LABELS,
  TASK_PRIORITIES,
  addDays,
  formatPaymentNumber,
  fromMinor,
  fullName,
  moscowDate,
  moscowParts,
  startOfMoscowDay,
  startOfMoscowWeek,
  type AnalyticsQuery,
  type AnalyticsReport,
  type Currency,
  type CurrencyTotals,
  type DashboardDto,
  type DashboardList,
  type DashboardPayment,
  type DashboardTask,
  type PaymentStatus,
  type TaskPriority,
  type TaskStatus,
  type UserBrief,
} from '@crm/shared';
import { db } from '../db';
import {
  counterparties,
  departments,
  notifications,
  paymentRequests,
  taskMembers,
  tasks,
  users,
  type TaskRow,
  type UserRow,
} from '../db/schema';
import { toUserBrief } from '../lib/dto';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { listEvents } from './calendar/read';
import { toNotificationDto } from './notify';
import { getSettings } from './settings';
import { getTaskAccess } from './tasks/access';

const LIST_LIMIT = 10;
const TOP_USERS = 15;

function briefs(ids: string[]): Map<string, UserBrief> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  return new Map(
    db
      .select()
      .from(users)
      .where(inArray(users.id, unique))
      .all()
      .map((row) => [row.id, toUserBrief(row)]),
  );
}

const count = (query: SQL): number => db.get<{ value: number }>(query)?.value ?? 0;

// ───── Дашборд ─────

/** Какие статусы выставить подряд, чтобы завершить задачу галочкой. */
function completeSteps(
  user: UserRow,
  task: TaskRow,
  membership: { isCreator: boolean; isAssignee: boolean; isObserver: boolean },
  assigneeIds: string[],
): TaskStatus[] {
  const from = (status: TaskStatus): TaskStatus[] => {
    const { transitions } = getTaskAccess(user, { ...task, status }, membership, assigneeIds);
    const direct = transitions.find(
      (item) => item.action === 'complete' || item.action === 'accept',
    );
    if (direct) return [direct.to];
    if (user.role === 'admin' && transitions.some((item) => item.to === 'done')) return ['done'];
    if (status === 'new' && transitions.some((item) => item.action === 'start')) {
      const rest = from('in_progress');
      return rest.length > 0 ? ['in_progress', ...rest] : [];
    }
    return [];
  };
  return task.status === 'done' ? [] : from(task.status);
}

function taskList(user: UserRow, where: SQL): DashboardList<DashboardTask> {
  const condition = sql`t.deleted_at IS NULL AND ${where}`;
  const total = count(sql`SELECT COUNT(*) AS value FROM tasks t WHERE ${condition}`);
  const ids = db
    .all<{ id: string }>(
      sql`SELECT t.id FROM tasks t WHERE ${condition}
          ORDER BY t.deadline IS NULL, t.deadline ASC, t.created_at DESC LIMIT ${LIST_LIMIT}`,
    )
    .map((row) => row.id);
  if (ids.length === 0) return { total, items: [] };

  const rows = db.select().from(tasks).where(inArray(tasks.id, ids)).all();
  const members = db.select().from(taskMembers).where(inArray(taskMembers.taskId, ids)).all();
  const creators = briefs(rows.map((row) => row.creatorId));
  const byId = new Map(rows.map((row) => [row.id, row]));

  const items: DashboardTask[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    const creator = row ? creators.get(row.creatorId) : undefined;
    if (!row || !creator) continue;
    const own = members.filter((member) => member.taskId === id);
    const assigneeIds = own.filter((m) => m.role === 'assignee').map((m) => m.userId);
    items.push({
      id: row.id,
      title: row.title,
      deadline: row.deadline?.toISOString() ?? null,
      priority: row.priority,
      status: row.status,
      creator,
      completeSteps: completeSteps(
        user,
        row,
        {
          isCreator: row.creatorId === user.id,
          isAssignee: assigneeIds.includes(user.id),
          isObserver: own.some((m) => m.role === 'observer' && m.userId === user.id),
        },
        assigneeIds,
      ),
    });
  }
  return { total, items };
}

function paymentList(user: UserRow): DashboardList<DashboardPayment> {
  const mine = and(
    eq(paymentRequests.createdById, user.id),
    inArray(paymentRequests.status, ['approval', 'payment']),
  );
  const waiting =
    user.role === 'admin'
      ? inArray(paymentRequests.status, ['approval', 'payment'])
      : user.role === 'manager' && user.departmentId
        ? and(
            eq(paymentRequests.status, 'approval'),
            eq(paymentRequests.departmentId, user.departmentId),
          )
        : mine;
  const where = and(sql`${paymentRequests.deletedAt} IS NULL`, waiting);

  const total =
    db
      .select({ value: sql<number>`COUNT(*)` })
      .from(paymentRequests)
      .where(where)
      .get()?.value ?? 0;
  const rows = db
    .select({ payment: paymentRequests, counterparty: counterparties.name })
    .from(paymentRequests)
    .leftJoin(counterparties, eq(paymentRequests.counterpartyId, counterparties.id))
    .where(where)
    .orderBy(
      sql`${paymentRequests.payBefore} IS NULL`,
      paymentRequests.payBefore,
      desc(paymentRequests.createdAt),
    )
    .limit(LIST_LIMIT)
    .all();
  const authors = briefs(rows.map((row) => row.payment.createdById));

  const items: DashboardPayment[] = [];
  for (const { payment, counterparty } of rows) {
    const createdBy = authors.get(payment.createdById);
    if (!createdBy) continue;
    items.push({
      id: payment.id,
      number: formatPaymentNumber(payment.seq),
      counterpartyName: counterparty ?? payment.counterpartyName,
      total: fromMinor(payment.total),
      currency: payment.currency,
      status: payment.status,
      payBefore: payment.payBefore?.toISOString() ?? null,
      createdBy,
    });
  }
  return { total, items };
}

const MENTION_TYPES = ['task_mention', 'payment_mention', 'task_comment', 'payment_comment'];

export function getDashboard(user: UserRow, now = new Date()): DashboardDto {
  const dayStart = startOfMoscowDay(now);
  const dayEnd = addDays(dayStart, 1);
  const assignee = sql`EXISTS (
    SELECT 1 FROM task_members m
    WHERE m.task_id = t.id AND m.user_id = ${user.id} AND m.role = 'assignee'
  )`;
  const open = sql`t.status <> 'done'`;

  const mentionRows = db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), inArray(notifications.type, MENTION_TYPES)))
    .orderBy(desc(notifications.createdAt))
    .limit(LIST_LIMIT)
    .all();
  const actorRows = new Map(
    db
      .select()
      .from(users)
      .where(
        inArray(users.id, [
          ...new Set(mentionRows.map((row) => row.actorId).filter((id) => id !== null)),
          user.id,
        ]),
      )
      .all()
      .map((row) => [row.id, row]),
  );

  const weekStart = startOfMoscowWeek(now);
  const tracked = db.all<{ day: string; minutes: number }>(sql`
    SELECT strftime('%Y-%m-%d', e.start / 1000 + 10800, 'unixepoch') AS day,
           COALESCE(SUM(e.minutes), 0) AS minutes
    FROM time_entries e
    WHERE e.user_id = ${user.id} AND e."end" IS NOT NULL
      AND e.start >= ${weekStart.getTime()} AND e.start < ${addDays(weekStart, 7).getTime()}
    GROUP BY day`);
  const trackedByDay = new Map(tracked.map((row) => [row.day, row.minutes]));

  return {
    today: taskList(
      user,
      // Отправленная на проверку задача для исполнителя на сегодня уже сделана.
      sql`${assignee} AND t.status IN ('new', 'in_progress') AND t.deadline >= ${dayStart.getTime()} AND t.deadline < ${dayEnd.getTime()}`,
    ),
    overdue: taskList(user, sql`${assignee} AND ${open} AND t.deadline < ${now.getTime()}`),
    review: taskList(user, sql`t.status = 'review' AND t.creator_id = ${user.id}`),
    payments: paymentList(user),
    events: listEvents(user, {
      from: dayStart.toISOString(),
      to: addDays(dayStart, 2).toISOString(),
      layers: ['mine', 'department'],
    }).sort((a, b) => a.start.localeCompare(b.start)),
    mentions: mentionRows.map((row) =>
      toNotificationDto(row, row.actorId ? (actorRows.get(row.actorId) ?? null) : null),
    ),
    weekTime: Array.from({ length: 7 }, (_, index) => {
      const date = dayString(addDays(weekStart, index));
      return { date, minutes: trackedByDay.get(date) ?? 0 };
    }),
  };
}

// ───── Аналитика ─────

const pad = (value: number) => String(value).padStart(2, '0');
function dayString(date: Date): string {
  const parts = moscowParts(date);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}
function parseDay(value: string): Date {
  const [year = 0, month = 1, day = 1] = value.split('-').map(Number);
  const date = moscowDate(year, month, day);
  if (dayString(date) !== value) throw badRequest('Некорректная дата', { from: 'Проверьте дату' });
  return date;
}

interface Scope {
  from: Date;
  /** Конец периода — начало дня после последнего. */
  to: Date;
  departmentId: string | null;
  departmentName: string | null;
  user: UserRow | null;
  canPickDepartment: boolean;
  canPickUser: boolean;
}

function resolveScope(viewer: UserRow, query: AnalyticsQuery, now: Date): Scope {
  let from: Date;
  let to: Date;
  if (query.period === 'custom') {
    from = parseDay(query.from ?? '');
    to = addDays(parseDay(query.to ?? ''), 1);
    if ((to.getTime() - from.getTime()) / DAY_MS > ANALYTICS_MAX_RANGE_DAYS) {
      throw badRequest('Слишком длинный период', { to: 'Не больше двух лет' });
    }
  } else {
    to = addDays(startOfMoscowDay(now), 1);
    from = addDays(to, -ANALYTICS_PERIOD_DAYS[query.period]);
  }

  const isAdmin = viewer.role === 'admin';
  const isManager = viewer.role === 'manager' && viewer.departmentId !== null;
  let departmentId: string | null = null;
  let user: UserRow | null = null;

  if (isAdmin) {
    departmentId = query.departmentId ?? null;
  } else if (isManager) {
    if (query.departmentId && query.departmentId !== viewer.departmentId) {
      throw forbidden('Доступна только статистика своего отдела');
    }
    departmentId = viewer.departmentId;
  } else {
    if (query.departmentId) throw forbidden('Доступна только личная статистика');
    if (query.userId && query.userId !== viewer.id) {
      throw forbidden('Доступна только личная статистика');
    }
    user = viewer;
  }

  if ((isAdmin || isManager) && query.userId) {
    user = db.select().from(users).where(eq(users.id, query.userId)).get() ?? null;
    if (!user) throw notFound('Сотрудник не найден');
    if (isManager && user.departmentId !== viewer.departmentId) {
      throw forbidden('Сотрудник не из вашего отдела');
    }
  }

  let departmentName: string | null = null;
  if (departmentId) {
    const department = db.select().from(departments).where(eq(departments.id, departmentId)).get();
    if (!department) throw notFound('Отдел не найден');
    departmentName = department.name;
  }
  return {
    from,
    to,
    departmentId,
    departmentName,
    user,
    canPickDepartment: isAdmin,
    canPickUser: isAdmin || isManager,
  };
}

/** Условия отбора по правам и фильтрам; всегда начинаются с AND. */
function filters(scope: Scope) {
  const uid = scope.user?.id ?? null;
  const dep = scope.departmentId;
  const parts = (items: (SQL | null)[]) =>
    sql.join(
      items.filter((item) => item !== null).map((item) => sql`AND ${item}`),
      sql` `,
    );
  return {
    /** Задачи (псевдоним t): исполнитель — выбранный сотрудник; отдел — постановщика или исполнителя. */
    tasks: parts([
      uid
        ? sql`EXISTS (SELECT 1 FROM task_members sm
                      WHERE sm.task_id = t.id AND sm.user_id = ${uid} AND sm.role = 'assignee')`
        : null,
      dep
        ? sql`(t.department_id = ${dep} OR EXISTS (
                SELECT 1 FROM task_members sm JOIN users su ON su.id = sm.user_id
                WHERE sm.task_id = t.id AND sm.role = 'assignee' AND su.department_id = ${dep}))`
        : null,
    ]),
    /** Сотрудники (псевдоним u) — для разбивки по людям. */
    users: parts([uid ? sql`u.id = ${uid}` : null, dep ? sql`u.department_id = ${dep}` : null]),
    /** Заявки (псевдоним p): автор — выбранный сотрудник; отдел заявки. */
    payments: parts([
      uid ? sql`p.created_by_id = ${uid}` : null,
      dep ? sql`p.department_id = ${dep}` : null,
    ]),
  };
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const hours = (ms: number | null) => (ms === null ? null : round1(ms / 3_600_000));
const percent = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 100) : null;
const DAY_SQL = (column: string) =>
  sql.raw(`strftime('%Y-%m-%d', ${column} / 1000 + 10800, 'unixepoch')`);
const MONTH_SQL = (column: string) =>
  sql.raw(`strftime('%Y-%m', ${column} / 1000 + 10800, 'unixepoch')`);

export function getAnalytics(
  viewer: UserRow,
  query: AnalyticsQuery,
  now = new Date(),
): AnalyticsReport {
  const scope = resolveScope(viewer, query, now);
  const f = filters(scope);
  const from = scope.from.getTime();
  const to = scope.to.getTime();
  const live = sql`t.deleted_at IS NULL`;
  const createdIn = sql`t.created_at >= ${from} AND t.created_at < ${to}`;
  const completedIn = sql`t.status = 'done' AND t.completed_at >= ${from} AND t.completed_at < ${to}`;
  const overdue = sql`t.status <> 'done' AND t.deadline < ${now.getTime()}`;
  const onTime = sql`(t.deadline IS NULL OR t.completed_at <= t.deadline)`;

  // ── Задачи ──
  const tasksCreated = count(
    sql`SELECT COUNT(*) AS value FROM tasks t WHERE ${live} AND ${createdIn} ${f.tasks}`,
  );
  const done = db.get<{ total: number; onTime: number; avgMs: number | null }>(sql`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN ${onTime} THEN 1 ELSE 0 END), 0) AS onTime,
           AVG(t.completed_at - t.created_at) AS avgMs
    FROM tasks t WHERE ${live} AND ${completedIn} ${f.tasks}`) ?? {
    total: 0,
    onTime: 0,
    avgMs: null,
  };
  const overdueNow = count(
    sql`SELECT COUNT(*) AS value FROM tasks t WHERE ${live} AND ${overdue} ${f.tasks}`,
  );
  const trackedMinutes = count(sql`
    SELECT COALESCE(SUM(e.minutes), 0) AS value
    FROM time_entries e JOIN users u ON u.id = e.user_id
    WHERE e."end" IS NOT NULL AND e.start >= ${from} AND e.start < ${to} ${f.users}`);

  const createdByDay = new Map(
    db
      .all<{ day: string; value: number }>(
        sql`SELECT ${DAY_SQL('t.created_at')} AS day, COUNT(*) AS value
            FROM tasks t WHERE ${live} AND ${createdIn} ${f.tasks} GROUP BY day`,
      )
      .map((row) => [row.day, row.value]),
  );
  const completedByDay = new Map(
    db
      .all<{ day: string; value: number }>(
        sql`SELECT ${DAY_SQL('t.completed_at')} AS day, COUNT(*) AS value
            FROM tasks t WHERE ${live} AND ${completedIn} ${f.tasks} GROUP BY day`,
      )
      .map((row) => [row.day, row.value]),
  );
  const tasksByDay: AnalyticsReport['tasksByDay'] = [];
  for (let day = scope.from; day.getTime() < to; day = addDays(day, 1)) {
    const date = dayString(day);
    tasksByDay.push({
      date,
      created: createdByDay.get(date) ?? 0,
      completed: completedByDay.get(date) ?? 0,
    });
  }

  const completionRows = db.all<{ userId: string; onTime: number; late: number }>(sql`
    SELECT u.id AS userId,
           SUM(CASE WHEN ${onTime} THEN 1 ELSE 0 END) AS onTime,
           SUM(CASE WHEN ${onTime} THEN 0 ELSE 1 END) AS late
    FROM tasks t
    JOIN task_members m ON m.task_id = t.id AND m.role = 'assignee'
    JOIN users u ON u.id = m.user_id
    WHERE ${live} AND ${completedIn} ${f.tasks} ${f.users}
    GROUP BY u.id ORDER BY COUNT(*) DESC, u.last_name LIMIT ${TOP_USERS}`);
  const overdueRows = db.all<{ userId: string; value: number }>(sql`
    SELECT u.id AS userId, COUNT(*) AS value
    FROM tasks t
    JOIN task_members m ON m.task_id = t.id AND m.role = 'assignee'
    JOIN users u ON u.id = m.user_id
    WHERE ${live} AND ${overdue} ${f.tasks} ${f.users}
    GROUP BY u.id ORDER BY value DESC, u.last_name LIMIT ${TOP_USERS}`);
  const timeRows = db.all<{ userId: string; value: number }>(sql`
    SELECT u.id AS userId, SUM(e.minutes) AS value
    FROM time_entries e JOIN users u ON u.id = e.user_id
    WHERE e."end" IS NOT NULL AND e.start >= ${from} AND e.start < ${to} ${f.users}
    GROUP BY u.id HAVING value > 0 ORDER BY value DESC LIMIT ${TOP_USERS}`);
  const priorityRows = new Map(
    db
      .all<{ priority: TaskPriority; value: number }>(
        sql`SELECT t.priority AS priority, COUNT(*) AS value
            FROM tasks t WHERE ${live} AND ${createdIn} ${f.tasks} GROUP BY t.priority`,
      )
      .map((row) => [row.priority, row.value]),
  );

  // ── Заявки ──
  const alive = sql`p.deleted_at IS NULL`;
  const madeIn = sql`p.created_at >= ${from} AND p.created_at < ${to}`;
  // Заявка оплачена, когда её последним перемещением стал перевод в «Завершить процесс».
  const paidIn = sql`p.status = 'done' AND p.last_moved_at >= ${from} AND p.last_moved_at < ${to}`;

  const made = db.get<{ total: number; rejected: number }>(sql`
    SELECT COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN p.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected
    FROM payment_requests p WHERE ${alive} AND ${madeIn} ${f.payments}`) ?? {
    total: 0,
    rejected: 0,
  };
  const paidRows = db.all<{ currency: Currency; total: number; value: number; sumMs: number }>(sql`
    SELECT p.currency AS currency, SUM(p.total) AS total, COUNT(*) AS value,
           SUM(p.last_moved_at - p.created_at) AS sumMs
    FROM payment_requests p WHERE ${alive} AND ${paidIn} ${f.payments} GROUP BY p.currency`);
  const paidTotals: CurrencyTotals = {};
  for (const row of paidRows) paidTotals[row.currency] = fromMinor(row.total);
  const paidCount = paidRows.reduce((sum, row) => sum + row.value, 0);
  const paidMs = paidRows.reduce((sum, row) => sum + row.sumMs, 0);

  const used = new Set(
    db
      .all<{ currency: Currency }>(
        sql`SELECT DISTINCT p.currency AS currency FROM payment_requests p
            WHERE ${alive} AND (${madeIn} OR ${paidIn}) ${f.payments}`,
      )
      .map((row) => row.currency),
  );
  const currencies = CURRENCIES.filter((item) => used.has(item));
  const currency = query.currency ?? currencies[0] ?? getSettings().payments.currencies[0] ?? 'RUB';

  const monthRows = db.all<{ month: string; status: PaymentStatus; total: number }>(sql`
    SELECT ${MONTH_SQL('p.created_at')} AS month, p.status AS status, SUM(p.total) AS total
    FROM payment_requests p
    WHERE ${alive} AND ${madeIn} AND p.currency = ${currency} ${f.payments}
    GROUP BY month, p.status`);
  const paymentsByMonth: AnalyticsReport['paymentsByMonth'] = [];
  const first = moscowParts(scope.from);
  const last = moscowParts(new Date(to - 1));
  for (
    let year = first.year, month = first.month;
    year < last.year || (year === last.year && month <= last.month);
    month === 12 ? ((year += 1), (month = 1)) : (month += 1)
  ) {
    const key = `${year}-${pad(month)}`;
    const entry = { month: key, approval: 0, payment: 0, done: 0, rejected: 0 };
    for (const row of monthRows) {
      if (row.month === key) entry[row.status] = fromMinor(row.total);
    }
    paymentsByMonth.push(entry);
  }

  const topCounterparties = db
    .all<{ counterpartyId: string | null; name: string; total: number }>(
      sql`
      SELECT p.counterparty_id AS counterpartyId,
             COALESCE(c.name, p.counterparty_name) AS name,
             SUM(p.total) AS total
      FROM payment_requests p LEFT JOIN counterparties c ON c.id = p.counterparty_id
      WHERE ${alive} AND ${paidIn} AND p.currency = ${currency} ${f.payments}
      GROUP BY COALESCE(p.counterparty_id, 'text:' || p.counterparty_name)
      ORDER BY total DESC LIMIT 10`,
    )
    .map((row) => ({ ...row, total: fromMinor(row.total) }));

  const people = briefs([
    ...completionRows.map((row) => row.userId),
    ...overdueRows.map((row) => row.userId),
    ...timeRows.map((row) => row.userId),
  ]);
  const withUser = <T extends { userId: string }, R>(
    rows: T[],
    map: (row: T, user: UserBrief) => R,
  ): R[] =>
    rows.flatMap((row) => {
      const user = people.get(row.userId);
      return user ? [map(row, user)] : [];
    });

  return {
    range: { from: dayString(scope.from), to: dayString(new Date(to - 1)) },
    scope: {
      departmentId: scope.departmentId,
      departmentName: scope.departmentName,
      user: scope.user ? toUserBrief(scope.user) : null,
      canPickDepartment: scope.canPickDepartment,
      canPickUser: scope.canPickUser,
    },
    kpi: {
      tasksCreated,
      tasksCompleted: done.total,
      onTimePercent: percent(done.onTime, done.total),
      overdueNow,
      avgCompletionHours: hours(done.avgMs),
      trackedHours: round1(trackedMinutes / 60),
      paymentsCreated: made.total,
      paidTotals,
      paidCount,
      avgPaymentHours: paidCount > 0 ? hours(paidMs / paidCount) : null,
      rejectedPercent: percent(made.rejected, made.total),
    },
    tasksByDay,
    completionByAssignee: withUser(completionRows, (row, user) => ({
      user,
      onTime: row.onTime,
      late: row.late,
    })),
    overdueByUser: withUser(overdueRows, (row, user) => ({ user, count: row.value })),
    byPriority: TASK_PRIORITIES.map((priority) => ({
      priority,
      count: priorityRows.get(priority) ?? 0,
    })),
    timeByUser: withUser(timeRows, (row, user) => ({ user, hours: round1(row.value / 60) })),
    currency,
    currencies,
    paymentsByMonth,
    topCounterparties,
  };
}

// ───── Экспорт ─────

const showDay = (value: string) => value.split('-').reverse().join('.');
const showHours = (value: number | null) => (value === null ? '—' : value);
const showPercent = (value: number | null) => (value === null ? '—' : `${value}%`);

/** Текущий отчёт в Excel: по листу на блок. */
export async function exportAnalytics(viewer: UserRow, query: AnalyticsQuery): Promise<Buffer> {
  const report = getAnalytics(viewer, query);
  const priorities = getSettings().tasks.priorities;
  const workbook = new ExcelJS.Workbook();
  const sheet = (name: string, columns: { header: string; width: number }[], rows: unknown[][]) => {
    const page = workbook.addWorksheet(name);
    page.columns = columns.map((column, index) => ({ ...column, key: `c${index}` }));
    page.getRow(1).font = { bold: true };
    page.views = [{ state: 'frozen', ySplit: 1 }];
    for (const row of rows) page.addRow(row);
  };

  const { kpi } = report;
  const paid = CURRENCIES.filter((item) => kpi.paidTotals[item] !== undefined)
    .map((item) => `${kpi.paidTotals[item]?.toFixed(2)} ${item}`)
    .join('; ');
  sheet(
    'Показатели',
    [
      { header: 'Показатель', width: 46 },
      { header: 'Значение', width: 30 },
    ],
    [
      ['Период', `${showDay(report.range.from)} — ${showDay(report.range.to)}`],
      ['Вид периода', ANALYTICS_PERIOD_LABELS[query.period]],
      ['Отдел', report.scope.departmentName ?? 'Все'],
      ['Сотрудник', report.scope.user ? fullName(report.scope.user) : 'Все'],
      [],
      ['Задач создано', kpi.tasksCreated],
      ['Задач завершено', kpi.tasksCompleted],
      ['Завершено в срок', showPercent(kpi.onTimePercent)],
      ['Просрочено сейчас', kpi.overdueNow],
      ['Среднее время выполнения, ч', showHours(kpi.avgCompletionHours)],
      ['Учтено часов', kpi.trackedHours],
      [],
      ['Заявок создано', kpi.paymentsCreated],
      ['Заявок оплачено', kpi.paidCount],
      ['Оплачено на сумму', paid || '—'],
      ['Среднее время от создания до оплаты, ч', showHours(kpi.avgPaymentHours)],
      ['Доля отклонённых', showPercent(kpi.rejectedPercent)],
    ],
  );
  sheet(
    'Задачи по дням',
    [
      { header: 'Дата', width: 14 },
      { header: 'Создано', width: 12 },
      { header: 'Завершено', width: 12 },
    ],
    report.tasksByDay.map((row) => [showDay(row.date), row.created, row.completed]),
  );
  sheet(
    'Исполнители',
    [
      { header: 'Сотрудник', width: 34 },
      { header: 'В срок', width: 12 },
      { header: 'С просрочкой', width: 14 },
    ],
    report.completionByAssignee.map((row) => [fullName(row.user), row.onTime, row.late]),
  );
  sheet(
    'Просрочено сейчас',
    [
      { header: 'Сотрудник', width: 34 },
      { header: 'Задач', width: 12 },
    ],
    report.overdueByUser.map((row) => [fullName(row.user), row.count]),
  );
  sheet(
    'Важность',
    [
      { header: 'Важность', width: 24 },
      { header: 'Задач', width: 12 },
    ],
    report.byPriority.map((row) => [priorities[row.priority].label, row.count]),
  );
  sheet(
    'Учтённое время',
    [
      { header: 'Сотрудник', width: 34 },
      { header: 'Часов', width: 12 },
    ],
    report.timeByUser.map((row) => [fullName(row.user), row.hours]),
  );
  sheet(
    'Платежи по месяцам',
    [
      { header: `Месяц (${report.currency})`, width: 16 },
      ...PAYMENT_STATUSES.map((status) => ({ header: PAYMENT_STATUS_LABELS[status], width: 26 })),
    ],
    report.paymentsByMonth.map((row) => [
      row.month.split('-').reverse().join('.'),
      ...PAYMENT_STATUSES.map((status) => row[status]),
    ]),
  );
  sheet(
    'Контрагенты',
    [
      { header: 'Контрагент', width: 40 },
      { header: `Оплачено, ${report.currency}`, width: 18 },
    ],
    report.topCounterparties.map((row) => [row.name, row.total]),
  );
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
