import ExcelJS from 'exceljs';
import {
  PAYMENT_STATUS_LABELS,
  VAT_MODE_LABELS,
  fullName,
  moscowParts,
  type PaymentListQuery,
} from '@crm/shared';
import type { UserRow } from '../../db/schema';
import { listPaymentsForExport } from './read';

const pad = (value: number) => String(value).padStart(2, '0');

function showDate(value: string | null, withTime = false): string {
  if (!value) return '';
  const parts = moscowParts(new Date(value));
  const date = `${pad(parts.day)}.${pad(parts.month)}.${parts.year}`;
  return withTime ? `${date} ${pad(parts.hours)}:${pad(parts.minutes)}` : date;
}

/** Текущая выборка заявок в виде книги Excel. */
export async function exportPayments(user: UserRow, query: PaymentListQuery): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Заявки на оплату');
  sheet.columns = [
    { header: 'Номер', key: 'number', width: 12 },
    { header: 'Создана', key: 'createdAt', width: 18 },
    { header: 'Кем создана', key: 'createdBy', width: 28 },
    { header: 'Отдел', key: 'department', width: 22 },
    { header: 'Контрагент', key: 'counterparty', width: 36 },
    { header: 'ИНН', key: 'inn', width: 14 },
    { header: 'Сумма', key: 'amount', width: 16 },
    { header: 'Валюта', key: 'currency', width: 9 },
    { header: 'НДС', key: 'vat', width: 18 },
    { header: 'Сумма НДС', key: 'vatAmount', width: 14 },
    { header: 'Итого', key: 'total', width: 16 },
    { header: 'Желаемая дата оплаты', key: 'desired', width: 16 },
    { header: 'Оплатить', key: 'payBefore', width: 14 },
    { header: 'Статус', key: 'status', width: 28 },
    { header: 'Кем передвинут', key: 'movedBy', width: 28 },
    { header: 'Когда передвинут', key: 'movedAt', width: 18 },
    { header: 'Закрывающие документы', key: 'docs', width: 14 },
    { header: 'Комментарий', key: 'comment', width: 50 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (const item of listPaymentsForExport(user, query)) {
    sheet.addRow({
      number: item.number,
      createdAt: showDate(item.createdAt, true),
      createdBy: fullName(item.createdBy),
      department: item.departmentName ?? '',
      counterparty: item.counterpartyName,
      inn: item.counterparty?.inn ?? '',
      amount: item.amount,
      currency: item.currency,
      vat:
        item.vatMode === 'none'
          ? VAT_MODE_LABELS.none
          : `${VAT_MODE_LABELS[item.vatMode]} ${item.vatRate}%`,
      vatAmount: item.vatAmount,
      total: item.total,
      desired: showDate(item.desiredPaymentDate),
      payBefore: showDate(item.payBefore),
      status: PAYMENT_STATUS_LABELS[item.status],
      movedBy: item.lastMovedBy ? fullName(item.lastMovedBy) : '',
      movedAt: showDate(item.lastMovedAt, true),
      docs: item.closingDocsCount,
      comment: item.comment,
    });
  }
  for (const key of ['amount', 'vatAmount', 'total']) {
    sheet.getColumn(key).numFmt = '#,##0.00';
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
