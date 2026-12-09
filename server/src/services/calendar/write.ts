import type { Request } from 'express';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  DAY_MS,
  EVENT_RESPONSE_LABELS,
  SOCKET_EVENTS,
  fullName,
  moscowParts,
  startOfMoscowDay,
  type EventChangedEvent,
  type EventColor,
  type EventReminder,
  type EventScope,
  type RecurrenceEndType,
  type RecurrenceFrequency,
} from '@crm/shared';
import type { z } from 'zod';
import type {
  createEventSchema,
  eventRecurrenceSchema,
  eventTargetSchema,
  updateEventSchema,
} from '@crm/shared';
import { db } from '../../db';
import {
  departments,
  eventParticipants,
  events,
  users,
  type AuditChanges,
  type EventRow,
  type UserRow,
} from '../../db/schema';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { cleanRichText } from '../../lib/richText';
import { departmentRoom, emitToRooms, roleRoom, userRoom } from '../../realtime/io';
import { audit } from '../audit';
import { notify } from '../notify';
import { projectMemberIds, requireProjectForItem } from '../projects/access';
import { eventUserIds, findOccurrence, loadEvent, overridesFrom, type LoadedEvent } from './read';

type CreateData = z.output<typeof createEventSchema>;
type UpdateData = z.output<typeof updateEventSchema>;
type TargetData = z.output<typeof eventTargetSchema>;
type RecurrenceData = z.output<typeof eventRecurrenceSchema>;

interface RuleColumns {
  frequency: RecurrenceFrequency | null;
  weekDays: number[];
  endType: RecurrenceEndType;
  endDate: Date | null;
  endCount: number | null;
}

/** Содержимое события без служебных полей — то, что можно править. */
interface EventValues {
  title: string;
  descriptionJson: unknown;
  descriptionHtml: string;
  location: string;
  start: Date;
  end: Date;
  allDay: boolean;
  color: EventColor;
  departmentId: string | null;
  projectId: string | null;
  reminders: EventReminder[];
}

export type EventNotificationType =
  'event_invite' | 'event_update' | 'event_cancel' | 'event_response' | 'event_reminder';

const NO_RULE: RuleColumns = {
  frequency: null,
  weekDays: [],
  endType: 'never',
  endDate: null,
  endCount: null,
};

const unique = (ids: string[]) => [...new Set(ids)];
const pad = (value: number) => String(value).padStart(2, '0');

/** «08.12.2026 10:00» или «08.12.2026» для события на весь день (Москва). */
export function formatEventTime(start: Date, allDay: boolean): string {
  const parts = moscowParts(start);
  const date = `${pad(parts.day)}.${pad(parts.month)}.${parts.year}`;
  return allDay ? date : `${date} ${pad(parts.hours)}:${pad(parts.minutes)}`;
}

export function eventLink(eventId: string, occurrenceStart: Date | null): string {
  const at = occurrenceStart ? `&at=${encodeURIComponent(occurrenceStart.toISOString())}` : '';
  return `/calendar?event=${eventId}${at}`;
}

// ───── События и уведомления ─────

function broadcastEvent(
  eventId: string,
  kind: EventChangedEvent['kind'],
  userIds: string[],
  departmentId: string | null,
): void {
  // Встречу проекта видят все его участники.
  const projectId = db
    .select({ projectId: events.projectId })
    .from(events)
    .where(eq(events.id, eventId))
    .get()?.projectId;
  const audience = projectId ? [...userIds, ...projectMemberIds(projectId)] : userIds;
  const rooms = unique(audience).map(userRoom);
  if (departmentId) rooms.push(departmentRoom(departmentId));
  rooms.push(roleRoom('admin'));
  const payload: EventChangedEvent = { id: eventId, kind };
  emitToRooms(rooms, SOCKET_EVENTS.eventChanged, payload);
}

