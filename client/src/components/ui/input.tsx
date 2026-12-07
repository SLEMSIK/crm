import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const inputClasses =
  'flex h-10 w-full rounded-md border bg-surface/60 px-3 text-sm text-foreground shadow-glass-sm transition placeholder:text-subtle-foreground hover:bg-surface/80 focus-visible:border-accent focus-visible:bg-surface/90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60 read-only:bg-fill/10 read-only:shadow-none aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger/20';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, leftIcon, rightSlot, type, ...props }, ref) => {
    if (!leftIcon && !rightSlot) {
      return (
        <input ref={ref} type={type ?? 'text'} className={cn(inputClasses, className)} {...props} />
      );
    }
    return (
      <div className="relative w-full">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle-foreground [&_svg]:size-4">
            {leftIcon}
          </span>
        )}
        <input
          ref={ref}
          type={type ?? 'text'}
          className={cn(inputClasses, leftIcon && 'pl-9', rightSlot && 'pr-10', className)}
          {...props}
        />
        {rightSlot && (
          <span className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center">
            {rightSlot}
          </span>
        )}
      </div>
    );
  },
);
Input.displayName = 'Input';
