import { useFileRules } from '@/hooks/useSettings';
import { useCallback, useId, useRef, useState, type DragEvent } from 'react';
import {
  Download,
  Eye,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { PREVIEWABLE_MIMES, fileExtension, type FileDto } from '@crm/shared';
import { filesApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { getErrorMessage } from '@/lib/errors';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';

interface FileUploaderProps {
  value: FileDto[];
  onChange: (files: FileDto[]) => void;
  multiple?: boolean;
  maxFiles?: number;
  disabled?: boolean;
  /** Удалять файл на сервере при удалении из списка. По умолчанию — да. */
  deleteOnRemove?: boolean;
  className?: string;
}

interface PendingUpload {
  key: string;
  name: string;
  size: number;
  progress: number;
  controller: AbortController;
}

function iconFor(name: string): LucideIcon {
  const extension = fileExtension(name);
  if (['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(extension)) return FileImage;
  if (['xls', 'xlsx'].includes(extension)) return FileSpreadsheet;
  if (['pdf', 'doc', 'docx'].includes(extension)) return FileText;
  return FileIcon;
}

/** Загрузка файлов: drag-n-drop, прогресс, список с иконками, предпросмотр и удаление. */
export function FileUploader({
  value,
  onChange,
  multiple = true,
  maxFiles,
  disabled,
  deleteOnRemove = true,
  className,
}: FileUploaderProps) {
  const inputId = useId();
  const rules = useFileRules();
  const inputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<FileDto | null>(null);

  const limit = multiple ? (maxFiles ?? Infinity) : 1;
  const canAdd = !disabled && value.length + pending.length < limit;

  const uploadOne = useCallback(
    async (file: File) => {
      const key = `${file.name}-${file.size}-${crypto.randomUUID()}`;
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
        const next = multiple ? [...valueRef.current, uploaded] : [uploaded];
        valueRef.current = next;
        onChange(next);
      } catch (error) {
        if (!controller.signal.aborted) {
          toast.error(`${file.name}: ${getErrorMessage(error, 'не удалось загрузить')}`);
        }
      } finally {
        setPending((items) => items.filter((item) => item.key !== key));
      }
    },
    [multiple, onChange],
  );

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      const room = limit - valueRef.current.length - pending.length;
      const files = Array.from(list);
      if (files.length > room) {
        toast.error(
          limit === 1
            ? 'Можно прикрепить только один файл'
            : `Можно прикрепить не больше ${limit} файлов`,
        );
      }
      for (const file of files.slice(0, Math.max(0, room))) {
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
    },
    [limit, pending.length, uploadOne, rules],
  );

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    if (canAdd) addFiles(event.dataTransfer.files);
  };

  const removeFile = async (file: FileDto) => {
    const next = valueRef.current.filter((item) => item.id !== file.id);
    valueRef.current = next;
    onChange(next);
    if (!deleteOnRemove) return;
    try {
      await filesApi.remove(file.id);
    } catch (error) {
      toast.error(getErrorMessage(error, 'Не удалось удалить файл'));
    }
  };

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      {canAdd && (
        <label
          htmlFor={inputId}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/25 bg-surface/40 px-4 py-6 text-center transition hover:border-accent/60 hover:bg-accent/5 focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/20',
            dragging && 'border-accent bg-accent/10',
          )}
        >
          <Upload className="size-5 text-accent-text" aria-hidden />
          <span className="text-sm font-medium">
            Перетащите {multiple ? 'файлы' : 'файл'} сюда или{' '}
            <span className="text-accent-text">выберите</span>
          </span>
          <span className="text-xs text-subtle-foreground">
            {rules.extensions.join(', ')} — до {rules.maxMb} МБ
          </span>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            className="sr-only"
            accept={rules.accept}
            multiple={multiple}
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = '';
            }}
          />
        </label>
      )}

      {(value.length > 0 || pending.length > 0) && (
        <ul className="flex flex-col gap-1.5">
          {value.map((file) => {
            const Icon = iconFor(file.originalName);
            const previewable = PREVIEWABLE_MIMES.includes(file.mime);
            return (
              <li
                key={file.id}
                className="flex items-center gap-3 rounded-lg border bg-surface/50 px-3 py-2"
              >
                <Icon className="size-5 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{file.originalName}</span>
                  <span className="block text-xs text-subtle-foreground">
                    {formatFileSize(file.size)}
                  </span>
                </span>
                {previewable && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Предпросмотр: ${file.originalName}`}
                    onClick={() => setPreview(file)}
                  >
                    <Eye aria-hidden />
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" asChild>
                  <a
                    href={fileUrl(file.id, 'download')}
                    aria-label={`Скачать: ${file.originalName}`}
                  >
                    <Download aria-hidden />
                  </a>
                </Button>
                {!disabled && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-danger-text hover:bg-danger/15"
                    aria-label={`Удалить: ${file.originalName}`}
                    onClick={() => void removeFile(file)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </li>
            );
          })}
          {pending.map((item) => {
            const Icon = iconFor(item.name);
            return (
              <li key={item.key} className="rounded-lg border bg-surface/50 px-3 py-2">
                <div className="flex items-center gap-3">
                  <Icon className="size-5 shrink-0 text-subtle-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="block text-xs text-subtle-foreground">
                      {formatFileSize(item.size)} · {item.progress}%
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Отменить загрузку: ${item.name}`}
                    onClick={() => item.controller.abort()}
                  >
                    <X aria-hidden />
                  </Button>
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

      <Modal
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
        title={preview?.originalName ?? 'Предпросмотр'}
        size="xl"
      >
        {preview &&
          (preview.mime === 'application/pdf' ? (
            <iframe
              src={fileUrl(preview.id)}
              title={preview.originalName}
              className="h-[70dvh] w-full rounded-lg border bg-surface"
            />
          ) : (
            <img
              src={fileUrl(preview.id)}
              alt={preview.originalName}
              className="mx-auto max-h-[70dvh] rounded-lg object-contain"
            />
          ))}
      </Modal>
    </div>
  );
}
