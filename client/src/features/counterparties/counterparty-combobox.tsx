import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Building2, Check, ChevronsUpDown, LoaderCircle, Search, X } from 'lucide-react';
import type { CounterpartyBrief } from '@crm/shared';
import { counterpartiesApi, counterpartyKeys } from '@/api/payments';
import { inputClasses } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';

interface CounterpartyComboboxProps {
  value: CounterpartyBrief | null;
  onChange: (value: CounterpartyBrief | null) => void;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-invalid'?: boolean;
  /** Дополнительные действия под списком; получают текст поиска и функцию закрытия. */
  footer?: (context: { search: string; close: () => void }) => ReactNode;
}

const LIMIT = 20;

/** Выбор контрагента из справочника с поиском по названию и ИНН. */
export function CounterpartyCombobox({
  value,
  onChange,
  placeholder = 'Выберите контрагента',
  clearable,
  disabled,
  id,
  className,
  'aria-invalid': invalid,
  footer,
}: CounterpartyComboboxProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);

  const params = { search: debounced, limit: LIMIT, page: 1 };
  const query = useQuery({
    queryKey: counterpartyKeys.list(params),
    queryFn: () => counterpartiesApi.list(params),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const items = query.data?.items ?? [];
  const close = () => setOpen(false);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <div className={cn('relative', className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            role="combobox"
            aria-expanded={open}
            aria-haspopup="listbox"
            aria-invalid={invalid}
            className={cn(inputClasses, 'items-center gap-2 text-left', clearable && 'pr-16')}
          >
            <Building2 className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
            <span className={cn('min-w-0 flex-1 truncate', !value && 'text-subtle-foreground')}>
              {value ? value.name : placeholder}
            </span>
            {value?.inn && (
              <span className="hidden shrink-0 text-xs tabular-nums text-subtle-foreground sm:inline">
                ИНН {value.inn}
              </span>
            )}
            <ChevronsUpDown className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        {clearable && value && !disabled && (
          <button
            type="button"
            aria-label="Сбросить контрагента"
            onClick={() => onChange(null)}
            className="absolute right-9 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/20 hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <PopoverContent className="w-[min(92vw,var(--radix-popover-trigger-width))] min-w-[280px] p-0">
        <div className="relative border-b p-2">
          <Search
            className="pointer-events-none absolute left-[18px] top-1/2 size-4 -translate-y-1/2 text-subtle-foreground"
            aria-hidden
          />
          <input
            autoFocus
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Название или ИНН"
            aria-label="Поиск контрагента"
            className={cn(inputClasses, 'h-9 pl-8')}
          />
        </div>
        <ul role="listbox" className="scrollbar-thin max-h-60 overflow-y-auto p-1">
          {query.isPending && (
            <li className="flex justify-center py-4">
              <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />
              <span className="sr-only">Загрузка</span>
            </li>
          )}
          {query.isSuccess && items.length === 0 && (
            <li className="px-3 py-4 text-center text-[13px] text-subtle-foreground">
              {debounced ? 'Ничего не нашли' : 'Справочник пуст'}
            </li>
          )}
          {items.map((item) => {
            const selected = item.id === value?.id;
            return (
              <li key={item.id} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange({
                      id: item.id,
                      name: item.name,
                      inn: item.inn,
                      archived: item.archived,
                    });
                    close();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition hover:bg-fill/15 focus-visible:bg-fill/15 focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.name}</span>
                    {item.inn && (
                      <span className="block text-xs tabular-nums text-subtle-foreground">
                        ИНН {item.inn}
                      </span>
                    )}
                  </span>
                  {selected && <Check className="size-4 shrink-0 text-accent-text" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
        {footer && (
          <div className="flex flex-col gap-0.5 border-t p-1">{footer({ search, close })}</div>
        )}
      </PopoverContent>
    </Popover>
  );
}
