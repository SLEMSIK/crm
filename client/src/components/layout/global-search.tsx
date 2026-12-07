import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  CheckSquare,
  Loader2,
  Receipt,
  Search,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  PAYMENT_STATUS_LABELS,
  ROLE_LABELS,
  TASK_STATUS_LABELS,
  formatMoney,
  fullName,
} from '@crm/shared';
import { employeesApi } from '@/api';
import { counterpartiesApi, paymentsApi } from '@/api/payments';
import { tasksApi } from '@/api/tasks';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { useDebounce } from '@/hooks/useDebounce';
import { cn } from '@/lib/utils';

const MIN_LENGTH = 2;
const PER_GROUP = 5;

interface SearchItem {
  key: string;
  title: string;
  subtitle: string;
  to: string;
}

interface SearchGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Ссылка «Показать все» — раздел с тем же запросом, если он его принимает. */
  items: SearchItem[];
  total: number;
}

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.userAgent);

/** Глобальный поиск в шапке: задачи, заявки, контрагенты и сотрудники. Права проверяет сервер. */
export function GlobalSearch() {
  const navigate = useNavigate();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const term = useDebounce(value.trim(), 250);
  const enabled = term.length >= MIN_LENGTH;

  const tasks = useQuery({
    queryKey: ['global-search', 'tasks', term],
    queryFn: () => tasksApi.list({ search: term, statusGroup: 'all', page: 1, limit: PER_GROUP }),
    enabled,
  });
  const payments = useQuery({
    queryKey: ['global-search', 'payments', term],
    queryFn: () => paymentsApi.list({ search: term, page: 1, limit: PER_GROUP }),
    enabled,
  });
  const counterparties = useQuery({
    queryKey: ['global-search', 'counterparties', term],
    queryFn: () => counterpartiesApi.list({ search: term, page: 1, limit: PER_GROUP }),
    enabled,
  });
  const employees = useQuery({
    queryKey: ['global-search', 'employees', term],
    queryFn: () => employeesApi.list({ search: term, page: 1, limit: PER_GROUP }),
    enabled,
  });

  const groups = useMemo<SearchGroup[]>(() => {
    const result: SearchGroup[] = [
      {
        id: 'tasks',
        label: 'Задачи',
        icon: CheckSquare,
        total: tasks.data?.total ?? 0,
        items: (tasks.data?.items ?? []).map((task) => ({
          key: `task-${task.id}`,
          title: task.title,
          subtitle: [
            TASK_STATUS_LABELS[task.status],
            task.assignees.map((user) => fullName(user)).join(', '),
          ]
            .filter(Boolean)
            .join(' · '),
          to: `/tasks/${task.id}`,
        })),
      },
      {
        id: 'payments',
        label: 'Заявки на оплату',
        icon: Receipt,
        total: payments.data?.total ?? 0,
        items: (payments.data?.items ?? []).map((payment) => ({
          key: `payment-${payment.id}`,
          title: `${payment.number} · ${payment.counterpartyName || 'Без контрагента'}`,
          subtitle: `${formatMoney(payment.total, payment.currency)} · ${PAYMENT_STATUS_LABELS[payment.status]}`,
          to: `/payments?request=${payment.id}`,
        })),
      },
      {
        id: 'counterparties',
        label: 'Контрагенты',
        icon: Building2,
        total: counterparties.data?.total ?? 0,
        items: (counterparties.data?.items ?? []).map((counterparty) => ({
          key: `counterparty-${counterparty.id}`,
          title: counterparty.name,
          subtitle: counterparty.inn ? `ИНН ${counterparty.inn}` : 'ИНН не указан',
          to: `/counterparties/${counterparty.id}`,
        })),
      },
      {
        id: 'employees',
        label: 'Сотрудники',
        icon: Users,
        total: employees.data?.total ?? 0,
        items: (employees.data?.items ?? []).map((employee) => ({
          key: `employee-${employee.id}`,
          title: fullName(employee) || employee.email,
          subtitle: [employee.position || ROLE_LABELS[employee.role], employee.departmentName]
            .filter(Boolean)
            .join(' · '),
          to: `/employees?employee=${employee.id}`,
        })),
      },
    ];
    return result.filter((group) => group.items.length > 0);
  }, [tasks.data, payments.data, counterparties.data, employees.data]);

  const items = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const queries = [tasks, payments, counterparties, employees];
  const loading = enabled && queries.some((query) => query.isFetching);
  const failed = enabled && queries.every((query) => query.isError);
  const waiting = value.trim() !== term;

  // Новый запрос — выделение возвращается к первой строке.
  useEffect(() => setActive(0), [term]);

  // ⌘K / Ctrl+K ставит курсор в поиск с любой страницы.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const go = (item: SearchItem) => {
    setOpen(false);
    setValue('');
    inputRef.current?.blur();
    void navigate(item.to);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (open) setOpen(false);
      else inputRef.current?.blur();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (items.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + items.length) % items.length);
      return;
    }
    if (event.key === 'Enter') {
      const item = items[active];
      if (open && item) {
        event.preventDefault();
        go(item);
      }
    }
  };

  const showPanel = open && value.trim().length > 0;
  const activeKey = items[active]?.key;

  let status: string | null = null;
  if (value.trim().length < MIN_LENGTH) status = 'Введите не меньше двух символов';
  else if (failed) status = 'Не удалось выполнить поиск. Попробуйте ещё раз';
  else if (items.length === 0) status = loading || waiting ? 'Ищу…' : 'Ничего не найдено';

  return (
    <Popover open={showPanel} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          ref={anchorRef}
          className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md bg-fill/10 px-3 text-sm transition focus-within:bg-fill/15 focus-within:ring-2 focus-within:ring-primary/40"
        >
          {loading ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-subtle-foreground" aria-hidden />
          ) : (
            <Search className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
          )}
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-label="Глобальный поиск"
            aria-expanded={showPanel}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showPanel && activeKey ? `${listId}-${activeKey}` : undefined}
            autoComplete="off"
            placeholder="Поиск: задачи, заявки, контрагенты, сотрудники"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            className="min-w-0 flex-1 truncate bg-transparent text-foreground outline-none placeholder:text-subtle-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd className="hidden rounded-[6px] border bg-surface/60 px-1.5 py-0.5 font-sans text-[11px] font-medium text-subtle-foreground sm:inline">
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        </div>
      </PopoverAnchor>

      <PopoverContent
        align="start"
        sideOffset={10}
        className="max-h-[min(70vh,520px)] w-[var(--radix-popover-trigger-width)] min-w-[280px] overflow-y-auto p-2"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          // Клик по самому полю не должен закрывать список.
          if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
        }}
      >
        <div id={listId} role="listbox" aria-label="Результаты поиска">
          {status ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground" role="status">
              {status}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.id} role="group" aria-label={group.label} className="mb-1 last:mb-0">
                <div className="flex items-center gap-2 px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-subtle-foreground">
                  <group.icon className="size-3.5" aria-hidden />
                  <span>{group.label}</span>
                  {group.total > group.items.length && (
                    <span className="ml-auto normal-case tracking-normal">
                      показано {group.items.length} из {group.total}
                    </span>
                  )}
                </div>
                {group.items.map((item) => {
                  const selected = item.key === activeKey;
                  return (
                    <button
                      key={item.key}
                      id={`${listId}-${item.key}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      tabIndex={-1}
                      // Фокус остаётся в поле ввода, иначе список закроется раньше клика.
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(items.indexOf(item))}
                      onClick={() => go(item)}
                      className={cn(
                        'flex w-full min-w-0 flex-col items-start rounded-lg px-3 py-2 text-left transition',
                        selected ? 'bg-primary/15' : 'hover:bg-fill/10',
                      )}
                    >
                      <span className="w-full truncate text-sm font-medium text-foreground">
                        {item.title}
                      </span>
                      {item.subtitle && (
                        <span className="w-full truncate text-xs text-muted-foreground">
                          {item.subtitle}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
