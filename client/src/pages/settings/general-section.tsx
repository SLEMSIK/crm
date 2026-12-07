import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ImagePlus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  SETTINGS_TIMEZONES,
  SETTINGS_TIMEZONE_LABELS,
  type SettingsTimezone,
  type SystemSettings,
} from '@crm/shared';
import { filesApi } from '@/api';
import { logoUrl } from '@/api/system';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/select';
import { useFileRules, usePublicSettings } from '@/hooks/useSettings';
import { getErrorMessage } from '@/lib/errors';
import { SectionCard, type SectionFormProps } from './section-card';
import { sameValue } from './section-utils';

type General = SystemSettings['general'];

const LOGO_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
const TIMEZONE_OPTIONS = SETTINGS_TIMEZONES.map((value) => ({
  value,
  label: SETTINGS_TIMEZONE_LABELS[value],
}));

export function GeneralSection({ initial, saving, errors, onSave }: SectionFormProps<General>) {
  const [draft, setDraft] = useState<General>(initial);
  // Только что выбранный файл показываем из памяти: на сервере он ещё ни к чему не привязан.
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { logoVersion } = usePublicSettings();
  const rules = useFileRules();

  useEffect(
    () => () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    },
    [localPreview],
  );

  const upload = useMutation({
    mutationFn: (file: File) => filesApi.upload(file),
    onSuccess: (uploaded, file) => {
      setLocalPreview(URL.createObjectURL(file));
      setDraft((current) => ({ ...current, logoFileId: uploaded.id }));
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось загрузить логотип')),
  });

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!LOGO_MIMES.includes(file.type)) {
      toast.error('Подойдёт изображение PNG, JPG или WebP');
      return;
    }
    if (file.size > rules.maxBytes) {
      toast.error(`Файл больше ${rules.maxMb} МБ`);
      return;
    }
    upload.mutate(file);
  };

  const reset = () => {
    setDraft(initial);
    setLocalPreview(null);
  };

  const name = draft.companyName.trim();
  const nameError = name.length === 0 ? 'Укажите название' : errors.companyName;
  const previewSrc =
    draft.logoFileId === null
      ? null
      : draft.logoFileId === initial.logoFileId
        ? logoUrl(logoVersion)
        : localPreview;

  return (
    <SectionCard
      title="Общие"
      description="Название и логотип видны в меню и на странице входа"
      dirty={!sameValue(draft, initial)}
      saving={saving}
      invalid={name.length === 0 || upload.isPending}
      onSubmit={() => onSave({ ...draft, companyName: name })}
      onReset={reset}
    >
      <Field label="Название компании" htmlFor="settings-company" error={nameError}>
        <Input
          id="settings-company"
          maxLength={60}
          value={draft.companyName}
          aria-invalid={Boolean(nameError)}
          onChange={(event) => setDraft({ ...draft, companyName: event.target.value })}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-medium text-muted-foreground">Логотип</span>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-surface/50">
            {previewSrc ? (
              <img
                src={previewSrc}
                alt="Логотип компании"
                className="max-h-16 max-w-28 object-contain"
              />
            ) : (
              <span className="px-2 text-center text-xs text-subtle-foreground">Нет логотипа</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              type="file"
              accept={LOGO_MIMES.join(',')}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={handleFile}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={upload.isPending}
              onClick={() => inputRef.current?.click()}
            >
              <ImagePlus aria-hidden />
              {draft.logoFileId ? 'Заменить' : 'Загрузить'}
            </Button>
            {draft.logoFileId && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setDraft({ ...draft, logoFileId: null });
                  setLocalPreview(null);
                }}
              >
                <Trash2 aria-hidden />
                Убрать
              </Button>
            )}
          </div>
        </div>
        <p className="text-[13px] text-subtle-foreground">
          PNG, JPG или WebP. Лучше всего смотрится квадратное изображение на прозрачном фоне.
        </p>
        {errors.logoFileId && (
          <p role="alert" className="text-[13px] text-danger-text">
            {errors.logoFileId}
          </p>
        )}
      </div>

      <Field
        label="Часовой пояс по умолчанию"
        htmlFor="settings-timezone"
        error={errors.timezone}
        className="max-w-sm"
      >
        <SimpleSelect
          id="settings-timezone"
          value={draft.timezone}
          onValueChange={(value) => setDraft({ ...draft, timezone: value as SettingsTimezone })}
          options={TIMEZONE_OPTIONS}
        />
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Значение сохраняется для будущих версий. Сейчас даты, сроки и напоминания считаются по
          московскому времени.
        </p>
      </Field>
    </SectionCard>
  );
}
