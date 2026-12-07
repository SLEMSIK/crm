import { useState } from 'react';
import { logoUrl } from '@/api/system';
import { usePublicSettings } from '@/hooks/useSettings';
import { cn } from '@/lib/utils';

interface CompanyBrandProps {
  /** Только логотип (или первые буквы названия) — для свёрнутого сайдбара. */
  collapsed?: boolean;
  /** Крупный вариант по центру — для страницы входа. */
  stacked?: boolean;
  className?: string;
}

/** Название компании и её логотип из настроек системы. Без логотипа — только название. */
export function CompanyBrand({ collapsed, stacked, className }: CompanyBrandProps) {
  const { companyName, hasLogo, logoVersion } = usePublicSettings();
  const [failedVersion, setFailedVersion] = useState<string | null | undefined>(undefined);
  const showLogo = hasLogo && failedVersion !== logoVersion;

  const logo = showLogo ? (
    <img
      src={logoUrl(logoVersion)}
      alt=""
      className={cn(
        'shrink-0 rounded-md object-contain',
        stacked ? 'h-14 max-w-[200px]' : 'size-8',
      )}
      onError={() => setFailedVersion(logoVersion)}
    />
  ) : null;

  if (collapsed) {
    return (
      <span className={cn('flex items-center justify-center', className)} title={companyName}>
        {logo ?? (
          <span className="truncate text-[13px] font-semibold">{companyName.slice(0, 3)}</span>
        )}
        {logo && <span className="sr-only">{companyName}</span>}
      </span>
    );
  }

  if (stacked) {
    return (
      <span className={cn('flex flex-col items-center gap-2.5', className)}>
        {logo}
        <span className="text-[15px] font-semibold text-muted-foreground">{companyName}</span>
      </span>
    );
  }

  return (
    <span className={cn('flex min-w-0 items-center gap-2.5', className)}>
      {logo}
      <span className="truncate text-[17px] font-semibold">{companyName}</span>
    </span>
  );
}