export function notifyEvent(input: {
  type: EventNotificationType;
  event: { id: string; title: string; start: Date; allDay: boolean };
  occurrenceStart?: Date | null;
  userIds: string[];
  title: string;
  body?: string;
  actorId: string | null;
}): void {
  notify({
    userIds: input.userIds,
    type: input.type,
    title: input.title,
    body:
      input.body ??
      `${input.event.title} — ${formatEventTime(input.event.start, input.event.allDay)}`,
    link:
      input.type === 'event_cancel'
        ? '/calendar'
        : eventLink(input.event.id, input.occurrenceStart ?? null),
    entityType: 'event',
    entityId: input.event.id,
    actorId: input.actorId,
  });
}

// ───── Проверки и преобразования ─────

function assertActiveUsers(ids: string[]): void {
  if (ids.length === 0) return;
  const found = db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.status, 'active')))
    .all();
  if (found.length !== ids.length) {
    throw badRequest('Выбран несуществующий или заблокированный пользователь', {
      participantIds: 'Проверьте список участников',
    });
  }
}

function assertDepartment(actor: UserRow, departmentId: string | null): void {
  if (!departmentId) return;
  if (actor.role !== 'admin' && departmentId !== actor.departmentId) {
    throw forbidden('Показать событие можно только своему отделу');
  }
  const department = db.select().from(departments).where(eq(departments.id, departmentId)).get();
  if (!department) throw badRequest('Отдел не найден', { departmentId: 'Отдел не найден' });
}

function assertCanEdit(loaded: LoadedEvent): void {
  if (!loaded.access.canEdit) {
    throw forbidden('Изменять событие может организатор или администратор');
  }
}

/** Приводит время к правилам: конец позже начала; «весь день» — от полуночи до полуночи. */
function normalizeTimes(start: Date, end: Date, allDay: boolean): { start: Date; end: Date } {
  if (!allDay) {
    if (end.getTime() <= start.getTime()) {
      throw badRequest('Окончание должно быть позже начала', {
        end: 'Окончание должно быть позже начала',
      });
    }
    return { start, end };
  }
  const dayStart = startOfMoscowDay(start);
  let dayEnd = startOfMoscowDay(end);
  if (dayEnd.getTime() !== end.getTime()) dayEnd = new Date(dayEnd.getTime() + DAY_MS);
  if (dayEnd.getTime() <= dayStart.getTime()) dayEnd = new Date(dayStart.getTime() + DAY_MS);
  return { start: dayStart, end: dayEnd };
}

function toRuleColumns(recurrence: RecurrenceData | null | undefined, start: Date): RuleColumns {
  if (!recurrence) return NO_RULE;
  const weekDays =
    recurrence.frequency !== 'weekly'
      ? []
      : recurrence.weekDays.length > 0
        ? [...new Set(recurrence.weekDays)].sort((a, b) => a - b)
        : [moscowParts(start).weekday];
  return {
    frequency: recurrence.frequency,
    weekDays,
    endType: recurrence.endType,
    endDate:
      recurrence.endType === 'date' && recurrence.endDate ? new Date(recurrence.endDate) : null,
    endCount: recurrence.endType === 'count' ? recurrence.endCount : null,
  };
}

const ruleOf = (row: EventRow): RuleColumns => ({
  frequency: row.frequency,
  weekDays: row.weekDays,
  endType: row.endType,
  endDate: row.endDate,
  endCount: row.endCount,
});

/** Сдвигает дни недели правила, если вхождение перенесли на другой день. */
function shiftWeekDays(rule: RuleColumns, from: Date, to: Date): RuleColumns {
  if (rule.frequency !== 'weekly') return rule;
  const delta = Math.round(
    (startOfMoscowDay(to).getTime() - startOfMoscowDay(from).getTime()) / DAY_MS,
  );
  if (delta % 7 === 0) return rule;
  const weekDays = rule.weekDays
    .map((day) => ((((day - 1 + delta) % 7) + 7) % 7) + 1)
    .sort((a, b) => a - b);
  return { ...rule, weekDays };
}

const valuesOf = (row: EventRow): EventValues => ({
  title: row.title,
  descriptionJson: row.descriptionJson,
  descriptionHtml: row.descriptionHtml,
  location: row.location,
  start: row.start,
  end: row.end,
  allDay: row.allDay,
  color: row.color,
  departmentId: row.departmentId,
  projectId: row.projectId,
  reminders: row.reminders,
});

