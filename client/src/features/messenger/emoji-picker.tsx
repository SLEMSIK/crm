import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import sheetUrl from '@/assets/emoji/twitter-64.png';

interface PickerProps {
  data: unknown;
  i18n: unknown;
  set: 'twitter';
  getSpritesheetURL: () => string;
  locale: string;
  theme: 'light' | 'dark';
  previewPosition: 'none';
  skinTonePosition: 'none' | 'search';
  maxFrequentRows: number;
  perLine: number;
  autoFocus: boolean;
  onEmojiSelect: (emoji: { native?: string }) => void;
}

interface Loaded {
  Picker: ComponentType<PickerProps>;
  data: unknown;
  i18n: unknown;
}

let cache: Promise<Loaded> | null = null;

/**
 * Набор эмодзи тяжёлый — грузится только при первом открытии.
 * Картинки берутся из своего листа (Twemoji), а не из системного шрифта:
 * так набор выглядит одинаково и не пустеет там, где в системе нет цветных эмодзи.
 */
function loadPicker(): Promise<Loaded> {
  cache ??= Promise.all([
    import('@emoji-mart/react'),
    import('@emoji-mart/data/sets/15/twitter.json'),
    import('@emoji-mart/data/i18n/ru.json'),
  ])
    .then(([picker, data, i18n]) => ({
      Picker: picker.default as ComponentType<PickerProps>,
      data: data.default,
      i18n: i18n.default,
    }))
    .catch((error: unknown) => {
      cache = null;
      throw error;
    });
  return cache;
}

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  /** Кнопка, открывающая набор. */
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
}

/** Полный набор эмодзи во всплывающем окне. */
export function EmojiPicker({ onSelect, children, side = 'top', align = 'end' }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || loaded) return;
    let alive = true;
    setFailed(false);
    loadPicker()
      .then((result) => {
        if (alive) setLoaded(result);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [open, loaded]);

  const dark = document.documentElement.classList.contains('dark');
  const narrow = window.innerWidth < 400;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        collisionPadding={8}
        className="msg-emoji w-auto overflow-hidden p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {loaded ? (
          <loaded.Picker
            data={loaded.data}
            i18n={loaded.i18n}
            set="twitter"
            getSpritesheetURL={() => sheetUrl}
            locale="ru"
            theme={dark ? 'dark' : 'light'}
            previewPosition="none"
            skinTonePosition="none"
            maxFrequentRows={2}
            perLine={narrow ? 7 : 8}
            autoFocus={false}
            onEmojiSelect={(emoji) => {
              if (emoji.native) onSelect(emoji.native);
              setOpen(false);
            }}
          />
        ) : (
          <div className="flex h-40 w-64 items-center justify-center text-sm text-muted-foreground">
            {failed ? (
              'Не удалось загрузить эмодзи'
            ) : (
              <LoaderCircle className="size-5 animate-spin" aria-label="Загрузка" />
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
