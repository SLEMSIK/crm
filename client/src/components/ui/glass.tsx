import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

type GlassTone = 'default' | 'strong' | 'subtle';

const TONES: Record<GlassTone, string> = {
  default: 'glass',
  strong: 'glass-strong',
  subtle: 'glass-subtle',
};

export interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  tone?: GlassTone;
}

/** Стеклянная поверхность — основа карточек, панелей и модалок. */
export const GlassPanel = forwardRef<HTMLDivElement, GlassPanelProps>(
  ({ className, tone = 'default', ...props }, ref) => (
    <div ref={ref} className={cn(TONES[tone], 'rounded-2xl', className)} {...props} />
  ),
);
GlassPanel.displayName = 'GlassPanel';

export function Card({ className, ...props }: GlassPanelProps) {
  return <GlassPanel className={cn('p-5 sm:p-6', className)} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mb-5 flex flex-col gap-1', className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('text-[17px] font-semibold', className)} {...props} />;
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-sm text-muted-foreground', className)} {...props} />;
}
