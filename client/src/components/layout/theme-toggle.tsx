import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { THEMES, THEME_LABELS, type Theme } from '@crm/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';

const THEME_ICONS: Record<Theme, LucideIcon> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
};

function isTheme(value: string): value is Theme {
  return (THEMES as readonly string[]).includes(value);
}

/** Переключатель темы в шапке. */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const Icon = THEME_ICONS[theme];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Тема: ${THEME_LABELS[theme]}`}>
          <Icon className="!size-[18px]" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Оформление</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => {
            if (isTheme(value)) setTheme(value);
          }}
        >
          {THEMES.map((option) => {
            const OptionIcon = THEME_ICONS[option];
            return (
              <DropdownMenuRadioItem key={option} value={option}>
                <OptionIcon aria-hidden />
                {THEME_LABELS[option]}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Выбор темы сегментами — для профиля. */
export function ThemeSegmented() {
  const { theme, setTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Тема оформления" className="grid grid-cols-3 gap-2">
      {THEMES.map((option) => {
        const OptionIcon = THEME_ICONS[option];
        const active = option === theme;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(option)}
            className={cn(
              'flex flex-col items-center gap-2 rounded-xl border px-3 py-4 text-[13px] font-medium transition',
              active
                ? 'border-accent bg-accent/10 text-accent-text ring-4 ring-accent/15'
                : 'bg-surface/40 text-muted-foreground hover:bg-fill/10 hover:text-foreground',
            )}
          >
            <OptionIcon className="size-5" aria-hidden />
            {THEME_LABELS[option]}
          </button>
        );
      })}
    </div>
  );
}
