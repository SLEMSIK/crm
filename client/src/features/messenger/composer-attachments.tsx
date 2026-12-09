import { FileText, RotateCw, X } from 'lucide-react';
import type { MessageAttachment } from '@crm/shared';
import { cn, formatFileSize } from '@/lib/utils';

export interface PendingAttachment {
  key: string;
  file: File;
  /** Миниатюра для картинок. */
  previewUrl: string | null;
  width: number | null;
  height: number | null;
  status: 'uploading' | 'done' | 'error';
  /** 0–100. */
  progress: number;
  uploaded: MessageAttachment | null;
}

interface AttachmentTrayProps {
  items: PendingAttachment[];
  onRemove: (key: string) => void;
  onRetry: (key: string) => void;
}

/** Вложения перед отправкой: миниатюры и файлы с ходом загрузки. */
export function AttachmentTray({ items, onRemove, onRetry }: AttachmentTrayProps) {
  if (items.length === 0) return null;
  return (
    <ul
      className="scrollbar-thin flex gap-2 overflow-x-auto px-1 pb-1 pt-0.5"
      aria-label="Вложения"
    >
      {items.map((item) => (
        <li
          key={item.key}
          className={cn(
            'relative shrink-0 overflow-hidden rounded-lg border bg-surface/60',
            item.previewUrl ? 'size-[72px]' : 'flex h-[72px] w-52 items-center gap-2.5 px-2.5',
            item.status === 'error' && 'border-danger',
          )}
        >
          {item.previewUrl ? (
            <img src={item.previewUrl} alt={item.file.name} className="size-full object-cover" />
          ) : (
            <>
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent-text">
                <FileText className="size-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1 pr-5">
                <span className="block truncate text-[13px] font-medium">{item.file.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {item.status === 'error'
                    ? 'Не загрузился'
                    : item.status === 'uploading'
                      ? `${item.progress}%`
                      : formatFileSize(item.file.size)}
                </span>
              </span>
            </>
          )}
          {item.status === 'uploading' && (
            <span
              className="absolute inset-x-0 bottom-0 h-1 bg-fill/30"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={item.progress}
              aria-label={`Загрузка: ${item.file.name}`}
            >
              <span
                className="block h-full bg-accent transition-[width]"
                style={{ width: `${item.progress}%` }}
              />
            </span>
          )}
          {item.status === 'uploading' && item.previewUrl && (
            <span className="absolute inset-0 flex items-center justify-center bg-overlay/40 text-xs font-semibold text-primary-foreground">
              {item.progress}%
            </span>
          )}
          {item.status === 'error' && (
            <button
              type="button"
              onClick={() => onRetry(item.key)}
              aria-label={`Повторить загрузку: ${item.file.name}`}
              className={cn(
                'flex items-center justify-center text-danger-text',
                item.previewUrl
                  ? 'absolute inset-0 bg-overlay/50 text-primary-foreground'
                  : 'absolute bottom-1 right-1 size-6 rounded-full hover:bg-danger/15',
              )}
            >
              <RotateCw className="size-4" aria-hidden />
            </button>
          )}
          <button
            type="button"
            onClick={() => onRemove(item.key)}
            aria-label={
              item.status === 'uploading'
                ? `Отменить загрузку: ${item.file.name}`
                : `Убрать: ${item.file.name}`
            }
            className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-overlay/60 text-primary-foreground transition hover:bg-overlay/80"
          >
            <X className="size-3" strokeWidth={3} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
