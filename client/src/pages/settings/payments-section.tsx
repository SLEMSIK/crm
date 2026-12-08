import { useState } from 'react';
import type { SystemSettings } from '@crm/shared';
import { UserSelect } from '@/components/common/user-select';
import { Switch } from '@/components/ui/switch';
import { FieldError, GroupTitle, SectionCard, type SectionFormProps } from './section-card';
import { sameValue } from './section-utils';

type PaymentSettings = SystemSettings['payments'];

export function PaymentsSection({
  initial,
  saving,
  errors,
  onSave,
}: SectionFormProps<PaymentSettings>) {
  const [draft, setDraft] = useState<PaymentSettings>(initial);
  const recipients = draft.newRequestRecipients;
  const setRecipients = (changes: Partial<PaymentSettings['newRequestRecipients']>) =>
    setDraft({ ...draft, newRequestRecipients: { ...recipients, ...changes } });

  const noRecipients =
    !recipients.departmentHead && !recipients.admins && recipients.userIds.length === 0;

  return (
    <SectionCard
      title="Оплата счетов"
      description="Кто узнаёт о новых заявках на оплату"
      dirty={!sameValue(draft, initial)}
      saving={saving}
      onSubmit={() => onSave(draft)}
      onReset={() => setDraft(initial)}
    >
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
