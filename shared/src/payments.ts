import { z } from 'zod';
import type { Role } from './constants';
import { idSchema, paginationSchema } from './schemas';
import { richTextSchema } from './tasks';
import type { FileDto, IsoDate, UserBrief } from './types';

// ───── Контрагенты: справочники ─────

export const COUNTERPARTY_TYPES = ['legal', 'ip', 'person'] as const;
export type CounterpartyType = (typeof COUNTERPARTY_TYPES)[number];
export const COUNTERPARTY_TYPE_LABELS: Record<CounterpartyType, string> = {
  legal: 'Юрлицо',
  ip: 'ИП',
  person: 'Физлицо',
};

const INN_10 = [2, 4, 10, 3, 5, 9, 4, 6, 8];
const INN_12_A = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
const INN_12_B = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];

const innChecksum = (digits: number[], weights: number[]) =>
  (weights.reduce((sum, weight, index) => sum + weight * (digits[index] ?? 0), 0) % 11) % 10;

/** Проверка контрольной суммы ИНН: 10 цифр — юрлицо, 12 — ИП и физлицо. */
export function isValidInn(value: string): boolean {
  if (!/^\d{10}$|^\d{12}$/.test(value)) return false;
  const digits = [...value].map(Number);
  if (digits.length === 10) return innChecksum(digits, INN_10) === digits[9];
  return (
    innChecksum(digits, INN_12_A) === digits[10] && innChecksum(digits, INN_12_B) === digits[11]
  );
}

/** Сообщение об ошибке ИНН для типа контрагента или null, если всё в порядке. */
export function innError(inn: string, type: CounterpartyType): string | null {
  if (!inn) return null;
  const expected = type === 'legal' ? 10 : 12;
  if (!/^\d+$/.test(inn)) return 'ИНН состоит только из цифр';
  if (inn.length !== expected) return `ИНН ${COUNTERPARTY_TYPE_LABELS[type]} — ${expected} цифр`;
  return isValidInn(inn) ? null : 'Неверная контрольная сумма ИНН';
}

// ───── Контрагенты: схемы ─────

