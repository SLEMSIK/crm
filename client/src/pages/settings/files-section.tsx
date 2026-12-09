import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ALLOWED_FILE_EXTENSIONS, MAX_FILE_SIZE_MB, type SystemSettings } from '@crm/shared';
import { settingsApi, settingsKeys } from '@/api/system';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { formatFileSize } from '@/lib/utils';
import { FieldError, GroupTitle, SectionCard, type SectionFormProps } from './section-card';
import { sameValue } from './section-utils';

type FileSettings = SystemSettings['files'];

function StorageUsage() {
  const query = useQuery({ queryKey: settingsKeys.storage, queryFn: settingsApi.storage });
  if (query.isPending) return <Skeleton className="h-16 w-full" />;
  if (query.isError) {
    return <p className="text-[13px] text-muted-foreground">Не удалось получить данные о диске</p>;
  }
  const { filesCount, usedBytes, freeBytes, totalBytes } = query.data;
  const percent =
    totalBytes && totalBytes > 0 ? Math.min(100, (usedBytes / totalBytes) * 100) : null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-surface/40 p-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span>
          <span className="font-semibold">{formatFileSize(usedBytes)}</span>{' '}
          <span className="text-muted-foreground">
            в {filesCount.toLocaleString('ru-RU')} файл(ах)
          </span>
        </span>
        {freeBytes !== null && (
          <span className="text-muted-foreground">Свободно {formatFileSize(freeBytes)}</span>
        )}
      </div>
      {percent !== null && (
        <div
          role="progressbar"
          aria-label="Занято файлами от объёма диска"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
          className="h-2 overflow-hidden rounded-full bg-fill/20"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width]"
            style={{ width: `${Math.max(percent, usedBytes > 0 ? 1 : 0)}%` }}
          />
        </div>
      )}
      {totalBytes !== null && (
        <p className="text-xs text-subtle-foreground">Объём диска: {formatFileSize(totalBytes)}</p>
      )}
    </div>
  );
}

export function FilesSection({ initial, saving, errors, onSave }: SectionFormProps<FileSettings>) {
  const [draft, setDraft] = useState<FileSettings>(initial);
  const [sizeText, setSizeText] = useState(String(initial.maxSizeMb));

  const size = Number(sizeText);
  const sizeError =
    sizeText.trim() === '' || !Number.isInteger(size) || size < 1
      ? 'Целое число от 1'
      : size > MAX_FILE_SIZE_MB
        ? `Не больше ${MAX_FILE_SIZE_MB} МБ`
        : errors.maxSizeMb;
  const sizeValid = Number.isInteger(size) && size >= 1 && size <= MAX_FILE_SIZE_MB;
  const noTypes = draft.allowedExtensions.length === 0;
  const value: FileSettings = { ...draft, maxSizeMb: sizeValid ? size : draft.maxSizeMb };

  const toggle = (extension: string, checked: boolean) =>
    setDraft((current) => ({
      ...current,
      allowedExtensions: ALLOWED_FILE_EXTENSIONS.filter((item) =>
        item === extension ? checked : current.allowedExtensions.includes(item),
      ),
    }));

  return (
    <SectionCard
      title="Файлы"
      description="Ограничения на загрузку во всех разделах"
      dirty={!sameValue(value, initial) || sizeText !== String(initial.maxSizeMb)}
      saving={saving}
      invalid={!sizeValid || noTypes}
      onSubmit={() => onSave(value)}
      onReset={() => {
        setDraft(initial);
        setSizeText(String(initial.maxSizeMb));
      }}
    >
      <div className="flex flex-col gap-2.5">
        <GroupTitle>Занятое место</GroupTitle>
        <StorageUsage />
      </div>

      <Field
        label="Максимальный размер файла, МБ"
        htmlFor="settings-file-size"
        hint={`Не больше ${MAX_FILE_SIZE_MB} МБ`}
        error={sizeError}
        className="max-w-[260px]"
      >
        <Input
          id="settings-file-size"
          inputMode="numeric"
          value={sizeText}
          aria-invalid={Boolean(sizeError)}
          onChange={(event) => setSizeText(event.target.value.replace(/[^\d]/g, ''))}
        />
      </Field>

      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border bg-surface/40 px-3 py-2.5">
        <span className="flex flex-col">
          <span className="text-sm font-medium">Разрешить любые типы файлов</span>
          <span className="text-xs text-muted-foreground">
            Файлы незнакомых типов можно только скачать, предпросмотра для них нет
          </span>
        </span>
        <Switch
          checked={draft.anyType}
          onCheckedChange={(checked) => setDraft((current) => ({ ...current, anyType: checked }))}
        />
      </label>

      <div className={draft.anyType ? 'hidden' : 'flex flex-col gap-2.5'}>
        <GroupTitle hint="Уже загруженные файлы остаются доступными">Разрешённые типы</GroupTitle>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
          {ALLOWED_FILE_EXTENSIONS.map((extension) => (
            <label
              key={extension}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-surface/40 px-3 py-2 text-sm"
            >
              <Checkbox
                checked={draft.allowedExtensions.includes(extension)}
                onCheckedChange={(checked) => toggle(extension, checked === true)}
              />
              <span className="font-medium">.{extension}</span>
            </label>
          ))}
        </div>
        <FieldError message={noTypes ? 'Оставьте хотя бы один тип' : errors.allowedExtensions} />
      </div>
    </SectionCard>
  );
}