/**
 * Накладывает правку на содержимое события. base — время вхождения, к которому
 * относится правка (для серии — конкретное вхождение, а не начало серии).
 */
function mergeValues(
  actor: UserRow,
  current: EventValues,
  patch: UpdateData,
  base: { start: Date; end: Date },
): EventValues {
  const duration = base.end.getTime() - base.start.getTime();
  const allDay = patch.allDay ?? current.allDay;
  const rawStart = patch.start ? new Date(patch.start) : base.start;
  const rawEnd = patch.end ? new Date(patch.end) : new Date(rawStart.getTime() + duration);
  const { start, end } = normalizeTimes(rawStart, rawEnd, allDay);

  let { descriptionJson, descriptionHtml } = current;
  if (patch.description !== undefined) {
    const description = cleanRichText(patch.description);
    descriptionJson = description?.json ?? null;
    descriptionHtml = description?.html ?? '';
  }

  if (patch.departmentId !== undefined && patch.departmentId !== current.departmentId) {
    assertDepartment(actor, patch.departmentId);
  }

  if (patch.projectId && patch.projectId !== current.projectId) {
    requireProjectForItem(actor, patch.projectId);
  }

  return {
    title: patch.title ?? current.title,
    descriptionJson,
    descriptionHtml,
    location: patch.location ?? current.location,
    start,
    end,
    allDay,
    color: patch.color ?? current.color,
    departmentId: patch.departmentId === undefined ? current.departmentId : patch.departmentId,
    projectId: patch.projectId === undefined ? current.projectId : patch.projectId,
    reminders: patch.reminders ? [...new Set(patch.reminders)] : current.reminders,
  };
}

type ResponseState = Pick<typeof eventParticipants.$inferSelect, 'response' | 'respondedAt'>;

/** Заменяет список участников, сохраняя уже данные ответы. */
function setParticipants(
  eventId: string,
  userIds: string[],
  known: Map<string, ResponseState>,
): void {
  db.delete(eventParticipants).where(eq(eventParticipants.eventId, eventId)).run();
  if (userIds.length === 0) return;
  db.insert(eventParticipants)
    .values(
      userIds.map((userId) => ({
        eventId,
        userId,
        response: known.get(userId)?.response ?? ('pending' as const),
        respondedAt: known.get(userId)?.respondedAt ?? null,
      })),
    )
    .run();
}

const responsesOf = (loaded: LoadedEvent): Map<string, ResponseState> =>
  new Map(loaded.participants.map((item) => [item.user.id, item.row]));

function softDelete(ids: string[]): void {
  if (ids.length === 0) return;
  db.update(events).set({ deletedAt: new Date() }).where(inArray(events.id, ids)).run();
}

const TRACKED = ['title', 'location', 'start', 'end', 'allDay', 'color'] as const;

function diffValues(before: EventValues, after: EventValues): AuditChanges {
  const changes: AuditChanges = {};
  for (const field of TRACKED) {
    const from = before[field];
    const to = after[field];
    const same =
      from instanceof Date && to instanceof Date ? from.getTime() === to.getTime() : from === to;
    if (!same) {
      changes[field] = {
        from: from instanceof Date ? from.toISOString() : from,
        to: to instanceof Date ? to.toISOString() : to,
      };
    }
  }
  if (before.descriptionHtml !== after.descriptionHtml) {
    changes.description = { from: '…', to: '…' };
  }
  return changes;
}

/** Изменения, о которых стоит сообщить участникам. */
const isNotable = (changes: AuditChanges) =>
  ['title', 'location', 'start', 'end', 'allDay'].some((field) => field in changes);

// ───── Создание ─────

