import { Link2, X } from 'lucide-react';
import type { LinkPreview } from '@crm/shared';

interface LinkPreviewBarProps {
  preview: LinkPreview;
  onRemove: () => void;
}

/** Карточка ссылки над полем ввода: её можно убрать до отправки. */
export function LinkPreviewBar({ preview, onRemove }: LinkPreviewBarProps) {
  return (
    <div className="flex items-start gap-2.5 border-l-2 border-accent px-2.5 py-1">
      <Link2 className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden />
      <div className="min-w-0 flex-1 text-[13px] leading-snug">
        <p className="truncate font-medium">{preview.title || preview.url}</p>
        {preview.description && (
          <p className="truncate text-muted-foreground">{preview.description}</p>
        )}
        <p className="truncate text-xs text-subtle-foreground">{preview.siteName || preview.url}</p>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Убрать карточку ссылки"
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
