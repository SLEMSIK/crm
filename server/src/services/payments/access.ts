import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  SOCKET_EVENTS,
  formatPaymentNumber,
  getPaymentTransitions,
  type PaymentChangedEvent,
  type PaymentPermissions,
} from '@crm/shared';
import { db } from '../../db';
import {
  departments,
  paymentWatchers,
  users,
  type PaymentRow,
  type UserRow,
} from '../../db/schema';
import { departmentRoom, emitToRooms, roleRoom, userRoom } from '../../realtime/io';
import { notify } from '../notify';
import { getSettings } from '../settings';

/**
 * SQL-условие видимости заявок: сотрудник — свои и те, где его упомянули;
 * менеджер — плюс заявки своего отдела; admin — все (undefined).
 */
export function paymentVisibilitySql(user: UserRow, alias = 'payment_requests'): SQL | undefined {
  if (user.role === 'admin') return undefined;
  const t = sql.raw(`"${alias}"`);
  const own = sql`(${t}.created_by_id = ${user.id} OR EXISTS (
    SELECT 1 FROM payment_watchers pw WHERE pw.payment_id = ${t}.id AND pw.user_id = ${user.id}
  ))`;
  if (user.role === 'manager' && user.departmentId) {
    return sql`(${own} OR ${t}.department_id = ${user.departmentId})`;
  }
  return own;
}

/** Руководит ли пользователь этой заявкой: admin или менеджер отдела заявки. */
export function isPaymentManager(
  user: UserRow,
  payment: Pick<PaymentRow, 'departmentId'>,
): boolean {
  if (user.role === 'admin') return true;
  return (
    user.role === 'manager' &&
    user.departmentId !== null &&
    user.departmentId === payment.departmentId
  );
}

/** Права пользователя на видимую ему заявку — единственное место, где они вычисляются. */
export function getPaymentPermissions(
  user: UserRow,
  payment: Pick<PaymentRow, 'status' | 'createdById' | 'departmentId'>,
): PaymentPermissions {
  const isCreator = payment.createdById === user.id;
  const managerial = isPaymentManager(user, payment);
  const editableByCreator = payment.status === 'approval' || payment.status === 'rejected';
  return {
    canEdit: managerial || (isCreator && editableByCreator),
    canDelete: user.role === 'admin' || (isCreator && editableByCreator),
    canAddDocs: managerial || isCreator,
    canComment: true,
    transitions: getPaymentTransitions(payment.status, {
      // Менеджер чужого отдела (например, упомянутый) действует как обычный сотрудник.
      role: managerial ? user.role : 'employee',
      isCreator,
    }),
  };
}

export function watcherIds(paymentId: string): string[] {
  return db
    .select({ userId: paymentWatchers.userId })
    .from(paymentWatchers)
    .where(eq(paymentWatchers.paymentId, paymentId))
    .all()
    .map((row) => row.userId);
}

export function broadcastPayment(
  payment: Pick<PaymentRow, 'id' | 'createdById' | 'departmentId'>,
  kind: PaymentChangedEvent['kind'],
): void {
  const rooms = [...new Set([payment.createdById, ...watcherIds(payment.id)])].map(userRoom);
  if (payment.departmentId) rooms.push(departmentRoom(payment.departmentId));
  rooms.push(roleRoom('admin'));
  const payload: PaymentChangedEvent = { id: payment.id, kind };
  emitToRooms(rooms, SOCKET_EVENTS.paymentChanged, payload);
  // Заявки, ждущие действия, входят в счётчик сайдбара.
  emitToRooms(rooms, SOCKET_EVENTS.countersChanged, {});
}

export type PaymentNotificationType =
  | 'payment_new'
  | 'payment_to_pay'
  | 'payment_approved'
  | 'payment_rejected'
  | 'payment_done'
  | 'payment_returned'
  | 'payment_mention'
  | 'payment_comment'
  | 'payment_due_soon'
  | 'payment_overdue';

export function notifyPayment(input: {
  type: PaymentNotificationType;
  payment: { id: string };
  userIds: string[];
  title: string;
  body: string;
  actorId: string | null;
  groupTitle?: (count: number) => string;
}): void {
  notify({
    userIds: input.userIds,
    type: input.type,
    title: input.title,
    body: input.body,
    link: `/payments?request=${input.payment.id}`,
    entityType: 'payment',
    entityId: input.payment.id,
    groupTitle: input.groupTitle,
    actorId: input.actorId,
  });
}

export function adminIds(): string[] {
  return db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.status, 'active')))
    .all()
    .map((row) => row.id);
}

/** Кто утверждает заявки отдела: его руководитель, а если он не назначен — менеджеры отдела. */
export function approverIds(departmentId: string | null): string[] {
  if (!departmentId) return [];
  const department = db.select().from(departments).where(eq(departments.id, departmentId)).get();
  if (department?.headId) return [department.headId];
  return db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.departmentId, departmentId),
        eq(users.role, 'manager'),
        eq(users.status, 'active'),
      ),
    )
    .all()
    .map((row) => row.id);
}

/** Получатели уведомления о новой заявке — по настройкам системы. */
export function newRequestRecipientIds(departmentId: string | null): string[] {
  const { departmentHead, admins, userIds } = getSettings().payments.newRequestRecipients;
  return [
    ...(departmentHead ? approverIds(departmentId) : []),
    ...(admins ? adminIds() : []),
    ...activeUserIds(userIds),
  ];
}

export function activeUserIds(ids: string[]): string[] {
  if (ids.length === 0) return [];
  return db
    .select({ id: users.id })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.status, 'active')))
    .all()
    .map((row) => row.id);
}

/** Строка для поиска заявки: номер, контрагент, ИНН и комментарий в нижнем регистре. */
export function buildPaymentSearch(
  seq: number,
  name: string,
  inn: string,
  comment: string,
): string {
  return `${formatPaymentNumber(seq)} ${name} ${inn} ${comment}`.toLowerCase().slice(0, 10_000);
}
