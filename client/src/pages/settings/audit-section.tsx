import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { SystemSettings } from '@crm/shared';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { SectionCard, type SectionFormProps } from './section-card';

type AuditSettings = SystemSettings['audit'];

const MIN_DAYS = 30;
const MAX_DAYS = 3650;

export function AuditSection({ initial, saving, errors, onSave }: SectionFormProps<AuditSettings>) {
  const [text, setText] = useState(String(initial.retentionDays));
  const days = Number(text);
  const valid =
    text.trim() !== '' && Number.isInteger(days) && days >= MIN_DAYS && days <= MAX_DAYS;
  const error = valid ? errors.retentionDays : `Целое число от ${MIN_DAYS} до ${MAX_DAYS}`;

  return (
    <SectionCard
      title="Журнал"
      description="Записи старше срока хранения удаляются автоматически"
      dirty={text !== String(initial.retentionDays)}
      saving={saving}
      invalid={!valid}
      onSubmit={() => onSave({ retentionDays: days })}
      onReset={() => setText(String(initial.retentionDays))}
    >
      <Field
        label="Срок хранения записей, дней"
        htmlFor="settings-retention"
        hint={`От ${MIN_DAYS} до ${MAX_DAYS} дней`}
        error={error}
        className="max-w-[260px]"
      >
        <Input
          id="settings-retention"
          inputMode="numeric"
          value={text}
          aria-invalid={Boolean(error)}
          onChange={(event) => setText(event.target.value.replace(/[^\d]/g, ''))}
        />
      </Field>
      <p className="text-sm text-muted-foreground">
        Сами записи изменить или удалить нельзя.{' '}
        <Link to="/audit" className="text-accent-text underline-offset-4 hover:underline">
          Открыть журнал действий
        </Link>
      </p>
    </SectionCard>
  );
}
