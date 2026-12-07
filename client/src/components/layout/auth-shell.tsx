import { CompanyBrand } from './company-brand';
import type { ReactNode } from 'react';
import { GlassPanel } from '@/components/ui/glass';
import { PageTransition } from './page-transition';

interface AuthShellProps {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** Общая обёртка страниц входа, приглашения и смены пароля. */
export function AuthShell({ title, description, children, footer }: AuthShellProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <PageTransition>
        <main className="w-full max-w-[420px]">
          <GlassPanel tone="strong" className="w-[min(420px,calc(100vw-2rem))] p-6 sm:p-8">
            <div className="mb-6 flex flex-col items-center text-center">
              <CompanyBrand stacked className="mb-4" />
              <h1 className="text-[22px] font-bold">{title}</h1>
              {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
            </div>
            {children}
          </GlassPanel>
          {footer && (
            <div className="mt-4 text-center text-[13px] text-muted-foreground">{footer}</div>
          )}
        </main>
      </PageTransition>
    </div>
  );
}
