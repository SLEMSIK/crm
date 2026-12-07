import { and, eq, inArray, lt } from 'drizzle-orm';
import { DAY_MS, EVENT_REMINDER_LABELS, expandEvent } from '@crm/shared';
import { getSettings } from '../settings';
import { db } from '../../db';
import { eventParticipants, eventReminderLog } from '../../db/schema';
import { seriesShape } from './read';
import { eventsWithReminders, formatEventTime, notifyEvent } from './write';

const MINUTE_MS = 60_000;
/** Опоздавшие напоминания (сервер был выключен, событие создано впритык) не отправляем. */
const LATE_TOLERANCE_MS = 5 * MINUTE_MS;

/** Отправляет напоминания о событиях, для которых подошло время. Вызывается cron раз в минуту. */
export function runEventReminders(now = new Date()): number {
  let sent = 0;
  for (const event of eventsWithReminders()) {
    const horizon = new Date(now.getTime() + Math.max(...event.reminders) * MINUTE_MS + MINUTE_MS);
    const upcoming = expandEvent(
      seriesShape(event),
      now,
      horizon,
      undefined,
      getSettings().tasks.workDays,
    ).filter((span) => span.start.getTime() > now.getTime());

    for (const span of upcoming) {
      for (const minutes of event.reminders) {
        const fireAt = span.start.getTime() - minutes * MINUTE_MS;
        const late = now.getTime() - fireAt;
        if (late < 0 || late > LATE_TOLERANCE_MS) continue;

        const claimed = db
          .insert(eventReminderLog)
          .values({ eventId: event.id, occurrenceAt: span.start, minutes, sentAt: now })
          .onConflictDoNothing()
          .returning()
          .all();
        if (claimed.length === 0) continue;

        const going = db
          .select({ userId: eventParticipants.userId })
          .from(eventParticipants)
          .where(
            and(
              eq(eventParticipants.eventId, event.id),
              inArray(eventParticipants.response, ['pending', 'accepted']),
            ),
          )
          .all();
        notifyEvent({
          type: 'event_reminder',
          event: { ...event, start: span.start },
          occurrenceStart: event.frequency ? span.start : event.originalStart,
          userIds: [event.organizerId, ...going.map((row) => row.userId)],
          title: `Напоминание: ${EVENT_REMINDER_LABELS[minutes].toLowerCase()} до события`,
          body: `${event.title} — ${formatEventTime(span.start, event.allDay)}`,
          actorId: null,
        });
        sent += 1;
      }
    }
  }
  return sent;
}

/** Журнал отправленных напоминаний нужен только до начала события. */
export function purgeReminderLog(now = new Date()): void {
  db.delete(eventReminderLog)
    .where(lt(eventReminderLog.occurrenceAt, new Date(now.getTime() - 7 * DAY_MS)))
    .run();
}
