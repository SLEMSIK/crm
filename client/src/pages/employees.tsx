import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LayoutGrid, List, Mail, MessageCircle, Phone, Search, SearchX, Users } from 'lucide-react';
import { ROLE_LABELS, fullName, type EmployeeDto } from '@crm/shared';
import { departmentsApi, employeesApi } from '@/api';
import { PageHeader } from '@/components/common/page-header';
import { UserCell } from '@/components/common/user-cell';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { SimpleSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { useOpenDirect } from '@/features/messenger/hooks';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';
import { cn, phoneHref } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const PAGE_SIZE = 24;
const ALL = 'all';

export default function EmployeesPage() {
  const view = useUiStore((state) => state.employeesView);
  const setView = useUiStore((state) => state.setEmployeesView);
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState(ALL);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<EmployeeDto | null>(null);
  const debouncedSearch = useDebounce(search.trim());
  const openDirect = useOpenDirect();

  // Ссылка вида /employees?employee=<id> (из глобального поиска) открывает карточку.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedId = searchParams.get('employee');
  const linked = useQuery({
    queryKey: ['employees', 'card', linkedId],
    queryFn: () => employeesApi.get(linkedId ?? ''),
    enabled: linkedId !== null,
    retry: false,
  });
  useEffect(() => {
    if (linked.data) setSelected(linked.data);
  }, [linked.data]);
  const closeCard = () => {
    setSelected(null);
    if (linkedId !== null) setSearchParams({}, { replace: true });
  };

  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });

  const params = {
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch,
    departmentId: departmentId === ALL ? undefined : departmentId,
  };
  const employees = useQuery({
    queryKey: queryKeys.employees(params),
    queryFn: () => employeesApi.list(params),
    placeholderData: keepPreviousData,
  });

  const items = employees.data?.items ?? [];
  const filtered = debouncedSearch !== '' || departmentId !== ALL;

  const departmentOptions = [
    { value: ALL, label: 'Все отделы' },
    ...(departments.data ?? []).map((department) => ({
      value: department.id,
      label: department.name,
    })),
    { value: 'none', label: 'Без отдела' },
  ];

  return (
    <>
      <PageHeader
        title="Сотрудники"
        description={
          employees.data ? `Всего: ${employees.data.total.toLocaleString('ru-RU')}` : undefined
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="min-w-[200px] flex-1 sm:max-w-sm">
          <Input
            type="search"
            leftIcon={<Search aria-hidden />}
            placeholder="Поиск по ФИО или email"
            aria-label="Поиск сотрудников"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <SimpleSelect
          className="w-full sm:w-52"
          aria-label="Отдел"
          value={departmentId}
          onValueChange={(value) => {
            setDepartmentId(value);
            setPage(1);
          }}
          options={departmentOptions}
        />
        <div
          role="radiogroup"
          aria-label="Вид списка"
          className="ml-auto inline-flex gap-0.5 rounded-lg bg-fill/15 p-1"
        >
          {(
            [
              { value: 'cards', label: 'Карточки', icon: LayoutGrid },
              { value: 'table', label: 'Таблица', icon: List },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={view === option.value}
              aria-label={option.label}
              onClick={() => setView(option.value)}
              className={cn(
                'flex size-8 items-center justify-center rounded-[9px] text-muted-foreground transition',
                view === option.value && 'bg-surface/90 text-foreground shadow-glass-sm',
              )}
            >
              <option.icon className="size-4" aria-hidden />
            </button>
          ))}
        </div>
      </div>

      {employees.isError ? (
        <GlassPanel>
          <EmptyState
            icon={SearchX}
            title="Не удалось загрузить список"
            description={getErrorMessage(employees.error)}
            action={
              <Button variant="secondary" onClick={() => void employees.refetch()}>
                Повторить
              </Button>
            }
          />
        </GlassPanel>
      ) : !employees.isPending && items.length === 0 ? (
        <GlassPanel>
          <EmptyState
            icon={filtered ? SearchX : Users}
            title={filtered ? 'Никого не нашли' : 'Сотрудников пока нет'}
            description={
              filtered
                ? 'Попробуйте изменить запрос или сбросить фильтр по отделу.'
                : 'Здесь появятся коллеги, как только они зарегистрируются по приглашению.'
            }
          />
        </GlassPanel>
      ) : view === 'cards' ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {employees.isPending
            ? Array.from({ length: 8 }, (_, index) => (
                <li key={index}>
                  <GlassPanel tone="subtle" className="flex items-center gap-4 p-4">
                    <Skeleton className="size-14 rounded-full" />
                    <div className="flex flex-1 flex-col gap-2">
                      <Skeleton className="h-4 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </GlassPanel>
                </li>
              ))
            : items.map((employee) => (
                <li key={employee.id}>
                  <div className="glass-subtle relative flex w-full items-center gap-4 rounded-2xl p-4 transition hover:-translate-y-0.5 hover:shadow-glass">
                    {/* Вся плитка открывает карточку; аватар поверх неё — личный чат. */}
                    <button
                      type="button"
                      onClick={() => setSelected(employee)}
                      aria-label={`Профиль: ${fullName(employee)}`}
                      className="absolute inset-0 rounded-2xl"
                    />
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void openDirect(employee.id);
                      }}
                      aria-label={`Написать: ${fullName(employee)}`}
                      title="Написать"
                      className="relative shrink-0 rounded-full transition hover:opacity-85"
                    >
                      <Avatar user={employee} size="lg" />
                    </button>
                    <span className="pointer-events-none relative min-w-0 flex-1">
                      <span className="block truncate font-semibold">{fullName(employee)}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">
                        {employee.position || ROLE_LABELS[employee.role]}
                      </span>
                      <span className="mt-0.5 block truncate text-[13px] text-subtle-foreground">
                        {employee.departmentName ?? 'Без отдела'}
                      </span>
                    </span>
                  </div>
                </li>
              ))}
        </ul>
      ) : (
        <GlassPanel className="overflow-hidden">
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <Th>Сотрудник</Th>
                  <Th>Должность</Th>
                  <Th>Отдел</Th>
                  <Th>Роль</Th>
                  <Th>Телефон</Th>
                </tr>
              </thead>
              <tbody>
                {employees.isPending ? (
                  <TableSkeleton columns={5} />
                ) : (
                  items.map((employee) => (
                    <Tr
                      key={employee.id}
                      className="cursor-pointer"
                      tabIndex={0}
                      onClick={() => setSelected(employee)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') setSelected(employee);
                      }}
                    >
                      <Td className="min-w-[220px]">
                        <UserCell user={employee} size="sm" />
                      </Td>
                      <Td className="whitespace-nowrap">{employee.position || '—'}</Td>
                      <Td className="whitespace-nowrap">{employee.departmentName ?? '—'}</Td>
                      <Td>
                        <Badge>{ROLE_LABELS[employee.role]}</Badge>
                      </Td>
                      <Td className="whitespace-nowrap tabular-nums">{employee.phone || '—'}</Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        </GlassPanel>
      )}

      {employees.data && (
        <Pagination
          page={employees.data.page}
          limit={employees.data.limit}
          total={employees.data.total}
          onPageChange={setPage}
        />
      )}

      <EmployeeProfileModal employee={selected} onClose={closeCard} />
    </>
  );
}