const text = (max: number) => z.string().trim().max(max, `Не длиннее ${max} символов`).default('');
const digits = (length: number, label: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^(\\d{${length}})?$`), `${label} — ${length} цифр`)
    .default('');

const counterpartyFields = {
  name: z.string().trim().min(1, 'Укажите название').max(300, 'Не длиннее 300 символов'),
  type: z.enum(COUNTERPARTY_TYPES).default('legal'),
  inn: z.string().trim().max(12).default(''),
  kpp: digits(9, 'КПП'),
  ogrn: z
    .string()
    .trim()
    .regex(/^(\d{13}|\d{15})?$/, 'ОГРН — 13 цифр, ОГРНИП — 15')
    .default(''),
  address: text(500),
  contactPerson: text(200),
  phone: text(50),
  email: z
    .union([z.literal(''), z.string().trim().email('Некорректный email').max(254)])
    .default(''),
  bik: digits(9, 'БИК'),
  bankName: text(300),
  account: digits(20, 'Расчётный счёт'),
  corrAccount: digits(20, 'Корр. счёт'),
  comment: text(2000),
};

const checkInn = (value: { inn?: string; type?: CounterpartyType }, ctx: z.RefinementCtx): void => {
  if (value.inn === undefined || value.type === undefined) return;
  const message = innError(value.inn, value.type);
  if (message) ctx.addIssue({ code: 'custom', path: ['inn'], message });
};

export const counterpartySchema = z.object(counterpartyFields).superRefine(checkInn);
export type CounterpartyInput = z.input<typeof counterpartySchema>;

/** Правка контрагента: присылаются все поля формы. */
export const counterpartyUpdateSchema = counterpartySchema;

export const counterpartyArchiveSchema = z.object({ archived: z.boolean() });

export const COUNTERPARTY_SORT_FIELDS = ['name', 'inn', 'type', 'createdAt'] as const;
export type CounterpartySortField = (typeof COUNTERPARTY_SORT_FIELDS)[number];

const flag = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => value === 'true');

export const counterpartyListQuerySchema = paginationSchema.extend({
  /** true — показывать и архивных. */
  archived: flag,
  sort: z.enum(COUNTERPARTY_SORT_FIELDS).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export interface CounterpartyListParams {
  page?: number;
  limit?: number;
  search?: string;
  archived?: 'true';
  sort?: CounterpartySortField;
  order?: 'asc' | 'desc';
}

// ───── Заявки на оплату: справочники ─────

export const PAYMENT_STATUSES = ['approval', 'payment', 'done', 'rejected'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  approval: 'Утверждение руководителем',
  payment: 'На оплате',
  done: 'Завершить процесс',
  rejected: 'Отклонено',
};
/** Колонки канбана слева направо. */
export const PAYMENT_BOARD_STATUSES = ['approval', 'payment', 'done'] as const;

export const CURRENCIES = ['RUB', 'USD', 'EUR', 'CNY'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const CURRENCY_SYMBOLS: Record<Currency, string> = {
  RUB: '₽',
  USD: '$',
  EUR: '€',
  CNY: '¥',
};

export const VAT_MODES = ['none', 'included', 'on_top'] as const;
export type VatMode = (typeof VAT_MODES)[number];
export const VAT_MODE_LABELS: Record<VatMode, string> = {
  none: 'Без НДС',
  included: 'НДС включён',
  on_top: 'НДС сверху',
};
/** Ставки по умолчанию; действующий список — в настройках системы. */
export const VAT_RATES = [0, 10, 20] as const;
export type VatRate = number;

export const CLOSING_DOC_TYPES = ['act', 'invoice_facture', 'upd', 'other'] as const;
export type ClosingDocType = (typeof CLOSING_DOC_TYPES)[number];
export const CLOSING_DOC_TYPE_LABELS: Record<ClosingDocType, string> = {
  act: 'Акт',
  invoice_facture: 'Счёт-фактура',
  upd: 'УПД',
  other: 'Другой',
};

/** Фильтр по дате «Оплатить». */
export const PAY_BEFORE_FILTERS = ['overdue', 'today', 'week'] as const;
export type PayBeforeFilter = (typeof PAY_BEFORE_FILTERS)[number];
export const PAY_BEFORE_FILTER_LABELS: Record<PayBeforeFilter, string> = {
  overdue: 'Просрочено',
  today: 'Сегодня',
  week: 'На неделе',
};

export function formatPaymentNumber(seq: number): string {
  return `СЧ-${String(seq).padStart(6, '0')}`;
}

// ───── Деньги ─────

/** Рубли (или другая валюта) → копейки. */
export const toMinor = (amount: number) => Math.round(amount * 100);
export const fromMinor = (minor: number) => minor / 100;

/** Сумма НДС и итог к оплате, всё в копейках. */
export function computeVat(
  amountMinor: number,
  mode: VatMode,
  rate: VatRate,
): { vat: number; total: number } {
  if (mode === 'none' || rate === 0) return { vat: 0, total: amountMinor };
  if (mode === 'included') {
    return { vat: Math.round((amountMinor * rate) / (100 + rate)), total: amountMinor };
  }
  const vat = Math.round((amountMinor * rate) / 100);
  return { vat, total: amountMinor + vat };
}

/** «1 234 567,89 ₽» */
export function formatMoney(amount: number, currency: Currency): string {
  const [whole = '0', fraction = '00'] = Math.abs(amount).toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${amount < 0 ? '−' : ''}${grouped},${fraction} ${CURRENCY_SYMBOLS[currency]}`;
}

// ───── Переходы и права ─────

export type PaymentAction = 'approve' | 'reject' | 'resubmit' | 'complete' | 'return';

export interface PaymentTransition {
  to: PaymentStatus;
  action: PaymentAction;
  label: string;
  commentRequired: boolean;
}

/**
 * Переходы, доступные пользователю из текущего статуса. Единая таблица правил:
 * по ней сервер проверяет запрос, а клиент показывает кнопки и подсвечивает колонки.
 * Считается, что заявка пользователю видна (менеджер — в пределах своего отдела).
 */
export function getPaymentTransitions(
  status: PaymentStatus,
  actor: { role: Role; isCreator: boolean },
): PaymentTransition[] {
  const isAdmin = actor.role === 'admin';
  const isApprover = isAdmin || actor.role === 'manager';
  const result: PaymentTransition[] = [];
  const add = (to: PaymentStatus, action: PaymentAction, label: string, commentRequired = false) =>
    result.push({ to, action, label, commentRequired });

  switch (status) {
    case 'approval':
      if (isApprover) {
        add('payment', 'approve', 'Утвердить');
        add('rejected', 'reject', 'Отклонить', true);
      }
      break;
    case 'rejected':
      if (actor.isCreator || isAdmin) add('approval', 'resubmit', 'Отправить повторно');
      break;
    case 'payment':
      if (isAdmin) {
        add('done', 'complete', 'Завершить процесс');
        add('approval', 'return', 'Вернуть на утверждение', true);
      }
      break;
    case 'done':
      if (isAdmin) add('payment', 'return', 'Вернуть на оплату', true);
      break;
  }
  return result;
}

