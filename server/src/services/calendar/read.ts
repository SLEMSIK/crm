import { and, asc, eq, gte, inArray, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import {
  CALENDAR_MAX_RANGE_DAYS,
  DAY_MS,
  expandEvent,
  type CalendarTaskDto,
  type EventDetail,
  type EventOccurrenceDto,
  type EventRecurrenceDto,
  type EventSeriesShape,
  type OccurrenceSpan,
} from '@crm/shared';
import type { z } from 'zod';
import type { calendarTasksQuerySchema, eventListQuerySchema } from '@crm/shared';
import { getSettings } from '../settings';
import { db } from '../../db';
import {
  departments,
  eventParticipants,
  events,
  tasks,
  users,
  type EventParticipantRow,
  type EventRow,
  type UserRow,
} from '../../db/schema';
import { toUserBrief } from '../../lib/dto';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { isProjectMember, projectRefs } from '../projects/access';
import { taskVisibilitySql } from '../tasks/access';

type EventListQuery = z.output<typeof eventListQuerySchema>;
type CalendarTasksQuery = z.output<typeof calendarTasksQuerySchema>;

export interface ParticipantWithUser {
  row: EventParticipantRow;
  user: UserRow;
}

export interface EventAccess {
  canView: boolean;
  canEdit: boolean;
  canRespond: boolean;
}

// ───── Вспомогательное ─────

export function seriesShape(row: EventRow): EventSeriesShape {
  return {
    start: row.start,
    end: row.end,
    recurrence: row.frequency
      ? {
          frequency: row.frequency,
          weekDays: row.weekDays,
          endType: row.endType,
          endDate: row.endDate,
          endCount: row.endCount,
        }
      : null,
    exDates: row.exDates,
  };
}

/** Вхождение серии с указанным плановым началом (в том числе исключённое — тогда undefined). */
export function findOccurrence(row: EventRow, occurrenceStart: Date): OccurrenceSpan | undefined {
  return expandEvent(
    seriesShape(row),
    occurrenceStart,
    new Date(occurrenceStart.getTime() + 1),
    undefined,
    getSettings().tasks.workDays,
  ).find((span) => span.start.getTime() === occurrenceStart.getTime());
}

function parseRange(query: { from: string; to: string }): { from: Date; to: Date } {
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (to.getTime() <= from.getTime()) {
    throw badRequest('Некорректный период', { to: 'Конец периода должен быть позже начала' });
  }
  if (to.getTime() - from.getTime() > CALENDAR_MAX_RANGE_DAYS * DAY_MS) {
    throw badRequest('Слишком большой период', {
      to: `Не больше ${CALENDAR_MAX_RANGE_DAYS} дней`,
    });
  }
  return { from, to };
}

/**
 * Чей календарь смотрит пользователь. Свой — всегда; admin — любого сотрудника;
 * менеджер — сотрудника своего отдела.
 */
export function resolveCalendarOwner(viewer: UserRow, userId: string | undefined): UserRow {
  if (!userId || userId === viewer.id) return viewer;
  const target = db.select().from(users).where(eq(users.id, userId)).get();
  if (!target) throw notFound('Сотрудник не найден');
  const allowed =
    viewer.role === 'admin' ||
    (viewer.role === 'manager' &&
      viewer.departmentId !== null &&
      viewer.departmentId === target.departmentId);
  if (!allowed) throw forbidden('Нет доступа к календарю этого сотрудника');
  return target;
}

export function loadParticipants(eventIds: string[]): Map<string, ParticipantWithUser[]> {
  const result = new Map<string, ParticipantWithUser[]>();
  if (eventIds.length === 0) return result;
  const rows = db
    .select({ row: eventParticipants, user: users })
    .from(eventParticipants)
    .innerJoin(users, eq(eventParticipants.userId, users.id))
    .where(inArray(eventParticipants.eventId, eventIds))
    .orderBy(asc(users.lastName), asc(users.firstName))
    .all();
  for (const item of rows) {
    result.set(item.row.eventId, [...(result.get(item.row.eventId) ?? []), item]);
  }
  return result;
}

/** Права пользователя на событие — единственное место, где они вычисляются. */
export function getEventAccess(
  user: UserRow,
  event: EventRow,
  organizer: UserRow,
  participants: ParticipantWithUser[],
): EventAccess {
  const isAdmin = user.role === 'admin';
  const isOrganizer = event.organizerId === user.id;
  const isParticipant = participants.some((item) => item.user.id === user.id);
  const sameDepartment = event.departmentId !== null && event.departmentId === user.departmentId;
  // Менеджер видит события сотрудников своего отдела — он может открыть их календарь.
  const managesMember =
    user.role === 'manager' &&
    user.departmentId !== null &&
    (organizer.departmentId === user.departmentId ||
      participants.some((item) => item.user.departmentId === user.departmentId));

  // Встречу проекта видят все его участники.
  const inProject = isProjectMember(user.id, event.projectId);

  return {
    canView:
      isAdmin || isOrganizer || isParticipant || sameDepartment || managesMember || inProject,
    canEdit: isAdmin || isOrganizer,
    canRespond: isParticipant,
  };
}

export interface LoadedEvent {
  row: EventRow;
  organizer: UserRow;
  participants: ParticipantWithUser[];
  access: EventAccess;
}

/** Загружает событие и проверяет право просмотра. */
export function loadEvent(user: UserRow, id: string): LoadedEvent {
  const found = db
    .select({ row: events, organizer: users })
    .from(events)
    .innerJoin(users, eq(events.organizerId, users.id))
    .where(and(eq(events.id, id), isNull(events.deletedAt)))
    .get();
  if (!found) throw notFound('Событие не найдено');
  const participants = loadParticipants([id]).get(id) ?? [];
  const access = getEventAccess(user, found.row, found.organizer, participants);
  if (!access.canView) throw notFound('Событие не найдено');
  return { ...found, participants, access };
}

/** Все, кого касается событие: организатор и участники. */
export function eventUserIds(loaded: Pick<LoadedEvent, 'row' | 'participants'>): string[] {
  return [loaded.row.organizerId, ...loaded.participants.map((item) => item.user.id)];
}

// ───── DTO ─────

interface OccurrenceContext {
  /** Текущий пользователь — от него зависят права. */
  viewer: UserRow;
  /** Владелец календаря — от него зависят слой и «мой ответ». */
  owner: UserRow;
  /** Подписи проектов для событий выборки. */
  projects: ReturnType<typeof projectRefs>;
}

function toOccurrenceDto(
  row: EventRow,
  organizer: UserRow,
  participants: ParticipantWithUser[],
  span: { start: Date; end: Date },
  occurrenceStart: Date | null,
  context: OccurrenceContext,
): EventOccurrenceDto {
  const { viewer, owner } = context;
  const project = row.projectId ? context.projects.get(row.projectId) : undefined;
  const mine = participants.find((item) => item.user.id === owner.id);
  const isOrganizer = row.organizerId === owner.id;
  return {
    id: row.id,
    key: `${row.id}:${(occurrenceStart ?? row.start).getTime()}`,
    title: row.title,
    start: span.start.toISOString(),
    end: span.end.toISOString(),
    allDay: row.allDay,
    location: row.location,
    color: row.color,
    organizer: toUserBrief(organizer),
    recurring: occurrenceStart !== null,
    occurrenceStart: occurrenceStart?.toISOString() ?? null,
    departmentId: row.departmentId,
    project: project ? { id: project.id, name: project.name, chatId: project.chatId } : null,
    myResponse: mine?.row.response ?? null,
    isOrganizer,
    participantsCount: participants.length,
    canEdit: viewer.role === 'admin' || row.organizerId === viewer.id,
    layer: isOrganizer || mine ? 'mine' : 'department',
  };
}

function toRecurrenceDto(row: EventRow): EventRecurrenceDto | null {
  if (!row.frequency) return null;
  return {
    frequency: row.frequency,
    weekDays: row.weekDays,
    endType: row.endType,
    endDate: row.endDate?.toISOString() ?? null,
    endCount: row.endCount,
  };
}

// ───── Чтение ─────

export function listEvents(viewer: UserRow, query: EventListQuery): EventOccurrenceDto[] {
  const { from, to } = parseRange(query);
  const owner = resolveCalendarOwner(viewer, query.userId);
  const wantMine = query.layers.includes('mine');
  const wantDepartment = query.layers.includes('department');
  if (!wantMine && !wantDepartment) return [];

  const mine = sql`(${events.organizerId} = ${owner.id} OR EXISTS (
    SELECT 1 FROM event_participants ep WHERE ep.event_id = ${events.id} AND ep.user_id = ${owner.id}
  ))`;
  const scopes: SQL[] = [mine];
  if (wantDepartment && owner.departmentId) {
    scopes.push(sql`${events.departmentId} = ${owner.departmentId}`);
  }

  // Обычные события — пересекающие период; серии — начавшиеся до конца периода и не закончившиеся до его начала.
  const inRange = sql`(
    (${events.frequency} IS NULL AND ${events.end} > ${from.getTime()})
    OR (${events.frequency} IS NOT NULL
        AND (${events.endType} <> 'date' OR ${events.endDate} >= ${from.getTime()}))
  )`;

  const rows = db
    .select({ row: events, organizer: users })
    .from(events)
    .innerJoin(users, eq(events.organizerId, users.id))
    .where(
      and(isNull(events.deletedAt), lt(events.start, to), inRange, sql.join(scopes, sql` OR `)),
    )
    .all();

  return expandRows(rows, from, to, { viewer, owner }).filter((dto) =>
    dto.layer === 'mine' ? wantMine : wantDepartment,
  );
}

/** Разворачивает события и серии в вхождения периода, по времени начала. */
function expandRows(
  rows: { row: EventRow; organizer: UserRow }[],
  from: Date,
  to: Date,
  who: Pick<OccurrenceContext, 'viewer' | 'owner'>,
): EventOccurrenceDto[] {
  const participants = loadParticipants(rows.map((item) => item.row.id));
  const context: OccurrenceContext = {
    ...who,
    projects: projectRefs(rows.map((item) => item.row.projectId)),
  };
  const result: EventOccurrenceDto[] = [];

  for (const { row, organizer } of rows) {
    const members = participants.get(row.id) ?? [];
    const spans = row.frequency
      ? expandEvent(seriesShape(row), from, to, undefined, getSettings().tasks.workDays)
      : [{ start: row.start, end: row.end }];
    for (const span of spans) {
      const occurrenceStart = row.frequency ? span.start : row.originalStart;
      result.push(toOccurrenceDto(row, organizer, members, span, occurrenceStart, context));
    }
  }

  return result.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** Встречи проекта в периоде — их видят все участники проекта. */
export function listProjectEvents(
  viewer: UserRow,
  projectId: string,
  query: { from: string; to: string },
): EventOccurrenceDto[] {
  const { from, to } = parseRange(query);
  const inRange = sql`(
    (${events.frequency} IS NULL AND ${events.end} > ${from.getTime()})
    OR (${events.frequency} IS NOT NULL
        AND (${events.endType} <> 'date' OR ${events.endDate} >= ${from.getTime()}))
  )`;
  const rows = db
    .select({ row: events, organizer: users })
    .from(events)
    .innerJoin(users, eq(events.organizerId, users.id))
    .where(
      and(isNull(events.deletedAt), eq(events.projectId, projectId), lt(events.start, to), inRange),
    )
    .all();
  return expandRows(rows, from, to, { viewer, owner: viewer });
}

export function getEventDetail(viewer: UserRow, id: string, occurrenceStart?: string): EventDetail {
  let loaded = loadEvent(viewer, id);
  let span = { start: loaded.row.start, end: loaded.row.end };
  let planned: Date | null = loaded.row.originalStart;

  if (loaded.row.frequency) {
    planned = occurrenceStart ? new Date(occurrenceStart) : loaded.row.start;
    const found = findOccurrence(loaded.row, planned);
    if (found) {
      span = found;
    } else {
      // Вхождение могло быть заменено изменённой копией («только это событие»).
      const replacement = db
        .select({ id: events.id })
        .from(events)
        .where(
          and(eq(events.seriesId, id), eq(events.originalStart, planned), isNull(events.deletedAt)),
        )
        .get();
      if (!replacement) throw notFound('Событие не найдено');
      loaded = loadEvent(viewer, replacement.id);
      span = { start: loaded.row.start, end: loaded.row.end };
    }
  }

  const { row, organizer, participants, access } = loaded;
  const department = row.departmentId
    ? db.select().from(departments).where(eq(departments.id, row.departmentId)).get()
    : undefined;

  // Правило повтора изменённого вхождения — правило его серии.
  const series = row.seriesId
    ? db.select().from(events).where(eq(events.id, row.seriesId)).get()
    : undefined;

  return {
    ...toOccurrenceDto(row, organizer, participants, span, planned, {
      viewer,
      owner: viewer,
      projects: projectRefs([row.projectId]),
    }),
    description: row.descriptionHtml
      ? { json: row.descriptionJson, html: row.descriptionHtml }
      : null,
    participants: participants.map((item) => ({
      user: toUserBrief(item.user),
      response: item.row.response,
    })),
    recurrence: toRecurrenceDto(series ?? row),
    reminders: row.reminders,
    departmentName: department?.name ?? null,
    canRespond: access.canRespond,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Задачи владельца календаря (постановщик или исполнитель) со сроком в периоде. */
export function listCalendarTasks(viewer: UserRow, query: CalendarTasksQuery): CalendarTaskDto[] {
  const { from, to } = parseRange(query);
  const owner = resolveCalendarOwner(viewer, query.userId);
  const now = Date.now();

  const involved = sql`(${tasks.creatorId} = ${owner.id} OR EXISTS (
    SELECT 1 FROM task_members cm
    WHERE cm.task_id = ${tasks.id} AND cm.user_id = ${owner.id} AND cm.role = 'assignee'
  ))`;

  return db
    .select({
      id: tasks.id,
      title: tasks.title,
      deadline: tasks.deadline,
      priority: tasks.priority,
      status: tasks.status,
    })
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        gte(tasks.deadline, from),
        lt(tasks.deadline, to),
        involved,
        taskVisibilitySql(viewer),
      ),
    )
    .orderBy(asc(tasks.deadline))
    .limit(1000)
    .all()
    .flatMap((task) =>
      task.deadline
        ? [
            {
              id: task.id,
              title: task.title,
              deadline: task.deadline.toISOString(),
              priority: task.priority,
              status: task.status,
              overdue: task.status !== 'done' && task.deadline.getTime() < now,
            },
          ]
        : [],
    );
}

/** Изменённые вхождения серии начиная с указанного момента. */
export function overridesFrom(seriesId: string, from: Date | null): EventRow[] {
  return db
    .select()
    .from(events)
    .where(
      and(
        eq(events.seriesId, seriesId),
        isNull(events.deletedAt),
        from ? gte(events.originalStart, from) : undefined,
        ne(events.id, seriesId),
      ),
    )
    .all();
}