export function createEvent(actor: UserRow, input: CreateData, req?: Request): string {
  const participantIds = unique(input.participantIds).filter((id) => id !== actor.id);
  assertActiveUsers(participantIds);
  assertDepartment(actor, input.departmentId ?? null);
  if (input.projectId) requireProjectForItem(actor, input.projectId);

  const description = cleanRichText(input.description);
  const { start, end } = normalizeTimes(new Date(input.start), new Date(input.end), input.allDay);
  const rule = toRuleColumns(input.recurrence, start);

  const event = db.transaction((tx) => {
    const row = tx
      .insert(events)
      .values({
        title: input.title,
        descriptionJson: description?.json ?? null,
        descriptionHtml: description?.html ?? '',
        location: input.location,
        start,
        end,
        allDay: input.allDay,
        organizerId: actor.id,
        color: input.color,
        departmentId: input.departmentId ?? null,
        projectId: input.projectId ?? null,
        reminders: [...new Set(input.reminders)],
        ...rule,
        exDates: [],
      })
      .returning()
      .get();
    if (participantIds.length > 0) {
      tx.insert(eventParticipants)
        .values(participantIds.map((userId) => ({ eventId: row.id, userId })))
        .run();
    }
    return row;
  });

  audit({
    req,
    actorId: actor.id,
    action: 'create',
    entityType: 'event',
    entityId: event.id,
    summary: `Создано событие «${event.title}»`,
  });
  notifyEvent({
    type: 'event_invite',
    event,
    occurrenceStart: event.frequency ? event.start : null,
    userIds: participantIds,
    title: 'Вас пригласили на событие',
    actorId: actor.id,
  });
  broadcastEvent(event.id, 'created', [actor.id, ...participantIds], event.departmentId);
  return event.id;
}

// ───── Изменение ─────

interface AppliedChange {
  /** Событие, которое теперь отражает правку (может быть новым). */
  eventId: string;
  occurrenceStart: Date | null;
  values: EventValues;
  changes: AuditChanges;
  participantIds: string[];
  added: string[];
  removed: string[];
}

function participantsDiff(loaded: LoadedEvent, patch: UpdateData) {
  const before = loaded.participants.map((item) => item.user.id);
  const after = patch.participantIds
    ? unique(patch.participantIds).filter((id) => id !== loaded.row.organizerId)
    : before;
  const added = after.filter((id) => !before.includes(id));
  assertActiveUsers(added);
  return { after, added, removed: before.filter((id) => !after.includes(id)) };
}

function insertEventRow(
  source: EventRow,
  values: EventValues,
  rule: RuleColumns,
  extra: Pick<EventRow, 'seriesId' | 'originalStart' | 'exDates'>,
): EventRow {
  return db
    .insert(events)
    .values({ ...values, ...rule, ...extra, organizerId: source.organizerId })
    .returning()
    .get();
}

/** Правка обычного события или изменённого вхождения — на месте. */
function updateInPlace(
  actor: UserRow,
  loaded: LoadedEvent,
  patch: UpdateData,
  options: { rule?: RuleColumns; resetSeries?: boolean } = {},
): AppliedChange {
  const { row } = loaded;
  const before = valuesOf(row);
  const values = mergeValues(actor, before, patch, row);
  const members = participantsDiff(loaded, patch);

  let rule = options.rule ?? ruleOf(row);
  if (!options.rule) rule = shiftWeekDays(rule, row.start, values.start);

  // Плановые моменты вхождений меняются — старые исключения теряют смысл.
  const moved = values.start.getTime() !== row.start.getTime();
  const reset = Boolean(row.frequency) && (moved || options.resetSeries === true);
  if (reset) softDelete(overridesFrom(row.id, null).map((item) => item.id));

  db.update(events)
    .set({ ...values, ...rule, updatedAt: new Date(), ...(reset ? { exDates: [] } : {}) })
    .where(eq(events.id, row.id))
    .run();
  if (patch.participantIds) setParticipants(row.id, members.after, responsesOf(loaded));

  return {
    eventId: row.id,
    occurrenceStart: rule.frequency ? values.start : row.originalStart,
    values,
    changes: diffValues(before, values),
    participantIds: members.after,
    added: members.added,
    removed: members.removed,
  };
}

