import type {
  ClosingDocType,
  CommentDto,
  CounterpartyDetail,
  CounterpartyDto,
  CounterpartyInput,
  CounterpartyListParams,
  CreatePaymentInput,
  Paginated,
  PaymentBoardSummary,
  PaymentCommentCreateInput,
  PaymentDetail,
  PaymentHistoryEntry,
  PaymentListItem,
  PaymentListParams,
  PaymentStatusChangeInput,
  RichTextInput,
  UpdatePaymentInput,
} from '@crm/shared';
import { del, get, http, patch, post } from '@/lib/http';

/** Убирает пустые значения из параметров запроса. */
function clean(params: object): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number') result[key] = value;
    else if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const counterpartiesApi = {
  list: (params: CounterpartyListParams) =>
    get<Paginated<CounterpartyDto>>('/counterparties', { params: clean(params) }),
  /** Контрагент с таким ИНН или null — для предупреждения о дубле. */
  byInn: (inn: string) =>
    get<CounterpartyDto | null>(`/counterparties/by-inn/${encodeURIComponent(inn)}`),
  get: (id: string) => get<CounterpartyDetail>(`/counterparties/${id}`),
  create: (input: CounterpartyInput) => post<CounterpartyDto>('/counterparties', input),
  update: (id: string, input: CounterpartyInput) =>
    patch<CounterpartyDto>(`/counterparties/${id}`, input),
  setArchived: (id: string, archived: boolean) =>
    post<CounterpartyDto>(`/counterparties/${id}/archive`, { archived }),
  remove: (id: string) => del(`/counterparties/${id}`),
};

/** Имя файла из заголовка Content-Disposition. */
function fileNameFrom(header: unknown, fallback: string): string {
  if (typeof header !== 'string') return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return fallback;
    }
  }
  return /filename="?([^";]+)"?/i.exec(header)?.[1] ?? fallback;
}

export const paymentsApi = {
  list: (params: PaymentListParams) =>
    get<Paginated<PaymentListItem>>('/payments', { params: clean(params) }),
  /** Количество и суммы по статусам с учётом фильтров (status в params игнорируется). */
  summary: (params: PaymentListParams) =>
    get<PaymentBoardSummary>('/payments/summary', { params: clean(params) }),
  /** Выгрузка списка в Excel с текущими фильтрами. */
  exportXlsx: async (params: PaymentListParams): Promise<{ blob: Blob; fileName: string }> => {
    const response = await http.get<Blob>('/payments/export', {
      params: clean(params),
      responseType: 'blob',
    });
    return {
      blob: response.data,
      fileName: fileNameFrom(response.headers['content-disposition'], 'Заявки на оплату.xlsx'),
    };
  },
  get: (id: string) => get<PaymentDetail>(`/payments/${id}`),
  create: (input: CreatePaymentInput) => post<PaymentDetail>('/payments', input),
  update: (id: string, input: UpdatePaymentInput) => patch<PaymentDetail>(`/payments/${id}`, input),
  remove: (id: string) => del(`/payments/${id}`),
  setStatus: (id: string, input: PaymentStatusChangeInput) =>
    post<PaymentDetail>(`/payments/${id}/status`, input),

  // Закрывающие документы: файл сначала загружается через POST /files.
  addClosingDoc: (id: string, fileId: string, docType: ClosingDocType) =>
    post<PaymentDetail>(`/payments/${id}/closing-docs`, { fileId, docType }),
  updateClosingDoc: (id: string, fileId: string, docType: ClosingDocType) =>
    patch<PaymentDetail>(`/payments/${id}/closing-docs/${fileId}`, { docType }),
  removeClosingDoc: (id: string, fileId: string) =>
    post<PaymentDetail>(`/payments/${id}/closing-docs/${fileId}/delete`),

  history: (id: string) => get<PaymentHistoryEntry[]>(`/payments/${id}/history`),
};

export const paymentCommentsApi = {
  list: (paymentId: string) => get<CommentDto[]>(`/payments/${paymentId}/comments`),
  create: (paymentId: string, input: PaymentCommentCreateInput) =>
    post<CommentDto>(`/payments/${paymentId}/comments`, input),
  update: (commentId: string, body: RichTextInput) =>
    patch<CommentDto>(`/payments/comments/${commentId}`, { body }),
  remove: (commentId: string) => del(`/payments/comments/${commentId}`),
};

/** Всё, что зависит от заявок, начинается с 'payments' — событие payment:changed сбрасывает префикс. */
export const paymentKeys = {
  all: ['payments'] as const,
  list: (params: unknown) => ['payments', 'list', params] as const,
  summary: (params: unknown) => ['payments', 'summary', params] as const,
  detail: (id: string) => ['payments', 'detail', id] as const,
  comments: (id: string) => ['payments', 'detail', id, 'comments'] as const,
  history: (id: string) => ['payments', 'detail', id, 'history'] as const,
};

export const counterpartyKeys = {
  all: ['counterparties'] as const,
  list: (params: unknown) => ['counterparties', 'list', params] as const,
  detail: (id: string) => ['counterparties', 'detail', id] as const,
  byInn: (inn: string) => ['counterparties', 'by-inn', inn] as const,
};
