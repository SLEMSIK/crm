import { useFileRules } from '@/hooks/useSettings';
import { useId, useState, type DragEvent } from 'react';
import { Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { fileExtension, type FileDto } from '@crm/shared';
import { filesApi } from '@/api';
import { Modal } from '@/components/ui/modal';
import { getErrorMessage } from '@/lib/errors';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';
import { fileIcon, isPreviewable } from './file-utils';

interface PendingUpload {
  key: string;
  name: string;
  size: number;
  progress: number;
  controller: AbortController;
}

interface FileDropProps {
  /** Вызывается для каждого успешно загруженного файла. */
  onUploaded: (file: FileDto) => void;
  multiple?: boolean;
  disabled?: boolean;
  /** Текст в зоне, например «скан счёта». */
  what?: string;
  compact?: boolean;
  invalid?: boolean;
  className?: string;
}

/** Зона загрузки: перетаскивание или выбор, прогресс по каждому файлу, отмена. */
export function FileDrop({
  onUploaded,
  multiple,
  disabled,
  what,
  compact,
  invalid,
  className,
}: FileDropProps) {
  const inputId = useId();
  const rules = useFileRules();
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [dragging, setDragging] = useState(false);

  const uploadOne = async (file: File) => {
    const key = crypto.randomUUID();
    const controller = new AbortController();
    setPending((items) => [
      ...items,
      { key, name: file.name, size: file.size, progress: 0, controller },
    ]);
    try {
      const uploaded = await filesApi.upload(
        file,
        (progress) =>
          setPending((items) =>
            items.map((item) => (item.key === key ? { ...item, progress } : item)),
          ),
        controller.signal,
      );
      onUploaded(uploaded);
    } catch (error) {
      if (!controller.signal.aborted) {
        toast.error(`${file.name}: ${getErrorMessage(error, 'не удалось загрузить')}`);
      }
    } finally {
      setPending((items) => items.filter((item) => item.key !== key));
    }
  };

  const addFiles = (list: FileList) => {
    const files = Array.from(list);
    if (!multiple && files.length > 1) toast.error('Можно прикрепить только один файл');
    for (const file of multiple ? files : files.slice(0, 1)) {
      if (!rules.extensions.includes(fileExtension(file.name))) {
        toast.error(`${file.name}: такой тип файлов не поддерживается`);
        continue;
      }
      if (file.size > rules.maxBytes) {
        toast.error(`${file.name}: файл больше ${rules.maxMb} МБ`);
        continue;
      }
      void uploadOne(file);
    }
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) addFiles(event.dataTransfer.files);
  };

  const busy = !multiple && pending.length > 0;

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {!busy && (
        <label
          htmlFor={inputId}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            'flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border/25 bg-surface/40 px-4 text-center transition focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/20 hover:border-accent/60 hover:bg-accent/5',
            compact ? 'py-3' : 'flex-col gap-1.5 py-6',
            dragging && 'border-accent bg-accent/10',
            invalid && 'border-danger/70',
            disabled && 'pointer-events-none opacity-60',
          )}
        >
          <Upload className="size-5 shrink-0 text-accent-text" aria-hidden />
          <span className="text-sm font-medium">
            Перетащите {what ?? (multiple ? 'файлы' : 'файл')} сюда или{' '}
            <span className="text-accent-text">выберите</span>
          </span>
          {!compact && (
            <span className="text-xs text-subtle-foreground">
              {rules.extensions.join(', ')} — до {rules.maxMb} МБ
            </span>
          )}
          <input
            id={inputId}
            type="file"
            className="sr-only"
            accept={rules.accept}
            multiple={multiple}
            disabled={disabled}
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      )}

      {pending.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {pending.map((item) => {
            const Icon = fileIcon(item.name);
            return (
              <li key={item.key} className="rounded-lg border bg-surface/50 px-3 py-2">
                <div className="flex items-center gap-3">
                  <Icon className="size-5 shrink-0 text-subtle-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="block text-xs tabular-nums text-subtle-foreground">
                      {formatFileSize(item.size)} · {item.progress}%
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Отменить загрузку: ${item.name}`}
                    onClick={() => item.controller.abort()}
                    className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
                <div
                  className="mt-2 h-1 overflow-hidden rounded-full bg-fill/20"
                  role="progressbar"
                  aria-valuenow={item.progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Загрузка: ${item.name}`}
                >
                  <div
                    className="h-full rounded-full bg-accent transition-[width]"
                    style={{ width: `${item.progress}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Встроенный предпросмотр PDF или изображения. Для остальных типов ничего не рисует. */
export function InlinePreview({ file, className }: { file: FileDto; className?: string }) {
  if (!isPreviewable(file)) return null;
  return file.mime === 'application/pdf' ? (
    <iframe
      src={fileUrl(file.id)}
      title={file.originalName}
      className={cn('h-72 w-full rounded-lg border bg-surface', className)}
    />
  ) : (
    <img
      src={fileUrl(file.id)}
      alt={file.originalName}
      className={cn(
        'mx-auto max-h-72 max-w-full rounded-lg border bg-surface object-contain',
        className,
      )}
    />
  );
}

/** Предпросмотр файла во весь экран. */
export function FilePreviewModal({ file, onClose }: { file: FileDto | null; onClose: () => void }) {
  return (
    <Modal
      open={file !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={file?.originalName ?? 'Предпросмотр'}
      size="xl"
    >
      {file && <InlinePreview file={file} className="h-[70dvh] max-h-[70dvh]" />}
    </Modal>
  );
}
