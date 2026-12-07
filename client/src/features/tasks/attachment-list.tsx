import { useState } from 'react';
import {
  Download,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  X,
  type LucideIcon,
} from 'lucide-react';
import { PREVIEWABLE_MIMES, fileExtension, type FileDto } from '@crm/shared';
import { Modal } from '@/components/ui/modal';
import { cn, fileUrl, formatFileSize } from '@/lib/utils';

function iconFor(name: string): LucideIcon {
  const extension = fileExtension(name);
  if (['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(extension)) return FileImage;
  if (['xls', 'xlsx'].includes(extension)) return FileSpreadsheet;
  if (['pdf', 'doc', 'docx'].includes(extension)) return FileText;
  return FileIcon;
}

interface AttachmentListProps {
  files: FileDto[];
  /** Если задан — у карточек появляется кнопка удаления. */
  onRemove?: (file: FileDto) => void;
  className?: string;
}

/** Вложения карточками: иконка типа, имя, размер, предпросмотр, скачивание, удаление. */
export function AttachmentList({ files, onRemove, className }: AttachmentListProps) {
  const [preview, setPreview] = useState<FileDto | null>(null);
  if (files.length === 0) return null;

  return (
    <>
      <ul className={cn('grid gap-2 sm:grid-cols-2', className)}>
        {files.map((file) => {
          const Icon = iconFor(file.originalName);
          const previewable = PREVIEWABLE_MIMES.includes(file.mime);
          return (
            <li
              key={file.id}
              className="flex min-w-0 items-center gap-2.5 rounded-md border bg-surface/50 px-2.5 py-2"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-accent/10 text-accent-text">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                {previewable ? (
                  <button
                    type="button"
                    className="block max-w-full truncate text-left text-sm font-medium hover:text-accent-text"
                    onClick={() => setPreview(file)}
                    title="Открыть предпросмотр"
                  >
                    {file.originalName}
                  </button>
                ) : (
                  <p className="truncate text-sm font-medium">{file.originalName}</p>
                )}
                <p className="text-xs text-subtle-foreground">{formatFileSize(file.size)}</p>
              </div>
              <a
                href={fileUrl(file.id, 'download')}
                download={file.originalName}
                className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                aria-label={`Скачать ${file.originalName}`}
              >
                <Download className="size-4" aria-hidden />
              </a>
              {onRemove && (
                <button
                  type="button"
                  className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-danger/15 hover:text-danger-text"
                  aria-label={`Удалить ${file.originalName}`}
                  onClick={() => onRemove(file)}
                >
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {preview && (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
          title={preview.originalName}
          size="xl"
        >
          {preview.mime === 'application/pdf' ? (
            <iframe
              src={fileUrl(preview.id)}
              title={preview.originalName}
              className="h-[70dvh] w-full rounded-md border bg-surface"
            />
          ) : (
            <img
              src={fileUrl(preview.id)}
              alt={preview.originalName}
              className="mx-auto max-h-[70dvh] max-w-full rounded-md object-contain"
            />
          )}
        </Modal>
      )}
    </>
  );
}
