import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CURRENCIES, CURRENCY_SYMBOLS, type Currency, type SystemSettings } from '@crm/shared';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { FieldError, GroupTitle, SectionCard, type SectionFormProps } from './section-card';
import { sameValue } from './section-utils';

type PaymentSettings = SystemSettings['payments'];

const MAX_RATES = 10;
const showRate = (rate: number) => `${String(rate).replace('.', ',')}%`;

export function PaymentsSection({
  initial,
  saving,
  errors,
  onSave,
}: SectionFormProps<PaymentSettings>) {
  const [draft, setDraft] = useState<PaymentSettings>(initial);
  const [rateText, setRateText] = useState('');
  const [rateError, setRateError] = useState<string | null>(null);

  const toggleCurrency = (currency: Currency, checked: boolean) =>
    setDraft((current) => ({
      ...current,
      currencies: CURRENCIES.filter((item) =>
        item === currency ? checked : current.currencies.includes(item),
      ),
    }));

  const addRate = () => {
    const rate = Number(rateText.trim().replace(',', '.'));
    if (rateText.trim() === '' || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      setRateError('Число от 0 до 100');
      return;
    }
    if (!Number.isInteger(rate * 10)) {
      setRateError('Не больше одного знака после запятой');
      return;
    }
    if (draft.vatRates.includes(rate)) {
      setRateError('Такая ставка уже есть');
      return;
    }
    setDraft({ ...draft, vatRates: [...draft.vatRates, rate].sort((a, b) => a - b) });
    setRateText('');
    setRateError(null);
  };

  const recipients = draft.newRequestRecipients;
  const setRecipients = (changes: Partial<PaymentSettings['newRequestRecipients']>) =>
    setDraft({ ...draft, newRequestRecipients: { ...recipients, ...changes } });

  const noCurrency = draft.currencies.length === 0;
  const noRates = draft.vatRates.length === 0;
  const noRecipients =
    !recipients.departmentHead && !recipients.admins && recipients.userIds.length === 0;

  return (
    <SectionCard
      title="Оплата счетов"
      description="Валюты и ставки, доступные в новых заявках"
      dirty={!sameValue(draft, initial)}
      saving={saving}
      invalid={noCurrency || noRates}
      onSubmit={() => onSave(draft)}
      onReset={() => {
        setDraft(initial);
        setRateText('');
        setRateError(null);
      }}
    >
      <div className="flex flex-col gap-2.5">
        <GroupTitle hint="Отключённая валюта остаётся в уже созданных заявках">
          Доступные валюты
        </GroupTitle>
        <div className="grid gap-2 sm:grid-cols-2">
          {CURRENCIES.map((currency) => (
            <label
              key={currency}
              className="flex cursor-pointer items-center gap-3 rounded-lg border bg-surface/40 px-3 py-2.5 text-sm"
            >
              <Checkbox
                checked={draft.currencies.includes(currency)}
                onCheckedChange={(checked) => toggleCurrency(currency, checked === true)}
              />
              <span className="font-medium">{currency}</span>
              <span className="text-muted-foreground">{CURRENCY_SYMBOLS[currency]}</span>
            </label>
          ))}
        </div>
        <FieldError message={noCurrency ? 'Оставьте хотя бы одну валюту' : errors.currencies} />
      </div>

      <div className="flex flex-col gap-2.5">
        <GroupTitle>Ставки НДС</GroupTitle>
        <ul className="flex flex-wrap gap-1.5" aria-label="Ставки НДС">
          {draft.vatRates.map((rate) => (
            <li
              key={rate}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-fill/15 pl-3 pr-1 text-sm font-medium"
            >
              {showRate(rate)}
              <button
                type="button"
                aria-label={`Удалить ставку ${showRate(rate)}`}
                onClick={() =>
                  setDraft({ ...draft, vatRates: draft.vatRates.filter((item) => item !== rate) })
                }
                className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/25 hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        {draft.vatRates.length < MAX_RATES && (
          <div className="flex max-w-xs items-start gap-2">
            <Input
              inputMode="decimal"
              placeholder="Например, 5"
              aria-label="Новая ставка НДС, %"
              aria-invalid={Boolean(rateError)}
              value={rateText}
              onChange={(event) => {
                setRateText(event.target.value);
                setRateError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addRate();
                }
              }}
            />
            <Button variant="secondary" onClick={addRate}>
              <Plus aria-hidden />
              Добавить
            </Button>
          </div>
        )}
        <FieldError
          message={rateError ?? (noRates ? 'Оставьте хотя бы одну ставку' : errors.vatRates)}
        />
      </div>

      <div className="flex flex-col gap-2.5">
        <GroupTitle hint="Кто получает уведомление, когда создана новая заявка на оплату">
          Уведомления о новых заявках
        </GroupTitle>
        <div className="divide-y divide-border/10 rounded-xl border bg-surface/40 px-3">
          <label className="flex cursor-pointer items-center justify-between gap-4 py-2.5 text-sm">
            <span>Руководитель отдела автора заявки</span>
            <Switch
              checked={recipients.departmentHead}
              onCheckedChange={(departmentHead) => setRecipients({ departmentHead })}
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-4 py-2.5 text-sm">
            <span>Все администраторы</span>
            <Switch
              checked={recipients.admins}
              onCheckedChange={(admins) => setRecipients({ admins })}
            />
          </label>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-muted-foreground">
            Дополнительные получатели
          </span>
          <UserSelect
            multiple
            value={recipients.userIds}
            onChange={(userIds) => setRecipients({ userIds })}
            placeholder="Выберите сотрудников"
          />
        </div>
        {noRecipients && (
          <p className="text-[13px] text-warning-text">
            Получатели не выбраны — о новых заявках никто не узнает.
          </p>
        )}
        <FieldError message={errors['newRequestRecipients.userIds']} />
      </div>
    </SectionCard>
  );
}
