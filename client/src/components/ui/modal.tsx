import type { ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const WIDTHS = {
  sm: 'md:max-w-md',
  md: 'md:max-w-lg',
  lg: 'md:max-w-2xl',
  xl: 'md:max-w-4xl',
} as const;

interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: keyof typeof WIDTHS;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Модальное окно. На телефоне превращается в полноэкранный лист. */
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  footer,
  children,
  className,
}: ModalProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay/40 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            'glass-strong fixed z-50 flex flex-col text-foreground outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out',
            // телефон: полноэкранный лист снизу
            'inset-0 rounded-none data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom',
            // планшет и десктоп: окно по центру
            'md:inset-auto md:left-1/2 md:top-1/2 md:max-h-[min(90dvh,860px)] md:w-[calc(100vw-3rem)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl md:data-[state=closed]:fade-out-0 md:data-[state=open]:fade-in-0 md:data-[state=closed]:zoom-out-95 md:data-[state=open]:zoom-in-95 md:data-[state=closed]:slide-out-to-bottom-0 md:data-[state=open]:slide-in-from-bottom-0',
            WIDTHS[size],
            className,
          )}
        >
          <header className="pt-safe-4 flex shrink-0 items-start justify-between gap-4 border-b px-5 pb-4 sm:px-6">
            <div className="min-w-0">
              <DialogPrimitive.Title className="text-[17px] font-semibold">
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-0.5 text-sm text-muted-foreground">
                  {description}
                </DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">
                  {title}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              className="-mr-1.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-fill/15 text-muted-foreground transition hover:bg-fill/25 hover:text-foreground"
              aria-label="Закрыть"
            >
              <X className="size-4" aria-hidden />
            </DialogPrimitive.Close>
          </header>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
            {children}
          </div>
          {footer && (
            <footer className="pb-safe-4 flex shrink-0 flex-col-reverse gap-2 border-t px-5 pt-4 sm:flex-row sm:justify-end sm:px-6">
              {footer}
            </footer>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
