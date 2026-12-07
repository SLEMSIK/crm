import { useSettings } from '@/hooks/useSettings';
import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Download, Eye, PencilLine, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  CLOSING_DOC_TYPES,
  CLOSING_DOC_TYPE_LABELS,
  CURRENCIES,
  CURRENCY_SYMBOLS,
  VAT_MODES,
  VAT_MODE_LABELS,
  computeVat,
  formatMoney,
  fromMinor,
  toMinor,
  type ClosingDocType,
  type CounterpartyBrief,
  type Currency,
  type FileDto,
  type PaymentDetail,
  type UpdatePaymentInput,
  type VatMode,
  type VatRate,
} from '@crm/shared';
import { filesApi } from '@/api';
import { counterpartyKeys, paymentKeys, paymentsApi } from '@/api/payments';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { UserCell } from '@/components/common/user-cell';
import { Button } from '@/components/ui/button';
import { Input, inputClasses } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { SimpleSelect } from '@/components/ui/select';
import { CounterpartyCombobox } from '@/features/counterparties/counterparty-combobox';
import { CounterpartyFormModal } from '@/features/counterparties/counterparty-form-modal';
import { useCurrentUser } from '@/hooks/useAuth';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';
import { fileIcon, isPreviewable } from './file-utils';
import { FileDrop, FilePreviewModal, InlinePreview } from './files';
import { AmountInput } from './payment-bits';
import { amountToInput, parseAmountInput } from './payment-meta';

const currencyOption = (currency: Currency) => ({
  value: currency,
  label: `${currency} · ${CURRENCY_SYMBOLS[currency]}`,
});
const VAT_MODE_OPTIONS = VAT_MODES.map((mode) => ({ value: mode, label: VAT_MODE_LABELS[mode] }));
const DOC_TYPE_OPTIONS = CLOSING_DOC_TYPES.map((type) => ({
  value: type,
  label: CLOSING_DOC_TYPE_LABELS[type],
}));

const menuItemClasses =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-accent-text transition hover:bg-accent/10 focus-visible:bg-accent/10 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0';

type FieldName = 'counterparty' | 'amount' | 'invoice' | 'comment' | 'payBefore';
type Errors = Partial<Record<FieldName, string>>;

/** Поля ответа сервера → поля формы. */
const SERVER_FIELDS: Record<string, FieldName> = {
  counterpartyId: 'counterparty',
  counterpartyName: 'counterparty',
  amount: 'amount',
  invoiceFileId: 'invoice',
  comment: 'comment',
  payBefore: 'payBefore',
};

interface DraftDoc {
  file: FileDto;
  docType: ClosingDocType;
}

interface PaymentFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Заявка для правки; без неё — создание. */
  payment?: PaymentDetail | null;
  /** Контрагент, подставляемый в новую заявку. */
  initialCounterparty?: CounterpartyBrief | null;
  onSaved?: (payment: PaymentDetail) => void;
}

/** Создание и правка заявки на оплату. Содержимое пересоздаётся при каждом открытии. */
export function PaymentFormModal({
  open,
  onOpenChange,
  payment = null,
  initialCounterparty = null,
  onSaved,
}: PaymentFormModalProps) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={payment ? `Изменить заявку ${payment.number}` : 'Новая заявка на оплату'}
      size="lg"
    >
      {open && (
        <PaymentForm
          payment={payment}
          initialCounterparty={initialCounterparty}
          onCancel={() => onOpenChange(false)}
          onSaved={(saved) => {
            onOpenChange(false);
            onSaved?.(saved);
          }}
        />
      )}
    </Modal>
  );
}