/** «Только это событие»: вхождение серии заменяется отдельной изменённой копией. */
function updateSingle(
  actor: UserRow,
  loaded: LoadedEvent,
  patch: UpdateData,
  span: { start: Date; end: Date },
): AppliedChange {
  const { row } = loaded;
  const before = { ...valuesOf(row), start: span.start, end: span.end };
  const values = mergeValues(actor, before, patch, span);
  const members = participantsDiff(loaded, patch);

  const copy = db.transaction(() => {
    const created = insertEventRow(row, values, NO_RULE, {
      seriesId: row.id,
      originalStart: span.start,
      exDates: [],
    });
    db.update(events)
      .set({ exDates: [...row.exDates, span.start.getTime()], updatedAt: new Date() })
      .where(eq(events.id, row.id))
      .run();
    setParticipants(created.id, members.after, responsesOf(loaded));
    return created;
  });

  return {
    eventId: copy.id,
    occurrenceStart: span.start,
    values,
    changes: diffValues(before, values),
    participantIds: members.after,
    added: members.added,
    removed: members.removed,
  };
}

/** Обрезает серию: вхождения с указанного момента больше не создаются. */
function truncateSeries(series: EventRow, from: Date): void {
  db.update(events)
    .set({
      endType: 'date',
      endDate: new Date(from.getTime() - 1),
      endCount: null,
      updatedAt: new Date(),
    })
    .where(eq(events.id, series.id))
    .run();
}

/**
 * «Это и следующие» не с первого вхождения: старая серия обрезается,
 * с выбранного вхождения начинается новая с изменёнными данными.
 */
function splitSeries(
  actor: UserRow,
  loaded: LoadedEvent,
  patch: UpdateData,
  span: { start: Date; end: Date; index: number },
  /** Содержимое, от которого считаем правку (серия или изменённое вхождение). */
  current: EventValues,
  base: { start: Date; end: Date },
): AppliedChange {
  const series = loaded.row;
  const values = mergeValues(actor, current, patch, base);
  const members = participantsDiff(loaded, patch);

  let rule: RuleColumns;
  if (patch.recurrence !== undefined) {
    rule = toRuleColumns(patch.recurrence, values.start);
  } else {
    rule = shiftWeekDays(ruleOf(series), span.start, values.start);
    if (rule.endType === 'count' && rule.endCount !== null) {
      rule = { ...rule, endCount: Math.max(1, rule.endCount - span.index) };
    }
  }

  // Исключения переезжают в новую серию, только если её расписание не изменилось.
  const sameSchedule =
    patch.recurrence === undefined && values.start.getTime() === span.start.getTime();
  const later = overridesFrom(series.id, span.start);

  const created = db.transaction(() => {
    const row = insertEventRow(series, values, rule, {
      seriesId: null,
      originalStart: null,
      exDates: sameSchedule ? series.exDates.filter((time) => time > span.start.getTime()) : [],
    });
    truncateSeries(series, span.start);
    setParticipants(row.id, members.after, responsesOf(loaded));

    const moved = sameSchedule
      ? later.filter((item) => item.originalStart?.getTime() !== span.start.getTime())
      : [];
    if (moved.length > 0) {
      db.update(events)
        .set({ seriesId: row.id })
        .where(
          inArray(
            events.id,
            moved.map((item) => item.id),
          ),
        )
        .run();
    }
    softDelete(later.filter((item) => !moved.includes(item)).map((item) => item.id));
    return row;
  });

  return {
    eventId: created.id,
    occurrenceStart: rule.frequency ? created.start : null,
    values,
    changes: diffValues({ ...current, start: base.start, end: base.end }, values),
    participantIds: members.after,
    added: members.added,
    removed: members.removed,
  };
}

function requireOccurrence(row: EventRow, occurrenceStart: string | undefined) {
  if (!occurrenceStart) {
    throw badRequest('Не указано, какое вхождение регулярного события менять', {
      occurrenceStart: 'Укажите вхождение',
    });
  }
  const span = findOccurrence(row, new Date(occurrenceStart));
  if (!span) throw notFound('Событие не найдено');
  return span;
}

