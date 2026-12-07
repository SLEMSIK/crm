import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Check, ChevronsUpDown, LoaderCircle, Search, X } from 'lucide-react';
import { fullName, type EmployeeDto, type Role } from '@crm/shared';
import { employeesApi } from '@/api';
import { Avatar } from '@/components/ui/avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { inputClasses } from '@/components/ui/input';
import { useDebounce } from '@/hooks/useDebounce';
import { queryKeys } from '@/lib/queryClient';
import { cn } from '@/lib/utils';

interface BaseProps {
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  /** Показывать только сотрудников с этой ролью (отбор на сервере). */
  role?: Role;
  /** Показывать только сотрудников этого отдела (отбор на сервере). */
  departmentId?: string;
  'aria-invalid'?: boolean;
}

interface SingleProps extends BaseProps {
  multiple?: false;
  value: string | null;
  onChange: (value: string | null) => void;
  clearable?: boolean;
}

interface MultipleProps extends BaseProps {
  multiple: true;
  value: string[];
  onChange: (value: string[]) => void;
}

export type UserSelectProps = SingleProps | MultipleProps;

const SEARCH_LIMIT = 50;

/** Выбор пользователя: поиск по ФИО и email, аватарки, один или несколько, выбранные — чипами. */
export function UserSelect(props: UserSelectProps) {
  const {
    placeholder = 'Выберите сотрудника',
    disabled,
    id,
    className,
    role,
    departmentId,
  } = props;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 250);

  const selectedIds = useMemo(
    () => (props.multiple ? props.value : props.value ? [props.value] : []),
    [props.multiple, props.value],
  );

  const listQuery = useQuery({
    queryKey: queryKeys.employees({
      search: debouncedSearch,
      limit: SEARCH_LIMIT,
      role,
      departmentId,
      scope: 'select',
    }),
    queryFn: () =>
      employeesApi.list({ search: debouncedSearch, limit: SEARCH_LIMIT, role, departmentId }),
    enabled: open,
    placeholderData: keepPreviousData,
  });

  const selectedQuery = useQuery({
    queryKey: queryKeys.employees({ ids: selectedIds, scope: 'selected' }),
    queryFn: () => employeesApi.list({ ids: selectedIds.join(','), limit: 100 }),
    enabled: selectedIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });

  const candidates = useMemo(() => listQuery.data?.items ?? [], [listQuery.data]);

  const selected = useMemo(() => {
    const known = new Map<string, EmployeeDto>();
    for (const item of selectedQuery.data?.items ?? []) known.set(item.id, item);
    for (const item of listQuery.data?.items ?? []) known.set(item.id, item);
    return selectedIds.flatMap((selectedId) => {
      const item = known.get(selectedId);
      return item ? [item] : [];
    });
  }, [selectedIds, selectedQuery.data, listQuery.data]);

  const toggle = (employee: EmployeeDto) => {
    if (props.multiple) {
      props.onChange(
        props.value.includes(employee.id)
          ? props.value.filter((value) => value !== employee.id)
          : [...props.value, employee.id],
      );
    } else {
      props.onChange(employee.id);
      setOpen(false);
    }
  };

  const remove = (employeeId: string) => {
    if (props.multiple) props.onChange(props.value.filter((value) => value !== employeeId));
    else props.onChange(null);
  };

  const single = !props.multiple ? selected[0] : undefined;
  const clearable = !props.multiple && props.clearable !== false;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
    >
      <div className="relative">
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            role="combobox"
            aria-expanded={open}
            aria-invalid={props['aria-invalid']}
            className={cn(
              inputClasses,
              'h-auto min-h-10 items-center gap-2 py-1.5 pr-9 text-left',
              className,
            )}
          >
            {props.multiple ? (
              selected.length > 0 ? (
                <span className="flex flex-1 flex-wrap gap-1.5">
                  {selected.map((employee) => (
                    <span
                      key={employee.id}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-fill/15 py-0.5 pl-0.5 pr-1 text-[13px]"
                    >
                      <Avatar user={employee} size="xs" />
                      <span className="truncate">{fullName(employee)}</span>
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={`Убрать: ${fullName(employee)}`}
                        className="flex size-4 items-center justify-center rounded-full text-subtle-foreground transition hover:bg-fill/30 hover:text-foreground"
                        onClick={(event) => {
                          event.stopPropagation();
                          event.preventDefault();
                          remove(employee.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.stopPropagation();
                            event.preventDefault();
                            remove(employee.id);
                          }
                        }}
                      >
                        <X className="size-3" aria-hidden />
                      </span>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="flex-1 truncate text-subtle-foreground">{placeholder}</span>
              )
            ) : single ? (
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <Avatar user={single} size="xs" />
                <span className="truncate">{fullName(single)}</span>
              </span>
            ) : (
              <span className="flex-1 truncate text-subtle-foreground">
                {selectedIds.length > 0 && selectedQuery.isPending ? 'Загрузка…' : placeholder}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center">
          {clearable && single && !disabled ? (
            <button
              type="button"
              aria-label="Очистить"
              className="flex size-6 items-center justify-center rounded-full text-subtle-foreground transition hover:bg-fill/20 hover:text-foreground"
              onClick={() => remove(single.id)}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : (
            <ChevronsUpDown
              className="pointer-events-none mr-1 size-4 text-subtle-foreground"
              aria-hidden
            />
          )}
        </span>
      </div>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0">
        <Command shouldFilter={false} label="Поиск сотрудника">
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder="Поиск по ФИО или email"
              className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
            />
            {listQuery.isFetching && (
              <LoaderCircle className="size-4 animate-spin text-subtle-foreground" aria-hidden />
            )}
          </div>
          <Command.List className="scrollbar-thin max-h-64 overflow-y-auto p-1">
            {listQuery.isPending ? (
              <Command.Loading>
                <span className="block px-3 py-6 text-center text-sm text-muted-foreground">
                  Загрузка…
                </span>
              </Command.Loading>
            ) : listQuery.isError ? (
              <p className="px-3 py-6 text-center text-sm text-danger-text">
                Не удалось загрузить список
              </p>
            ) : (
              <>
                <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
                  Никого не нашли
                </Command.Empty>
                {candidates.map((employee) => {
                  const isSelected = selectedIds.includes(employee.id);
                  return (
                    <Command.Item
                      key={employee.id}
                      value={employee.id}
                      onSelect={() => toggle(employee)}
                      className="flex cursor-default select-none items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-sm outline-none data-[selected=true]:bg-accent/15"
                    >
                      <Avatar user={employee} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{fullName(employee)}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {employee.position || employee.email}
                        </span>
                      </span>
                      {isSelected && (
                        <Check className="size-4 shrink-0 text-accent-text" aria-hidden />
                      )}
                    </Command.Item>
                  );
                })}
              </>
            )}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
