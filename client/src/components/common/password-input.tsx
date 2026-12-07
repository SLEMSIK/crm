import { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { passwordStrength } from '@crm/shared';
import { Input, type InputProps } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'rightSlot'>>(
  (props, ref) => {
    const [visible, setVisible] = useState(false);
    return (
      <Input
        ref={ref}
        type={visible ? 'text' : 'password'}
        rightSlot={
          <button
            type="button"
            onClick={() => setVisible((value) => !value)}
            className="flex size-8 items-center justify-center rounded-sm text-subtle-foreground transition hover:text-foreground"
            aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
            aria-pressed={visible}
          >
            {visible ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
          </button>
        }
        {...props}
      />
    );
  },
);
PasswordInput.displayName = 'PasswordInput';

const STRENGTH = [
  { label: '', bar: 'bg-fill/20', text: 'text-subtle-foreground' },
  { label: 'Слабый', bar: 'bg-danger', text: 'text-danger-text' },
  { label: 'Средний', bar: 'bg-warning', text: 'text-warning-text' },
  { label: 'Хороший', bar: 'bg-success', text: 'text-success-text' },
  { label: 'Надёжный', bar: 'bg-success', text: 'text-success-text' },
] as const;

/** Индикатор надёжности пароля. */
export function PasswordStrength({ password }: { password: string }) {
  const score = passwordStrength(password);
  const level = STRENGTH[score];
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1" aria-hidden>
        {[1, 2, 3, 4].map((step) => (
          <span
            key={step}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors',
              step <= score ? level.bar : 'bg-fill/20',
            )}
          />
        ))}
      </div>
      <span className={cn('min-w-16 text-right text-xs font-medium', level.text)}>
        {level.label || 'Надёжность'}
      </span>
    </div>
  );
}
