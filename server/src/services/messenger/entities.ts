import {
  PAYMENT_STATUS_LABELS,
  TASK_STATUS_LABELS,
  formatMoney,
  formatPaymentNumber,
  fromMinor,
  type EntityPreview,
} from '@crm/shared';
import type { UserRow } from '../../db/schema';
import { getCounterparty } from '../counterparties';
import { loadPayment } from '../payments/read';
import { loadTask } from '../tasks/read';

/**
 * Мини-карточка задачи, заявки или контрагента для ссылки в сообщении.
 * Права проверяют сами модули: без доступа запрос завершится ошибкой, и карточки не будет.
 */
export function getEntityPreview(
  user: UserRow,
  type: EntityPreview['type'],
  id: string,
): EntityPreview {
  if (type === 'task') {
    const { row } = loadTask(user, id);
    return {
      type,
      id,
      title: row.title,
      status: TASK_STATUS_LABELS[row.status],
      subtitle: 'Задача',
    };
  }
  if (type === 'payment') {
    const { row } = loadPayment(user, id);
    return {
      type,
      id,
      title: `${formatPaymentNumber(row.seq)} · ${formatMoney(fromMinor(row.total), row.currency)}`,
      status: PAYMENT_STATUS_LABELS[row.status],
      subtitle: 'Оплата счетов',
    };
  }
  const counterparty = getCounterparty(user, id);
  return {
    type,
    id,
    title: counterparty.name,
    status: counterparty.archived ? 'В архиве' : 'Активен',
    subtitle: counterparty.inn ? `ИНН ${counterparty.inn}` : 'Контрагент',
  };
}