export function updateEvent(
  actor: UserRow,
  id: string,
  patch: UpdateData,
  req?: Request,
): { eventId: string; occurrenceStart: Date | null } {
  const loaded = loadEvent(actor, id);
  assertCanEdit(loaded);
  const { row } = loaded;
  let applied: AppliedChange;

  if (row.seriesId) {
    // Изменённое вхождение серии.
    if (patch.scope === 'single' || !row.originalStart) {
      applied = updateInPlace(actor, loaded, { ...patch, recurrence: undefined });
    } else {
      const series = loadEvent(actor, row.seriesId);
      const planned = row.originalStart;
      const index =
        findOccurrence({ ...series.row, exDates: [] }, planned)?.index ??
        (planned.getTime() === series.row.start.getTime() ? 0 : 1);
      const span = { start: planned, end: row.end, index };
      if (planned.getTime() === series.row.start.getTime()) {
        // Первое вхождение: вся серия принимает вид этого вхождения.
        softDelete([row.id]);
        applied = updateInPlace(
          actor,
          series,
          { ...patch, ...explicit(valuesOf(row), patch) },
          {
            rule:
              patch.recurrence !== undefined
                ? toRuleColumns(patch.recurrence, row.start)
                : undefined,
            resetSeries: true,
          },
        );
      } else {
        // Новая серия наследует участников и вид изменённого вхождения.
        applied = splitSeries(
          actor,
          { ...series, participants: loaded.participants },
          patch,
          span,
          valuesOf(row),
          row,
        );
      }
    }
  } else if (row.frequency) {
    const span = requireOccurrence(row, patch.occurrenceStart);
    if (patch.scope === 'single') {
      applied = updateSingle(actor, loaded, { ...patch, recurrence: undefined }, span);
    } else if (span.index === 0) {
      applied = updateInPlace(actor, loaded, patch, {
        rule:
          patch.recurrence !== undefined
            ? toRuleColumns(patch.recurrence, patch.start ? new Date(patch.start) : row.start)
            : undefined,
        resetSeries: patch.recurrence !== undefined,
      });
    } else {
      applied = splitSeries(actor, loaded, patch, span, valuesOf(row), span);
    }
  } else {
    applied = updateInPlace(actor, loaded, patch, {
      rule:
        patch.recurrence !== undefined
          ? toRuleColumns(patch.recurrence, patch.start ? new Date(patch.start) : row.start)
          : undefined,
    });
  }

  const event = { id: applied.eventId, ...applied.values };
  audit({
    req,
    actorId: actor.id,
    action: 'update',
    entityType: 'event',
    entityId: applied.eventId,
    summary: `Изменено событие «${applied.values.title}»`,
    changes: applied.changes,
  });
  notifyEvent({
    type: 'event_invite',
    event,
    occurrenceStart: applied.occurrenceStart,
    userIds: applied.added,
    title: 'Вас пригласили на событие',
    actorId: actor.id,
  });
  notifyEvent({
    type: 'event_cancel',
    event,
    userIds: applied.removed,
    title: 'Вы больше не участник события',
    actorId: actor.id,
  });
  if (isNotable(applied.changes)) {
    notifyEvent({
      type: 'event_update',
      event,
      occurrenceStart: applied.occurrenceStart,
      userIds: [
        row.organizerId,
        ...applied.participantIds.filter((uid) => !applied.added.includes(uid)),
      ],
      title: 'Событие изменено',
      actorId: actor.id,
    });
  }
  broadcastEvent(
    applied.eventId,
    'updated',
    [...eventUserIds(loaded), ...applied.participantIds],
    applied.values.departmentId ?? row.departmentId,
  );
  return { eventId: applied.eventId, occurrenceStart: applied.occurrenceStart };
}

/**
 * Поля изменённого вхождения, которые нужно перенести в серию вместе с правкой:
 * всё, чего нет в самой правке.
 */
function explicit(values: EventValues, patch: UpdateData): Partial<UpdateData> {
  return {
    title: patch.title ?? values.title,
    location: patch.location ?? values.location,
    allDay: patch.allDay ?? values.allDay,
    color: patch.color ?? values.color,
    start: patch.start ?? values.start.toISOString(),
    end: patch.end ?? values.end.toISOString(),
    reminders: patch.reminders ?? values.reminders,
    departmentId: patch.departmentId === undefined ? values.departmentId : patch.departmentId,
    description:
      patch.description === undefined
        ? values.descriptionHtml
          ? { json: values.descriptionJson, html: values.descriptionHtml }
          : null
        : patch.description,
  };
}