export interface PaymentPermissions {
  /** Менять поля заявки (создатель — в approval и rejected; manager и admin — всегда). */
  canEdit: boolean;
  canDelete: boolean;
  /** Добавлять закрывающие документы (создатель — на любом этапе). */
  canAddDocs: boolean;
  canComment: boolean;
  transitions: PaymentTransition[];
}

// ───── Заявки: схемы ─────

const isoDateSchema = z.string().datetime({ offset: true, message: 'Некорректная дата' });

const amountSchema = z
  .number({ invalid_type_error: 'Укажите сумму' })
  .positive('Сумма должна быть больше нуля')
  .max(1_000_000_000_000, 'Слишком большая сумма')
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    'Не больше двух знаков после запятой',
  );

const vatRateSchema = z.number().min(0).max(100);

const closingDocSchema = z.object({
  fileId: idSchema,
  docType: z.enum(CLOSING_DOC_TYPES).default('other'),
});

const paymentFields = {
  /** Контрагент из справочника … */
  counterpartyId: idSchema.nullable().default(null),
  /** … или свободным текстом. Должно быть заполнено одно из двух. */
  counterpartyName: z.string().trim().max(300, 'Не длиннее 300 символов').default(''),
  /** Желаемая дата оплаты (дата без времени, Москва). */
  desiredPaymentDate: isoDateSchema.nullable().default(null),
  /** «Оплатить»: дата, когда оплата точно должна быть проведена. */
  payBefore: isoDateSchema.nullable().default(null),
  amount: amountSchema,
  currency: z.enum(CURRENCIES).default('RUB'),
  vatMode: z.enum(VAT_MODES).default('none'),
  vatRate: vatRateSchema.default(20),
  comment: z.string().trim().max(5000, 'Не длиннее 5000 символов').default(''),
};

const checkCounterparty = (
  value: { counterpartyId?: string | null; counterpartyName?: string },
  ctx: z.RefinementCtx,
): void => {
  if (!value.counterpartyId && !value.counterpartyName) {
    ctx.addIssue({ code: 'custom', path: ['counterpartyId'], message: 'Укажите контрагента' });
  }
};

export const createPaymentSchema = z
  .object({
    ...paymentFields,
    /** Скан счёта — уже загруженный файл (POST /files). Обязателен. */
    invoiceFileId: idSchema,
    closingDocs: z.array(closingDocSchema).max(30).default([]),
  })
  .superRefine(checkCounterparty);
export type CreatePaymentInput = z.input<typeof createPaymentSchema>;

/** Правка заявки: только присланные поля. */
export const updatePaymentSchema = z.object({
  counterpartyId: idSchema.nullable().optional(),
  counterpartyName: z.string().trim().max(300, 'Не длиннее 300 символов').optional(),
  desiredPaymentDate: isoDateSchema.nullable().optional(),
  payBefore: isoDateSchema.nullable().optional(),
  amount: amountSchema.optional(),
  currency: z.enum(CURRENCIES).optional(),
  vatMode: z.enum(VAT_MODES).optional(),
  vatRate: vatRateSchema.optional(),
  comment: z.string().trim().max(5000, 'Не длиннее 5000 символов').optional(),
  /** Заменить скан счёта другим загруженным файлом. */
  invoiceFileId: idSchema.optional(),
});
export type UpdatePaymentInput = z.input<typeof updatePaymentSchema>;

export const paymentStatusChangeSchema = z.object({
  to: z.enum(PAYMENT_STATUSES),
  comment: z.string().trim().max(2000, 'Не длиннее 2000 символов').default(''),
  /** Руководитель может скорректировать дату «Оплатить» при утверждении. */
  payBefore: isoDateSchema.nullable().optional(),
});
export type PaymentStatusChangeInput = z.input<typeof paymentStatusChangeSchema>;

export const closingDocCreateSchema = closingDocSchema;
export const closingDocUpdateSchema = z.object({ docType: z.enum(CLOSING_DOC_TYPES) });

export const paymentCommentCreateSchema = z.object({
  body: richTextSchema,
  parentId: idSchema.nullable().optional(),
});
export type PaymentCommentCreateInput = z.input<typeof paymentCommentCreateSchema>;

