import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Receipt, SquareCheckBig } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { LinkPreview } from '@crm/shared';
import { cn } from '@/lib/utils';
import { linkImageUrl, messengerApi, messengerKeys } from './api';
import type { EntityLink } from './entity-links';

const ENTITY_ICONS = { task: SquareCheckBig, payment: Receipt, counterparty: Building2 } as const;

/** Мини-карточка объекта системы. Нет доступа — карточки нет, остаётся обычная ссылка. */
export function EntityCard({ link }: { link: EntityLink }) {
  const { data } = useQuery({
    queryKey: messengerKeys.entity(link.type, link.id),
    queryFn: () => messengerApi.entityPreview(link.type, link.id),
    retry: false,
    staleTime: 5 * 60_000,
  });
  if (!data) return null;
  const Icon = ENTITY_ICONS[data.type];
  return (
    <Link
      to={link.to}
      className="mt-1.5 flex items-center gap-2.5 rounded-xl border bg-surface/60 px-3 py-2 transition hover:bg-surface/90"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{data.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[data.status, data.subtitle].filter(Boolean).join(' · ')}
        </span>
      </span>
    </Link>
  );
}

/** Карточка внешней ссылки: заголовок, описание и картинка, полученные сервером. */
export function LinkCard({ preview, className }: { preview: LinkPreview; className?: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={cn(
        'mt-1.5 block overflow-hidden rounded-xl border-l-[3px] border-accent/60 bg-fill/10 transition hover:bg-fill/15',
        className,
      )}
    >
      {preview.image && !imageFailed && (
        <img
          src={linkImageUrl(preview.image)}
          alt=""
          loading="lazy"
          className="max-h-44 w-full object-cover"
          onError={() => setImageFailed(true)}
        />
      )}
      <span className="block px-3 py-2">
        {preview.siteName && (
          <span className="block truncate text-xs font-medium text-accent-text">
            {preview.siteName}
          </span>
        )}
        <span className="line-clamp-2 block text-[13px] font-semibold">{preview.title}</span>
        {preview.description && (
          <span className="mt-0.5 line-clamp-3 block text-xs text-muted-foreground">
            {preview.description}
          </span>
        )}
      </span>
    </a>
  );
}