function EmployeeProfileModal({
  employee,
  onClose,
}: {
  employee: EmployeeDto | null;
  onClose: () => void;
}) {
  const me = useCurrentUser();
  const openDirect = useOpenDirect();
  const [opening, setOpening] = useState(false);
  return (
    <Modal
      open={employee !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Профиль сотрудника"
      size="sm"
    >
      {employee && (
        <div className="flex flex-col items-center text-center">
          <button
            type="button"
            onClick={() => void openDirect(employee.id)}
            aria-label="Написать"
            title="Написать"
            className="rounded-full transition hover:opacity-85"
          >
            <Avatar user={employee} size="xl" />
          </button>
          <h3 className="mt-4 text-xl font-bold">{fullName(employee)}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {employee.position || 'Должность не указана'}
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            <Badge variant="accent">{ROLE_LABELS[employee.role]}</Badge>
            <Badge>{employee.departmentName ?? 'Без отдела'}</Badge>
          </div>
          <Button
            className="mt-5 w-full"
            loading={opening}
            onClick={() => {
              setOpening(true);
              void openDirect(employee.id).finally(() => setOpening(false));
            }}
          >
            <MessageCircle aria-hidden />
            {employee.id === me.id ? 'Избранное' : 'Написать'}
          </Button>
          <div className="mt-4 flex w-full flex-col gap-2 text-left">
            {employee.phone ? (
              <ContactLink
                href={phoneHref(employee.phone)}
                icon={Phone}
                label="Телефон"
                value={employee.phone}
              />
            ) : (
              <ContactLink icon={Phone} label="Телефон" value="Не указан" />
            )}
            <ContactLink
              href={`mailto:${employee.email}`}
              icon={Mail}
              label="Email"
              value={employee.email}
            />
          </div>
        </div>
      )}
    </Modal>
  );
}

function ContactLink({
  href,
  icon: Icon,
  label,
  value,
}: {
  href?: string;
  icon: typeof Phone;
  label: string;
  value: string;
}) {
  const content = (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent-text">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-subtle-foreground">{label}</span>
        <span className={cn('block truncate text-sm font-medium', href && 'text-accent-text')}>
          {value}
        </span>
      </span>
    </>
  );
  const classes = 'flex items-center gap-3 rounded-xl border bg-surface/40 px-3 py-2.5';
  return href ? (
    <a href={href} className={cn(classes, 'transition hover:bg-accent/5')}>
      {content}
    </a>
  ) : (
    <div className={classes}>{content}</div>
  );
}
