import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  COUNTERPARTY_TYPES,
  COUNTERPARTY_TYPE_LABELS,
  counterpartySchema,
  innError,
  type CounterpartyDto,
  type CounterpartyType,
} from '@crm/shared';
import { counterpartiesApi, counterpartyKeys, paymentKeys } from '@/api/payments';
import { Button } from '@/components/ui/button';
import { Input, inputClasses } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { SimpleSelect } from '@/components/ui/select';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';

interface FormValues {
  name: string;
  type: CounterpartyType;
  inn: string;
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
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

const TYPE_OPTIONS = COUNTERPARTY_TYPES.map((type) => ({
  value: type,
  label: COUNTERPARTY_TYPE_LABELS[type],
}));

function initialValues(source: CounterpartyDto | null, name: string): FormValues {
  return {
    name: source?.name ?? name,
    type: source?.type ?? 'legal',
    inn: source?.inn ?? '',
    kpp: source?.kpp ?? '',
    ogrn: source?.ogrn ?? '',
    address: source?.address ?? '',
    contactPerson: source?.contactPerson ?? '',
    phone: source?.phone ?? '',
    email: source?.email ?? '',
    bik: source?.bik ?? '',
    bankName: source?.bankName ?? '',
    account: source?.account ?? '',
    corrAccount: source?.corrAccount ?? '',
    comment: source?.comment ?? '',
  };
}

function validate(values: FormValues): FormErrors {
  const parsed = counterpartySchema.safeParse(values);
  if (parsed.success) return {};
  const errors: FormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && field in values && !errors[field as keyof FormValues]) {
      errors[field as keyof FormValues] = issue.message;
    }
  }
  return errors;
}

const digitsOnly = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);

interface CounterpartyFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Контрагент для правки; без него — создание. */
  counterparty?: CounterpartyDto | null;
  /** Название, подставляемое в новую карточку. */
  initialName?: string;
  onSaved?: (counterparty: CounterpartyDto) => void;
}

