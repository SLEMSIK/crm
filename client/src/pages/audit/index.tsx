import { Fragment, useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronDown, FileSpreadsheet, ScrollText, Search, SearchX, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITIES,
  AUDIT_ENTITY_LABELS,
  DAY_MS,
  type AuditAction,
  type AuditEntity,
  type AuditListParams,
  type AuditLogDto,
} from '@crm/shared';
import { auditApi, auditKeys } from '@/api/system';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { PageHeader } from '@/components/common/page-header';
import { UserCell } from '@/components/common/user-cell';
import { UserSelect } from '@/components/common/user-select';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { SimpleSelect } from '@/components/ui/select';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDateTime } from '@/lib/dates';
import { downloadBlob } from '@/lib/download';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';

const ALL = 'all';
const PAGE_SIZE = 30;
const COLUMNS = 7;

const ENTITY_OPTIONS = [
  { value: ALL, label: 'Все объекты' },
  ...AUDIT_ENTITIES.map((value) => ({ value, label: AUDIT_ENTITY_LABELS[value] })),
];
const ACTION_OPTIONS = [
  { value: ALL, label: 'Все действия' },
  ...AUDIT_ACTIONS.map((value) => ({ value, label: AUDIT_ACTION_LABELS[value] })),
];

const ACTION_VARIANT: Partial<Record<AuditAction, BadgeVariant>> = {
  create: 'success',
  invite_create: 'success',
  invite_use: 'success',
  delete: 'danger',
  login_failed: 'danger',
  block: 'danger',
  invite_revoke: 'danger',
  comment_delete: 'danger',
  time_delete: 'danger',
  detach: 'danger',
  status_change: 'accent',
  login: 'accent',
  unblock: 'accent',
  password_reset: 'warning',
  password_change: 'warning',
};

interface Filters {
  search: string;
  actorId: string | null;
  entityType: AuditEntity | null;
  action: AuditAction | null;
  from: Date | null;
  to: Date | null;
}

const EMPTY_FILTERS: Filters = {
  search: '',
  actorId: null,
  entityType: null,
  action: null,
  from: null,
  to: null,
};

function showValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.length > 0 ? value.map(showValue).join(', ') : '—';
  return JSON.stringify(value);
}