// ───── Удаление ─────

export function deleteEvent(actor: UserRow, id: string, target: TargetData, req?: Request): void {
  const loaded = loadEvent(actor, id);
  assertCanEdit(loaded);
  const { row } = loaded;
  let scope: EventScope | 'all' = 'all';
  let occurrence = row.start;

  if (row.seriesId && row.originalStart) {
    scope = target.scope;
    occurrence = row.start;
    if (scope === 'single') {
      softDelete([row.id]);
    } else {
      const series = db.select().from(events).where(eq(events.id, row.seriesId)).get();
      if (series && !series.deletedAt) removeFollowing(series, row.originalStart);
      else softDelete([row.id]);
    }
  } else if (row.frequency) {
    const span = requireOccurrence(row, target.occurrenceStart);
    scope = target.scope;
    occurrence = span.start;
    if (scope === 'single') {
      db.update(events)
        .set({ exDates: [...row.exDates, span.start.getTime()], updatedAt: new Date() })
        .where(eq(events.id, row.id))
        .run();
    } else {
      removeFollowing(row, span.start);
    }
  } else {
    softDelete([row.id]);
  }

  const what =
    scope === 'single'
      ? `Отменено одно вхождение события «${row.title}»`
      : scope === 'following'
        ? `Отменены вхождения события «${row.title}» начиная с ${formatEventTime(occurrence, row.allDay)}`
        : `Удалено событие «${row.title}»`;
  audit({
    req,
    actorId: actor.id,
    action: 'delete',
    entityType: 'event',
    entityId: id,
    summary: what,
  });
  notifyEvent({
    type: 'event_cancel',
    event: { ...row, start: occurrence },
    userIds: eventUserIds(loaded),
    title: scope === 'following' ? 'Событие отменено начиная с даты' : 'Событие отменено',
    actorId: actor.id,
  });
  broadcastEvent(id, 'deleted', eventUserIds(loaded), row.departmentId);
}

/** Удаляет вхождения серии начиная с момента from (вместе с изменёнными копиями). */
function removeFollowing(series: EventRow, from: Date): void {
  softDelete(overridesFrom(series.id, from).map((item) => item.id));
  if (from.getTime() <= series.start.getTime()) softDelete([series.id]);
  else truncateSeries(series, from);
}

// ───── Ответ участника ─────

export function respondToEvent(
  actor: UserRow,
  id: string,
  response: 'accepted' | 'declined',
  req?: Request,
): void {
  const loaded = loadEvent(actor, id);
  if (!loaded.access.canRespond) throw forbidden('Ответить могут только участники события');
  const { row } = loaded;

  db.update(eventParticipants)
    .set({ response, respondedAt: new Date() })
    .where(and(eq(eventParticipants.eventId, id), eq(eventParticipants.userId, actor.id)))
    .run();

  audit({
    req,
    actorId: actor.id,
    action: 'update',
    entityType: 'event',
    entityId: id,
    summary: `Ответ на приглашение «${row.title}»: ${EVENT_RESPONSE_LABELS[response].toLowerCase()}`,
  });
  notifyEvent({
    type: 'event_response',
    event: row,
    occurrenceStart: row.frequency ? row.start : row.originalStart,
    userIds: [row.organizerId],
    title: `${fullName(actor)} ${response === 'accepted' ? 'пойдёт на событие' : 'не пойдёт на событие'}`,
    actorId: actor.id,
  });
  broadcastEvent(id, 'response', eventUserIds(loaded), row.departmentId);
}

/** Активные события с напоминаниями — для фоновой задачи. */
export function eventsWithReminders(): EventRow[] {
  return db
    .select()
    .from(events)
    .where(isNull(events.deletedAt))
    .all()
    .filter((row) => row.reminders.length > 0);
}