export const PAYMENT_SORT_FIELDS = [
  'number',
  'createdAt',
  'counterparty',
  'total',
  'payBefore',
  'status',
  'lastMovedAt',
] as const;
export type PaymentSortField = (typeof PAYMENT_SORT_FIELDS)[number];

export const paymentListQuerySchema = paginationSchema.extend({
  /** Статусы через запятую. По умолчанию — все. */
  status: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').filter(Boolean) : []))
    .pipe(z.array(z.enum(PAYMENT_STATUSES))),
  counterpartyId: idSchema.optional(),
  createdById: idSchema.optional(),
  departmentId: idSchema.optional(),
  createdFrom: isoDateSchema.optional(),
  createdTo: isoDateSchema.optional(),
  /** Итоговая сумма от и до, в единицах валюты. */
  amountFrom: z.coerce.number().min(0).optional(),
  amountTo: z.coerce.number().min(0).optional(),
  payBefore: z.enum(PAY_BEFORE_FILTERS).optional(),
  sort: z.enum(PAYMENT_SORT_FIELDS).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;

/** Параметры списка заявок в том виде, как их шлёт клиент. */
export interface PaymentListParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  counterpartyId?: string;
  createdById?: string;
  departmentId?: string;
  createdFrom?: string;
  createdTo?: string;
  amountFrom?: number;
  amountTo?: number;
  payBefore?: PayBeforeFilter;
  sort?: PaymentSortField;
  order?: 'asc' | 'desc';
}

// ───── Ответы API ─────

export type CurrencyTotals = Partial<Record<Currency, number>>;

export interface CounterpartyBrief {
  id: string;
  name: string;
  inn: string;
  archived: boolean;
}

export interface CounterpartyDto extends CounterpartyBrief {
  type: CounterpartyType;
  kpp: string;
  ogrn: string;
  address: string;
  contactPerson: string;
  phone: string;
  email: string;
  bik: string;
  bankName: string;
  account: string;
  corrAccount: string;
  comment: string;
  createdBy: UserBrief | null;
  createdAt: IsoDate;
  /** Заявки, видимые текущему пользователю. */
  paymentsCount: number;
  /** Сумма завершённых (оплаченных) заявок по валютам. */
  paidTotals: CurrencyTotals;
  canArchive: boolean;
  canDelete: boolean;
}

export interface CounterpartyDetail extends CounterpartyDto {
  /** Количество и суммы заявок по статусам. */
  stats: Record<PaymentStatus, { count: number; totals: CurrencyTotals }>;
}

export interface PaymentListItem {
  id: string;
  number: string;
  createdAt: IsoDate;
  createdBy: UserBrief;
  /** Контрагент из справочника; null — введён свободным текстом. */
  counterparty: CounterpartyBrief | null;
  /** Название для показа: из справочника или свободный текст. */
  counterpartyName: string;
  desiredPaymentDate: IsoDate | null;
  payBefore: IsoDate | null;
  amount: number;
  currency: Currency;
  vatMode: VatMode;
  vatRate: VatRate;
  vatAmount: number;
  /** Итог к оплате. */
  total: number;
  status: PaymentStatus;
  lastMovedBy: UserBrief | null;
  lastMovedAt: IsoDate | null;
  departmentId: string | null;
  departmentName: string | null;
  comment: string;
  hasInvoice: boolean;
  closingDocsCount: number;
  commentsCount: number;
  permissions: PaymentPermissions;
}

export interface PaymentDocDto {
  file: FileDto;
  docType: ClosingDocType;
  addedBy: UserBrief | null;
  canRemove: boolean;
}

export interface PaymentDetail extends PaymentListItem {
  invoiceScan: FileDto | null;
  closingDocs: PaymentDocDto[];
  /** Причина последнего отклонения — показывается создателю в отклонённой заявке. */
  rejectionReason: string | null;
}

/** Запись хронологии: перемещение между статусами или изменение полей. */
export interface PaymentHistoryEntry {
  id: string;
  kind: 'status' | 'change';
  actor: UserBrief | null;
  at: IsoDate;
  /** Для kind = status. from = null — создание заявки. */
  from: PaymentStatus | null;
  to: PaymentStatus | null;
  comment: string;
  /** Для kind = change. */
  summary: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
}

export type PaymentBoardSummary = Record<PaymentStatus, { count: number; totals: CurrencyTotals }>;

export interface PaymentChangedEvent {
  id: string;
  kind: 'created' | 'updated' | 'moved' | 'deleted' | 'comment';
}