/** Создание и правка контрагента. Содержимое пересоздаётся при каждом открытии. */
export function CounterpartyFormModal({
  open,
  onOpenChange,
  counterparty = null,
  initialName = '',
  onSaved,
}: CounterpartyFormModalProps) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={counterparty ? 'Изменить контрагента' : 'Новый контрагент'}
      size="lg"
    >
      {open && (
        <CounterpartyForm
          counterparty={counterparty}
          initialName={initialName}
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

function CounterpartyForm({
  counterparty,
  initialName,
  onCancel,
  onSaved,
}: {
  counterparty: CounterpartyDto | null;
  initialName: string;
  onCancel: () => void;
  onSaved: (counterparty: CounterpartyDto) => void;
}) {
  const formId = useId();
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => initialValues(counterparty, initialName));
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitted, setSubmitted] = useState(false);

  const set = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    const next = { ...values, [field]: value };
    setValues(next);
    if (submitted) setErrors(validate(next));
  };

  // ИНН проверяется сразу, не дожидаясь отправки формы.
  const innMessage = innError(values.inn, values.type);
  const innToCheck = useDebounce(values.inn && !innMessage ? values.inn : '', 300);
  const duplicate = useQuery({
    queryKey: counterpartyKeys.byInn(innToCheck),
    queryFn: () => counterpartiesApi.byInn(innToCheck),
    enabled: innToCheck !== '',
  });
  const twin =
    duplicate.data && innToCheck === values.inn && duplicate.data.id !== counterparty?.id
      ? duplicate.data
      : null;

  const save = useMutation({
    mutationFn: () =>
      counterparty
        ? counterpartiesApi.update(counterparty.id, values)
        : counterpartiesApi.create(values),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      toast.success(counterparty ? 'Контрагент сохранён' : 'Контрагент создан');
      onSaved(saved);
    },
    onError: (error) => {
      if (isApiError(error) && error.fields) {
        setErrors((current) => ({ ...current, ...error.fields }));
      }
      toast.error(getErrorMessage(error, 'Не удалось сохранить контрагента'));
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Форма может быть вложена в форму заявки: наружу событие не уходит.
    event.stopPropagation();
    setSubmitted(true);
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length === 0 && !save.isPending) save.mutate();
  };

  const id = (field: keyof FormValues) => `${formId}-${field}`;
  const isLegal = values.type === 'legal';

  return (
    <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-6">
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold">Основное</legend>
        <Field
          label="Название *"
          htmlFor={id('name')}
          error={errors.name}
          className="sm:col-span-2"
        >
          <Input
            id={id('name')}
            value={values.name}
            maxLength={300}
            autoFocus
            aria-invalid={Boolean(errors.name)}
            onChange={(event) => set('name', event.target.value)}
          />
        </Field>
        <Field label="Тип" htmlFor={id('type')}>
          <SimpleSelect
            id={id('type')}
            value={values.type}
            onValueChange={(value) => set('type', value as CounterpartyType)}
            options={TYPE_OPTIONS}
          />
        </Field>
        <Field
          label="ИНН"
          htmlFor={id('inn')}
          error={innMessage ?? errors.inn}
          hint={isLegal ? '10 цифр' : '12 цифр'}
        >
          <Input
            id={id('inn')}
            inputMode="numeric"
            value={values.inn}
            aria-invalid={Boolean(innMessage ?? errors.inn)}
            onChange={(event) => set('inn', digitsOnly(event.target.value, 12))}
          />
        </Field>
        {twin && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[13px] sm:col-span-2"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
            <span>
              Контрагент с таким ИНН уже есть:{' '}
              <Link
                to={`/counterparties/${twin.id}`}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-accent-text underline-offset-2 hover:underline"
              >
                {twin.name}
              </Link>
              {twin.archived && ' (в архиве)'}
            </span>
          </p>
        )}
        {isLegal && (
          <Field label="КПП" htmlFor={id('kpp')} error={errors.kpp}>
            <Input
              id={id('kpp')}
              inputMode="numeric"
              value={values.kpp}
              aria-invalid={Boolean(errors.kpp)}
              onChange={(event) => set('kpp', digitsOnly(event.target.value, 9))}
            />
          </Field>
        )}
        <Field label={isLegal ? 'ОГРН' : 'ОГРНИП'} htmlFor={id('ogrn')} error={errors.ogrn}>
          <Input
            id={id('ogrn')}
            inputMode="numeric"
            value={values.ogrn}
            aria-invalid={Boolean(errors.ogrn)}
            onChange={(event) => set('ogrn', digitsOnly(event.target.value, 15))}
          />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold">Контакты</legend>
        <Field
          label="Адрес"
          htmlFor={id('address')}
          error={errors.address}
          className="sm:col-span-2"
        >
          <Input
            id={id('address')}
            value={values.address}
            maxLength={500}
            onChange={(event) => set('address', event.target.value)}
          />
        </Field>
        <Field
          label="Контактное лицо"
          htmlFor={id('contactPerson')}
          error={errors.contactPerson}
          className="sm:col-span-2"
        >
          <Input
            id={id('contactPerson')}
            value={values.contactPerson}
            maxLength={200}
            onChange={(event) => set('contactPerson', event.target.value)}
          />
        </Field>
        <Field label="Телефон" htmlFor={id('phone')} error={errors.phone}>
          <Input
            id={id('phone')}
            type="tel"
            value={values.phone}
            maxLength={50}
            onChange={(event) => set('phone', event.target.value)}
          />
        </Field>
        <Field label="Email" htmlFor={id('email')} error={errors.email}>
          <Input
            id={id('email')}
            type="email"
            value={values.email}
            aria-invalid={Boolean(errors.email)}
            onChange={(event) => set('email', event.target.value)}
          />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold">Банковские реквизиты</legend>
        <Field label="БИК" htmlFor={id('bik')} error={errors.bik}>
          <Input
            id={id('bik')}
            inputMode="numeric"
            value={values.bik}
            aria-invalid={Boolean(errors.bik)}
            onChange={(event) => set('bik', digitsOnly(event.target.value, 9))}
          />
        </Field>
        <Field label="Банк" htmlFor={id('bankName')} error={errors.bankName}>
          <Input
            id={id('bankName')}
            value={values.bankName}
            maxLength={300}
            onChange={(event) => set('bankName', event.target.value)}
          />
        </Field>
        <Field label="Расчётный счёт" htmlFor={id('account')} error={errors.account}>
          <Input
            id={id('account')}
            inputMode="numeric"
            value={values.account}
            aria-invalid={Boolean(errors.account)}
            onChange={(event) => set('account', digitsOnly(event.target.value, 20))}
          />
        </Field>
        <Field label="Корр. счёт" htmlFor={id('corrAccount')} error={errors.corrAccount}>
          <Input
            id={id('corrAccount')}
            inputMode="numeric"
            value={values.corrAccount}
            aria-invalid={Boolean(errors.corrAccount)}
            onChange={(event) => set('corrAccount', digitsOnly(event.target.value, 20))}
          />
        </Field>
      </fieldset>

      <Field label="Комментарий" htmlFor={id('comment')} error={errors.comment}>
        <textarea
          id={id('comment')}
          rows={3}
          maxLength={2000}
          value={values.comment}
          onChange={(event) => set('comment', event.target.value)}
          className={cn(inputClasses, 'h-auto min-h-20 resize-y py-2')}
        />
      </Field>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" loading={save.isPending}>
          {counterparty ? 'Сохранить' : 'Создать'}
        </Button>
      </div>
    </form>
  );
}