function Details({ entry }: { entry: AuditLogDto }) {
  const changes = entry.changes ? Object.entries(entry.changes) : [];
  return (
    <div className="flex flex-col gap-3 px-5 py-4 text-[13px]">
      <p className="text-muted-foreground">{entry.summary || 'Без описания'}</p>
      {changes.length > 0 ? (
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[minmax(120px,200px)_1fr]">
          {changes.map(([field, change]) => (
            <Fragment key={field}>
              <dt className="break-words font-medium text-subtle-foreground">{field}</dt>
              <dd className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="break-words text-muted-foreground line-through decoration-border/40">
                  {showValue(change.from)}
                </span>
                <span aria-hidden className="text-subtle-foreground">
                  →
                </span>
                <span className="sr-only">стало</span>
                <span className="break-words font-medium">{showValue(change.to)}</span>
              </dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        <p className="text-subtle-foreground">Изменённых полей нет</p>
      )}
      {entry.entityId && (
        <p className="break-all text-xs text-subtle-foreground">ID объекта: {entry.entityId}</p>
      )}
    </div>
  );
}

export default function AuditPage() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const search = useDebounce(filters.search.trim(), 300);

  const patch = (changes: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...changes }));
    setPage(1);
    setExpanded(null);
  };

  const params: AuditListParams = {
    search,
    actorId: filters.actorId ?? undefined,
    entityType: filters.entityType ?? undefined,
    action: filters.action ?? undefined,
    from: filters.from?.toISOString(),
    // «По» — включительно: до последней миллисекунды выбранного московского дня.
    to: filters.to ? new Date(filters.to.getTime() + DAY_MS - 1).toISOString() : undefined,
  };

  const query = useQuery({
    queryKey: auditKeys.list({ ...params, page }),
    queryFn: () => auditApi.list({ ...params, page, limit: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });

  const exportXlsx = useMutation({
    mutationFn: () => auditApi.exportXlsx(params),
    onSuccess: ({ blob, fileName }) => downloadBlob(blob, fileName),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось выгрузить журнал')),
  });

  const items = query.data?.items ?? [];
  const hasFilters =
    filters.search !== '' ||
    filters.actorId !== null ||
    filters.entityType !== null ||
    filters.action !== null ||
    filters.from !== null ||
    filters.to !== null;

  return (
    <>
      <PageHeader
        title="Журнал действий"
        description="Записи нельзя изменить или удалить"
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={exportXlsx.isPending}
            onClick={() => exportXlsx.mutate()}
          >
            <FileSpreadsheet aria-hidden />
            Excel
          </Button>
        }
      />

      <div className="mb-4 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_repeat(2,minmax(0,0.8fr))]">
        <Input
          type="search"
          leftIcon={<Search aria-hidden />}
          placeholder="Поиск по тексту"
          aria-label="Поиск по тексту записи"
          value={filters.search}
          onChange={(event) => patch({ search: event.target.value })}
        />
        <UserSelect
          value={filters.actorId}
          onChange={(actorId) => patch({ actorId })}
          placeholder="Все пользователи"
          clearable
        />
        <SimpleSelect
          aria-label="Тип объекта"
          value={filters.entityType ?? ALL}
          onValueChange={(value) =>
            patch({ entityType: value === ALL ? null : (value as AuditEntity) })
          }
          options={ENTITY_OPTIONS}
        />
        <SimpleSelect
          aria-label="Действие"
          value={filters.action ?? ALL}
          onValueChange={(value) =>
            patch({ action: value === ALL ? null : (value as AuditAction) })
          }
          options={ACTION_OPTIONS}
        />
        <DateTimePicker
          withTime={false}
          placeholder="С даты"
          value={filters.from}
          onChange={(from) => patch({ from })}
        />
        <DateTimePicker
          withTime={false}
          placeholder="По дату"
          value={filters.to}
          onChange={(to) => patch({ to })}
        />
      </div>

      {hasFilters && (
        <div className="mb-3">
          <Button variant="ghost" size="sm" onClick={() => patch(EMPTY_FILTERS)}>
            <X aria-hidden />
            Сбросить фильтры
          </Button>
        </div>
      )}

      <GlassPanel className="overflow-hidden">
        <TableContainer>
          <Table className="min-w-[920px]">
            <thead>
              <tr>
                <Th className="w-10">
                  <span className="sr-only">Подробности</span>
                </Th>
                <Th>Дата и время</Th>
                <Th>Пользователь</Th>
                <Th>Действие</Th>
                <Th>Тип объекта</Th>
                <Th>Объект</Th>
                <Th>IP-адрес</Th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <TableSkeleton columns={COLUMNS} rows={8} />
              ) : (
                items.map((entry) => {
                  const open = expanded === entry.id;
                  return (
                    <Fragment key={entry.id}>
                      <Tr className={cn(open && 'bg-fill/[0.07]')}>
                        <Td className="pr-0">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-expanded={open}
                            aria-label={open ? 'Скрыть подробности' : 'Показать подробности'}
                            onClick={() => setExpanded(open ? null : entry.id)}
                          >
                            <ChevronDown
                              className={cn('transition-transform', open && 'rotate-180')}
                              aria-hidden
                            />
                          </Button>
                        </Td>
                        <Td className="whitespace-nowrap tabular-nums">
                          {formatDateTime(entry.createdAt)}
                        </Td>
                        <Td>
                          {entry.actor ? (
                            <UserCell user={entry.actor} />
                          ) : (
                            <span className="text-subtle-foreground">Система</span>
                          )}
                        </Td>
                        <Td>
                          <Badge variant={ACTION_VARIANT[entry.action] ?? 'neutral'}>
                            {AUDIT_ACTION_LABELS[entry.action] ?? entry.action}
                          </Badge>
                        </Td>
                        <Td className="whitespace-nowrap text-muted-foreground">
                          {AUDIT_ENTITY_LABELS[entry.entityType] ?? entry.entityType}
                        </Td>
                        <Td className="max-w-[360px]">
                          {entry.link ? (
                            <Link
                              to={entry.link}
                              className="line-clamp-2 text-accent-text underline-offset-4 hover:underline"
                            >
                              {entry.summary || 'Открыть'}
                            </Link>
                          ) : (
                            <span className="line-clamp-2">{entry.summary || '—'}</span>
                          )}
                        </Td>
                        <Td className="whitespace-nowrap tabular-nums text-muted-foreground">
                          {entry.ip ?? '—'}
                        </Td>
                      </Tr>
                      {open && (
                        <tr className="border-b bg-fill/[0.04] last:border-b-0">
                          <td colSpan={COLUMNS} className="p-0">
                            <Details entry={entry} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </Table>
        </TableContainer>
        {query.isError ? (
          <EmptyState
            icon={ScrollText}
            title="Не удалось загрузить журнал"
            description={getErrorMessage(query.error)}
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : (
          !query.isPending &&
          items.length === 0 && (
            <EmptyState
              icon={hasFilters ? SearchX : ScrollText}
              title={hasFilters ? 'Ничего не найдено' : 'Журнал пуст'}
              description={
                hasFilters
                  ? 'Измените фильтры или сбросьте их.'
                  : 'Записи появятся после первых действий.'
              }
            />
          )
        )}
      </GlassPanel>

      <Pagination
        page={page}
        limit={PAGE_SIZE}
        total={query.data?.total ?? 0}
        onPageChange={(next) => {
          setPage(next);
          setExpanded(null);
        }}
      />
    </>
  );
}