function PaymentForm({
  payment,
  initialCounterparty,
  onCancel,
  onSaved,
}: {
  payment: PaymentDetail | null;
  initialCounterparty: CounterpartyBrief | null;
  onCancel: () => void;
  onSaved: (payment: PaymentDetail) => void;
}) {
  const formId = useId();
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const isEdit = payment !== null;

  const [counterparty, setCounterparty] = useState<CounterpartyBrief | null>(
    payment ? payment.counterparty : initialCounterparty,
  );
  const [freeMode, setFreeMode] = useState(payment !== null && payment.counterparty === null);
  const [freeName, setFreeName] = useState(
    payment && !payment.counterparty ? payment.counterpartyName : '',
  );
  const [desired, setDesired] = useState<Date | null>(
    payment?.desiredPaymentDate ? new Date(payment.desiredPaymentDate) : null,
  );
  const [payBefore, setPayBefore] = useState<Date | null>(
    payment?.payBefore ? new Date(payment.payBefore) : null,
  );
  const [amountText, setAmountText] = useState(amountToInput(payment?.amount ?? null));
  const paymentSettings = useSettings().payments;
  const [currency, setCurrency] = useState<Currency>(
    payment?.currency ?? paymentSettings.currencies[0] ?? 'RUB',
  );
  const [vatMode, setVatMode] = useState<VatMode>(payment?.vatMode ?? 'none');
  const [vatRate, setVatRate] = useState<VatRate>(
    payment?.vatRate ?? paymentSettings.vatRates.at(-1) ?? 20,
  );
  // Валюта и ставка уже сохранённой заявки остаются в списке, даже если их отключили в настройках.
  const currencyOptions = CURRENCIES.filter(
    (item) => paymentSettings.currencies.includes(item) || item === currency,
  ).map(currencyOption);
  const vatRateOptions = [...new Set([...paymentSettings.vatRates, vatRate])]
    .sort((a, b) => a - b)
    .map((rate) => ({ value: String(rate), label: `${String(rate).replace('.', ',')}%` }));
  const [comment, setComment] = useState(payment?.comment ?? '');
  const [scan, setScan] = useState<FileDto | null>(payment?.invoiceScan ?? null);
  const [docs, setDocs] = useState<DraftDoc[]>([]);
  const [docType, setDocType] = useState<ClosingDocType>('act');
  const [errors, setErrors] = useState<Errors>({});
  const [preview, setPreview] = useState<FileDto | null>(null);
  const [newCounterparty, setNewCounterparty] = useState<{ name: string } | null>(null);

  const clearError = (field: FieldName) =>
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));

  const amount = parseAmountInput(amountText);
  const { vat, total } = computeVat(toMinor(amount ?? 0), vatMode, vatRate);

  /** Файлы, загруженные в этой форме, удаляются с сервера, если от них отказались. */
  const discardFile = (file: FileDto) => {
    if (file.id === payment?.invoiceScan?.id) return;
    filesApi.remove(file.id).catch(() => undefined);
  };

  const save = useMutation({
    mutationFn: () => {
      const common = {
        counterpartyId: freeMode ? null : (counterparty?.id ?? null),
        counterpartyName: freeMode ? freeName.trim() : '',
        desiredPaymentDate: desired?.toISOString() ?? null,
        payBefore: payBefore?.toISOString() ?? null,
        amount: amount ?? 0,
        currency,
        vatMode,
        vatRate,
        comment: comment.trim(),
      };
      if (payment) {
        const input: UpdatePaymentInput = { ...common };
        if (scan && scan.id !== payment.invoiceScan?.id) input.invoiceFileId = scan.id;
        return paymentsApi.update(payment.id, input);
      }
      return paymentsApi.create({
        ...common,
        invoiceFileId: scan?.id ?? '',
        closingDocs: docs.map((doc) => ({ fileId: doc.file.id, docType: doc.docType })),
      });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(paymentKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
      toast.success(payment ? 'Заявка сохранена' : `Заявка ${saved.number} создана`);
      onSaved(saved);
    },
    onError: (error) => {
      if (isApiError(error) && error.fields) {
        const mapped: Errors = {};
        for (const [field, message] of Object.entries(error.fields)) {
          const target = SERVER_FIELDS[field];
          if (target) mapped[target] = message;
        }
        setErrors((current) => ({ ...current, ...mapped }));
      }
      toast.error(getErrorMessage(error, 'Не удалось сохранить заявку'));
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    if (freeMode ? freeName.trim() === '' : !counterparty) {
      found.counterparty = 'Укажите контрагента';
    }
    if (amount === null) found.amount = 'Укажите сумму';
    else if (amount <= 0) found.amount = 'Сумма должна быть больше нуля';
    if (!scan) found.invoice = 'Приложите скан счёта';
    setErrors(found);
    if (Object.keys(found).length > 0) {
      toast.error('Заполните обязательные поля');
      return;
    }
    if (!save.isPending) save.mutate();
  };

  const cancel = () => {
    // Загруженное и не сохранённое не оставляем на сервере.
    if (scan) discardFile(scan);
    if (!isEdit) docs.forEach((doc) => discardFile(doc.file));
    onCancel();
  };

  const id = (name: string) => `${formId}-${name}`;
  const ScanIcon = scan ? fileIcon(scan.originalName) : null;

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Дата создания" htmlFor={id('created')}>
          <Input
            id={id('created')}
            readOnly
            tabIndex={-1}
            value={formatDateTime(payment?.createdAt ?? new Date())}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
          <Label>Создал</Label>
          <div className="flex h-10 items-center rounded-md border bg-fill/10 px-3">
            <UserCell user={payment?.createdBy ?? user} size="sm" />
          </div>
        </div>
      </div>

      <Field label="Контрагент *" htmlFor={id('counterparty')} error={errors.counterparty}>
        {freeMode ? (
          <>
            <Input
              id={id('counterparty')}
              value={freeName}
              maxLength={300}
              placeholder="Название контрагента"
              aria-invalid={Boolean(errors.counterparty)}
              onChange={(event) => {
                setFreeName(event.target.value);
                clearError('counterparty');
              }}
            />
            <button
              type="button"
              className="flex items-center gap-1.5 self-start text-[13px] font-medium text-accent-text underline-offset-2 hover:underline"
              onClick={() => {
                setFreeMode(false);
                clearError('counterparty');
              }}
            >
              <BookOpen className="size-3.5" aria-hidden />
              {isEdit ? 'Привязать к справочнику' : 'Выбрать из справочника'}
            </button>
          </>
        ) : (
          <CounterpartyCombobox
            id={id('counterparty')}
            value={counterparty}
            aria-invalid={Boolean(errors.counterparty)}
            onChange={(next) => {
              setCounterparty(next);
              clearError('counterparty');
            }}
            placeholder="Найти по названию или ИНН"
            footer={({ search, close }) => (
              <>
                <button
                  type="button"
                  className={menuItemClasses}
                  onClick={() => {
                    close();
                    setNewCounterparty({ name: search.trim() });
                  }}
                >
                  <Plus aria-hidden />
                  Создать нового контрагента
                </button>
                <button
                  type="button"
                  className={menuItemClasses}
                  onClick={() => {
                    close();
                    setFreeName((current) => current || search.trim());
                    setFreeMode(true);
                    clearError('counterparty');
                  }}
                >
                  <PencilLine aria-hidden />
                  Ввести без справочника
                </button>
              </>
            )}
          />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Желаемая дата оплаты" htmlFor={id('desired')}>
          <DateTimePicker
            id={id('desired')}
            value={desired}
            onChange={setDesired}
            withTime={false}
            placeholder="Не задано"
          />
        </Field>
        <Field
          label="Оплатить до"
          htmlFor={id('payBefore')}
          error={errors.payBefore}
          hint="Крайняя дата проведения оплаты"
        >
          <DateTimePicker
            id={id('payBefore')}
            value={payBefore}
            onChange={setPayBefore}
            withTime={false}
            placeholder="Не задано"
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Сумма *" htmlFor={id('amount')} error={errors.amount}>
          <AmountInput
            id={id('amount')}
            value={amountText}
            placeholder="0,00"
            aria-invalid={Boolean(errors.amount)}
            onChange={(next) => {
              setAmountText(next);
              clearError('amount');
            }}
          />
        </Field>
        <Field label="Валюта" htmlFor={id('currency')}>
          <SimpleSelect
            id={id('currency')}
            value={currency}
            onValueChange={(value) => setCurrency(value as Currency)}
            options={currencyOptions}
          />
        </Field>
        <Field label="НДС" htmlFor={id('vatMode')}>
          <SimpleSelect
            id={id('vatMode')}
            value={vatMode}
            onValueChange={(value) => setVatMode(value as VatMode)}
            options={VAT_MODE_OPTIONS}
          />
        </Field>
        {vatMode !== 'none' && (
          <Field label="Ставка НДС" htmlFor={id('vatRate')}>
            <SimpleSelect
              id={id('vatRate')}
              value={String(vatRate)}
              onValueChange={(value) => setVatRate(Number(value) as VatRate)}
              options={vatRateOptions}
            />
          </Field>
        )}
      </div>

      <dl
        aria-live="polite"
        className="glass-subtle grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl px-4 py-3 text-sm"
      >
        <dt className="text-muted-foreground">
          Сумма НДС{vatMode !== 'none' ? ` (${vatRate}%)` : ''}
        </dt>
        <dd className="text-right tabular-nums">
          {vatMode === 'none' ? 'Без НДС' : formatMoney(fromMinor(vat), currency)}
        </dd>
        <dt className="font-semibold">Итого к оплате</dt>
        <dd className="text-right text-lg font-bold tabular-nums">
          {formatMoney(fromMinor(total), currency)}
        </dd>
      </dl>

      <div className="flex flex-col gap-1.5">
        <Label>Скан счёта *</Label>
        {scan && ScanIcon ? (
          <div className="flex flex-col gap-2 rounded-xl border bg-surface/50 p-2.5">
            <InlinePreview file={scan} />
            <div className="flex items-center gap-2.5">
              <ScanIcon className="size-5 shrink-0 text-accent-text" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{scan.originalName}</span>
                <span className="block text-xs text-subtle-foreground">
                  {formatFileSize(scan.size)}
                </span>
              </span>
              {isPreviewable(scan) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Открыть скан во весь экран"
                  onClick={() => setPreview(scan)}
                >
                  <Eye aria-hidden />
                </Button>
              )}
              <Button variant="ghost" size="icon-sm" asChild>
                <a href={fileUrl(scan.id, 'download')} aria-label="Скачать скан">
                  <Download aria-hidden />
                </a>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-danger-text hover:bg-danger/15"
                aria-label={isEdit ? 'Заменить скан' : 'Удалить скан'}
                onClick={() => {
                  discardFile(scan);
                  setScan(null);
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </div>
        ) : (
          <FileDrop
            what="скан счёта"
            invalid={Boolean(errors.invoice)}
            onUploaded={(file) => {
              setScan(file);
              clearError('invoice');
            }}
          />
        )}
        {errors.invoice && (
          <p role="alert" className="text-[13px] text-danger-text">
            {errors.invoice}
          </p>
        )}
      </div>

      {!isEdit && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <Label>Закрывающие документы</Label>
            <SimpleSelect
              className="h-8 w-44 text-[13px]"
              aria-label="Тип добавляемых документов"
              value={docType}
              onValueChange={(value) => setDocType(value as ClosingDocType)}
              options={DOC_TYPE_OPTIONS}
            />
          </div>
          {docs.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {docs.map((doc) => {
                const Icon = fileIcon(doc.file.originalName);
                return (
                  <li
                    key={doc.file.id}
                    className="flex flex-wrap items-center gap-2.5 rounded-lg border bg-surface/50 px-3 py-2"
                  >
                    <Icon className="size-5 shrink-0 text-accent-text" aria-hidden />
                    <span className="min-w-0 flex-1 basis-40">
                      <span className="block truncate text-sm font-medium">
                        {doc.file.originalName}
                      </span>
                      <span className="block text-xs text-subtle-foreground">
                        {formatFileSize(doc.file.size)}
                      </span>
                    </span>
                    <SimpleSelect
                      className="h-8 w-36 text-[13px]"
                      aria-label={`Тип документа: ${doc.file.originalName}`}
                      value={doc.docType}
                      onValueChange={(value) =>
                        setDocs((current) =>
                          current.map((item) =>
                            item.file.id === doc.file.id
                              ? { ...item, docType: value as ClosingDocType }
                              : item,
                          ),
                        )
                      }
                      options={DOC_TYPE_OPTIONS}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-danger-text hover:bg-danger/15"
                      aria-label={`Удалить: ${doc.file.originalName}`}
                      onClick={() => {
                        discardFile(doc.file);
                        setDocs((current) =>
                          current.filter((item) => item.file.id !== doc.file.id),
                        );
                      }}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          <FileDrop
            multiple
            compact
            what="акты, счета-фактуры, УПД"
            onUploaded={(file) => setDocs((current) => [...current, { file, docType }])}
          />
          <p className="text-[13px] text-subtle-foreground">
            Документы можно добавить и позже — на любом этапе.
          </p>
        </div>
      )}

      <Field label="Комментарий" htmlFor={id('comment')} error={errors.comment}>
        <textarea
          id={id('comment')}
          rows={3}
          maxLength={5000}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          className={cn(inputClasses, 'h-auto min-h-20 resize-y py-2')}
        />
      </Field>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={cancel}>
          Отмена
        </Button>
        <Button type="submit" loading={save.isPending}>
          {isEdit ? 'Сохранить' : 'Создать заявку'}
        </Button>
      </div>

      <FilePreviewModal file={preview} onClose={() => setPreview(null)} />
      <CounterpartyFormModal
        open={newCounterparty !== null}
        onOpenChange={(open) => {
          if (!open) setNewCounterparty(null);
        }}
        initialName={newCounterparty?.name ?? ''}
        onSaved={(created) => {
          setCounterparty({
            id: created.id,
            name: created.name,
            inn: created.inn,
            archived: created.archived,
          });
          setFreeMode(false);
          clearError('counterparty');
        }}
      />
    </form>
  );
}
