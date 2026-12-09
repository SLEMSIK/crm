import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  CalendarClock,
  Check,
  FolderKanban,
  MapPin,
  Pencil,
  Repeat,
  Trash2,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import {
  EVENT_REMINDER_LABELS,
  EVENT_RESPONSE_LABELS,
  fullName,
  type EventDetail,
  type EventResponse,
  type EventScope,
} from '@crm/shared';
import { calendarApi, calendarKeys } from '@/api/calendar';
import { Avatar } from '@/components/ui/avatar';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { RichTextView } from '@/features/editor';
import { getErrorMessage } from '@/lib/errors';
import { describeRecurrence, formatEventRange } from './cal-utils';
import { ScopeDialog } from './scope-dialog';

export interface EventTargetRef {
  id: string;
  occurrenceStart: string | null;
}

interface EventCardModalProps {
  target: EventTargetRef;
  onClose: () => void;
  /** Открыть форму правки (для регулярного — с уже выбранной областью). */
  onEdit: (event: EventDetail, scope: EventScope) => void;
}

const RESPONSE_VARIANT: Record<EventResponse, BadgeVariant> = {
  pending: 'neutral',
  accepted: 'success',
  declined: 'danger',
};

function Row({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Карточка события: просмотр, ответ участника, для организатора — правка и удаление. */
export function EventCardModal({ target, onClose, onEdit }: EventCardModalProps) {
  const queryClient = useQueryClient();
  const [ask, setAsk] = useState<'edit' | 'delete' | null>(null);
  const queryKey = calendarKeys.event(target.id, target.occurrenceStart);

  const query = useQuery({
    queryKey,
    queryFn: () => calendarApi.event(target.id, target.occurrenceStart),
  });
  const event = query.data;

  const respond = useMutation({
    mutationFn: (response: 'accepted' | 'declined') => calendarApi.respond(target.id, { response }),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, { ...updated, ...occurrenceOf(event) });
      void queryClient.invalidateQueries({ queryKey: calendarKeys.eventsAll });
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Не удалось сохранить ответ')),
  });

  const remove = useMutation({
    mutationFn: (scope: EventScope) =>
      calendarApi.remove(target.id, { scope, occurrenceStart: event?.occurrenceStart }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: calendarKeys.eventsAll });
      toast.success('Событие удалено');
      onClose();
    },
    onError: (error: unknown) => {
      setAsk(null);
      toast.error(getErrorMessage(error, 'Не удалось удалить событие'));
    },
  });

  const startEdit = () => {
    if (!event) return;
    if (event.recurring) setAsk('edit');
    else onEdit(event, 'following');
  };

  return (
    <>
      <Modal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={event?.title ?? 'Событие'}
        size="md"
        footer={
          event && (event.canRespond || event.canEdit) ? (
            <div className="flex w-full flex-wrap items-center gap-2">
              {event.canEdit && (
                <>
                  <Button variant="danger" size="sm" onClick={() => setAsk('delete')}>
                    <Trash2 aria-hidden />
                    Удалить
                  </Button>
                  <Button variant="secondary" size="sm" onClick={startEdit}>
                    <Pencil aria-hidden />
                    Изменить
                  </Button>
                </>
              )}
              {event.canRespond && (
                <div className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant={event.myResponse === 'declined' ? 'danger' : 'secondary'}
                    aria-pressed={event.myResponse === 'declined'}
                    disabled={respond.isPending}
                    onClick={() => respond.mutate('declined')}
                  >
                    <X aria-hidden />
                    Не пойду
                  </Button>
                  <Button
                    size="sm"
                    variant={event.myResponse === 'accepted' ? 'primary' : 'secondary'}
                    aria-pressed={event.myResponse === 'accepted'}
                    disabled={respond.isPending}
                    onClick={() => respond.mutate('accepted')}
                  >
                    <Check aria-hidden />
                    Пойду
                  </Button>
                </div>
              )}
            </div>
          ) : undefined
        }
      >
        {query.isPending && (
          <div className="flex flex-col gap-3" aria-busy>
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}
        {query.isError && (
          <EmptyState
            icon={CalendarClock}
            title="Событие недоступно"
            description={getErrorMessage(
              query.error,
              'Возможно, оно удалено или у вас нет доступа',
            )}
          />
        )}
        {event && (
          <div className="flex flex-col gap-3.5">
            <Row icon={CalendarClock}>
              <span className="flex flex-wrap items-center gap-2">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: `rgb(var(--event-${event.color}))` }}
                  aria-hidden
                />
                <span className="font-medium">
                  {formatEventRange(event.start, event.end, event.allDay)}
                </span>
              </span>
            </Row>
            {event.recurring && (
              <Row icon={Repeat}>
                {event.recurrence
                  ? describeRecurrence(event.recurrence)
                  : 'Изменённое событие регулярной серии'}
              </Row>
            )}
            {event.location && <Row icon={MapPin}>{event.location}</Row>}
            {event.project && (
              <Row icon={FolderKanban}>
                Проект{' '}
                <Link
                  to={`/messenger/${event.project.chatId}`}
                  className="text-accent-text hover:underline"
                  onClick={onClose}
                >
                  «{event.project.name}»
                </Link>
              </Row>
            )}
            {event.departmentName && (
              <Row icon={Building2}>Событие отдела «{event.departmentName}»</Row>
            )}
            {event.reminders.length > 0 && (
              <Row icon={Bell}>
                {event.reminders.map((reminder) => EVENT_REMINDER_LABELS[reminder]).join(', ')}
              </Row>
            )}

            <Row icon={Users}>
              <ul className="flex flex-col gap-2">
                <li className="flex items-center gap-2.5">
                  <Avatar user={event.organizer} size="sm" />
                  <span className="min-w-0 flex-1 truncate">{fullName(event.organizer)}</span>
                  <Badge variant="accent">Организатор</Badge>
                </li>
                {event.participants.map((participant) => (
                  <li key={participant.user.id} className="flex items-center gap-2.5">
                    <Avatar user={participant.user} size="sm" />
                    <span className="min-w-0 flex-1 truncate">{fullName(participant.user)}</span>
                    <Badge variant={RESPONSE_VARIANT[participant.response]}>
                      {EVENT_RESPONSE_LABELS[participant.response]}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Row>

            {event.description && (
              <div className="border-t pt-3.5">
                <RichTextView value={event.description} />
              </div>
            )}
          </div>
        )}
      </Modal>

      {event && (
        <>
          <ScopeDialog
            open={ask === 'edit'}
            title="Изменить событие"
            onCancel={() => setAsk(null)}
            onSelect={(scope) => {
              setAsk(null);
              onEdit(event, scope);
            }}
          />
          <ScopeDialog
            open={ask === 'delete' && event.recurring}
            title="Удалить событие"
            destructive
            loading={remove.isPending}
            onCancel={() => setAsk(null)}
            onSelect={(scope) => remove.mutate(scope)}
          />
          <ConfirmDialog
            open={ask === 'delete' && !event.recurring}
            onOpenChange={(open) => {
              if (!open) setAsk(null);
            }}
            title="Удалить событие?"
            description={`«${event.title}» будет удалено, участники получат уведомление.`}
            confirmLabel="Удалить"
            destructive
            loading={remove.isPending}
            onConfirm={() => remove.mutate('following')}
          />
        </>
      )}
    </>
  );
}

/** Ответ действует на всю серию — время показанного вхождения оставляем прежним. */
function occurrenceOf(event: EventDetail | undefined) {
  if (!event) return {};
  return {
    key: event.key,
    start: event.start,
    end: event.end,
    occurrenceStart: event.occurrenceStart,
  };
}
