import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Building2,
  Pencil,
  Plus,
  Search,
  SearchX,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  COUNTERPARTY_TYPE_LABELS,
  PAYMENT_STATUSES,
  PAYMENT_STATUS_LABELS,
  fullName,
  type CounterpartyDetail,
  type CounterpartyListParams,
  type CounterpartySortField,
} from '@crm/shared';
import { counterpartiesApi, counterpartyKeys, paymentKeys } from '@/api/payments';
import { PageHeader } from '@/components/common/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CounterpartyFormModal } from '@/features/counterparties/counterparty-form-modal';
import { SortTh } from '@/features/payments/payment-bits';
import { PaymentFormModal } from '@/features/payments/payment-form-modal';
import { PaymentHosts } from '@/features/payments/payment-hosts';
import { STATUS_DOT, formatTotals } from '@/features/payments/payment-meta';
import { usePaymentCard } from '@/features/payments/payment-nav';
import { PaymentsTable } from '@/features/payments/table-view';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn, phoneHref } from '@/lib/utils';

const PAGE_SIZE = 20;
const CREATE_BUTTON =
  'border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25';

export default function CounterpartiesPage() {
  const { counterpartyId } = useParams<{ counterpartyId?: string }>();
  return counterpartyId ? (
    <CounterpartyDetailView key={counterpartyId} id={counterpartyId} />
  ) : (
    <CounterpartyList />
  );
}

// ───── Список ─────

function CounterpartyList() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [sort, setSort] = useState<CounterpartySortField>('name');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const debouncedSearch = useDebounce(search.trim());

  const params: CounterpartyListParams = {
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch,
    archived: archived ? 'true' : undefined,
    sort,
    order,
  };
  const query = useQuery({
    queryKey: counterpartyKeys.list(params),
    queryFn: () => counterpartiesApi.list(params),
    placeholderData: keepPreviousData,
  });

  const handleSort = (field: CounterpartySortField) => {
    if (field === sort) setOrder(order === 'asc' ? 'desc' : 'asc');
    else {
      setSort(field);
      setOrder('asc');
    }
    setPage(1);
  };
  const sortProps = { sort, order, onSort: handleSort };

  const items = query.data?.items ?? [];
  const filtered = debouncedSearch !== '';
  const open = (id: string) => navigate(`/counterparties/${id}`);

  return (
    <>
      <PageHeader
        title="Контрагенты"
        description={query.data ? `Всего: ${query.data.total.toLocaleString('ru-RU')}` : undefined}
        actions={
          <Button size="sm" className={CREATE_BUTTON} onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            Создать
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[200px] flex-1">
          <Input
            type="search"
            leftIcon={<Search aria-hidden />}
            placeholder="Поиск по названию или ИНН"
            aria-label="Поиск контрагентов"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <Switch
            checked={archived}
            onCheckedChange={(checked) => {
              setArchived(checked);
              setPage(1);
            }}
          />
          Показать архив
        </label>
      </div>

      {query.isError ? (
        <GlassPanel>
          <EmptyState
            icon={SearchX}
            title="Не удалось загрузить список"
            description={getErrorMessage(query.error)}
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Повторить
              </Button>
            }
          />
        </GlassPanel>
      ) : !query.isPending && items.length === 0 ? (
        <GlassPanel>
          <EmptyState
            icon={filtered ? SearchX : Building2}
            title={filtered ? 'Никого не нашли' : 'Контрагентов пока нет'}
            description={
              filtered
                ? 'Попробуйте изменить запрос или показать архив.'
                : 'Добавьте первого контрагента — его можно будет выбирать в заявках на оплату.'
            }
          />
        </GlassPanel>
      ) : (
        <GlassPanel className="overflow-hidden">
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <SortTh field="name" {...sortProps}>
                    Название
                  </SortTh>
                  <SortTh field="inn" {...sortProps}>
                    ИНН
                  </SortTh>
                  <SortTh field="type" {...sortProps}>
                    Тип
                  </SortTh>
                  <Th>Контакт</Th>
                  <Th className="text-right">Заявок</Th>
                  <Th className="text-right">Оплачено</Th>
                </tr>
              </thead>
              <tbody>
                {query.isPending ? (
                  <TableSkeleton columns={6} />
                ) : (
                  items.map((item) => (
                    <Tr
                      key={item.id}
                      className={cn('cursor-pointer', item.archived && 'text-muted-foreground')}
                      tabIndex={0}
                      onClick={() => open(item.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') open(item.id);
                      }}
                    >
                      <Td className="min-w-[220px] max-w-[360px]">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="break-words font-medium">{item.name}</span>
                          {item.archived && <Badge>В архиве</Badge>}
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap tabular-nums">{item.inn || '—'}</Td>
                      <Td className="whitespace-nowrap">{COUNTERPARTY_TYPE_LABELS[item.type]}</Td>
                      <Td className="min-w-[180px]">
                        {item.contactPerson || item.phone ? (
                          <>
                            <span className="block truncate">{item.contactPerson || '—'}</span>
                            {item.phone && (
                              <span className="block text-xs tabular-nums text-subtle-foreground">
                                {item.phone}
                              </span>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </Td>
                      <Td className="text-right tabular-nums">{item.paymentsCount}</Td>
                      <Td className="whitespace-nowrap text-right tabular-nums">
                        {formatTotals(item.paidTotals)}
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        </GlassPanel>
      )}

      {query.data && (
        <Pagination
          page={query.data.page}
          limit={query.data.limit}
          total={query.data.total}
          onPageChange={setPage}
        />
      )}

      <CounterpartyFormModal
        open={creating}
        onOpenChange={setCreating}
        onSaved={(created) => open(created.id)}
      />
    </>
  );
}

// ───── Карточка ─────

function Requisite({
  label,
  value,
  numeric,
  children,
}: {
  label: string;
  /** Простое текстовое значение; пустое показывается прочерком. */
  value?: string;
  numeric?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)] items-baseline gap-x-3 py-1.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words text-sm', numeric && 'tabular-nums')}>
        {children || value || '—'}
      </dd>
    </div>
  );
}

function Requisites({ counterparty }: { counterparty: CounterpartyDetail }) {
  const isLegal = counterparty.type === 'legal';
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <GlassPanel className="p-5">
        <h2 className="mb-2 text-sm font-semibold">Основное</h2>
        <dl className="flex flex-col divide-y divide-border/10">
          <Requisite label="Тип">{COUNTERPARTY_TYPE_LABELS[counterparty.type]}</Requisite>
          <Requisite label="ИНН" value={counterparty.inn} numeric />
          {isLegal && <Requisite label="КПП" value={counterparty.kpp} numeric />}
          <Requisite label={isLegal ? 'ОГРН' : 'ОГРНИП'} value={counterparty.ogrn} numeric />
          <Requisite label="Адрес" value={counterparty.address} />
          <Requisite label="Добавлен">
            {formatDate(counterparty.createdAt)}
            {counterparty.createdBy && ` · ${fullName(counterparty.createdBy)}`}
          </Requisite>
        </dl>
      </GlassPanel>

      <div className="flex flex-col gap-4">
        <GlassPanel className="p-5">
          <h2 className="mb-2 text-sm font-semibold">Контакты</h2>
          <dl className="flex flex-col divide-y divide-border/10">
            <Requisite label="Контактное лицо" value={counterparty.contactPerson} />
            <Requisite label="Телефон">
              {counterparty.phone && (
                <a
                  href={phoneHref(counterparty.phone)}
                  className="text-accent-text underline-offset-2 hover:underline"
                >
                  {counterparty.phone}
                </a>
              )}
            </Requisite>
            <Requisite label="Email">
              {counterparty.email && (
                <a
                  href={`mailto:${counterparty.email}`}
                  className="text-accent-text underline-offset-2 hover:underline"
                >
                  {counterparty.email}
                </a>
              )}
            </Requisite>
          </dl>
        </GlassPanel>

        <GlassPanel className="p-5">
          <h2 className="mb-2 text-sm font-semibold">Банковские реквизиты</h2>
          <dl className="flex flex-col divide-y divide-border/10">
            <Requisite label="Банк" value={counterparty.bankName} />
            <Requisite label="БИК" value={counterparty.bik} numeric />
            <Requisite label="Расчётный счёт" value={counterparty.account} numeric />
            <Requisite label="Корр. счёт" value={counterparty.corrAccount} numeric />
          </dl>
        </GlassPanel>
      </div>

      {counterparty.comment && (
        <GlassPanel className="p-5 lg:col-span-2">
          <h2 className="mb-2 text-sm font-semibold">Комментарий</h2>
          <p className="whitespace-pre-wrap break-words text-sm">{counterparty.comment}</p>
        </GlassPanel>
      )}
    </div>
  );
}

function CounterpartyDetailView({ id }: { id: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { open: openPayment } = usePaymentCard();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [creatingPayment, setCreatingPayment] = useState(false);

  const query = useQuery({
    queryKey: counterpartyKeys.detail(id),
    queryFn: () => counterpartiesApi.get(id),
  });
  const counterparty = query.data;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
    void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
  };

  const setArchived = useMutation({
    mutationFn: (archived: boolean) => counterpartiesApi.setArchived(id, archived),
    onSuccess: (updated) => {
      setConfirmArchive(false);
      toast.success(updated.archived ? 'Контрагент перенесён в архив' : 'Контрагент возвращён');
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось изменить архив')),
  });

  const remove = useMutation({
    mutationFn: () => counterpartiesApi.remove(id),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success('Контрагент удалён');
      navigate('/counterparties', { replace: true });
      queryClient.removeQueries({ queryKey: counterpartyKeys.detail(id) });
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить контрагента')),
  });

  const back = (
    <Link
      to="/counterparties"
      className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden />
      Все контрагенты
    </Link>
  );

  if (query.isPending) {
    return (
      <>
        {back}
        <Skeleton className="mb-6 h-9 w-72" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </>
    );
  }
  if (query.isError || !counterparty) {
    return (
      <>
        {back}
        <GlassPanel>
          <EmptyState
            icon={SearchX}
            title="Контрагент недоступен"
            description={getErrorMessage(query.error, 'Не удалось загрузить контрагента')}
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Повторить
              </Button>
            }
          />
        </GlassPanel>
      </>
    );
  }

  return (
    <>
      {back}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 sm:mb-6">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold sm:text-[28px]">{counterparty.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge variant="accent">{COUNTERPARTY_TYPE_LABELS[counterparty.type]}</Badge>
            {counterparty.inn && <Badge>ИНН {counterparty.inn}</Badge>}
            {counterparty.archived && <Badge variant="warning">В архиве</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            Изменить
          </Button>
          {counterparty.canArchive && (
            <Button
              variant="secondary"
              size="sm"
              loading={setArchived.isPending && counterparty.archived}
              onClick={() =>
                counterparty.archived ? setArchived.mutate(false) : setConfirmArchive(true)
              }
            >
              {counterparty.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
              {counterparty.archived ? 'Вернуть из архива' : 'В архив'}
            </Button>
          )}
          {counterparty.canDelete && (
            <Button
              variant="ghost"
              size="sm"
              className="text-danger-text hover:bg-danger/15"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 aria-hidden />
              Удалить
            </Button>
          )}
        </div>
      </div>

      <Tabs defaultValue="requisites">
        <TabsList>
          <TabsTrigger value="requisites">Реквизиты</TabsTrigger>
          <TabsTrigger value="payments">
            Счета
            <span className="tabular-nums text-subtle-foreground">
              {counterparty.paymentsCount}
            </span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="requisites">
          <Requisites counterparty={counterparty} />
        </TabsContent>

        <TabsContent value="payments">
          <ul className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
            {PAYMENT_STATUSES.map((status) => (
              <li key={status}>
                <GlassPanel tone="subtle" className="h-full p-4">
                  <p className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
                    <span
                      className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])}
                      aria-hidden
                    />
                    <span className="truncate">{PAYMENT_STATUS_LABELS[status]}</span>
                  </p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums">
                    {counterparty.stats[status].count}
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    {formatTotals(counterparty.stats[status].totals)}
                  </p>
                </GlassPanel>
              </li>
            ))}
          </ul>
          {!counterparty.archived && (
            <div className="mb-3 flex justify-end">
              <Button size="sm" className={CREATE_BUTTON} onClick={() => setCreatingPayment(true)}>
                <Plus aria-hidden />
                Создать заявку
              </Button>
            </div>
          )}
          <PaymentsTable
            params={{ counterpartyId: id }}
            statuses={PAYMENT_STATUSES}
            onOpen={openPayment}
            hideCounterparty
            emptyTitle="Заявок по контрагенту нет"
          />
        </TabsContent>
      </Tabs>

      <CounterpartyFormModal open={editing} onOpenChange={setEditing} counterparty={counterparty} />
      <PaymentFormModal
        open={creatingPayment}
        onOpenChange={setCreatingPayment}
        initialCounterparty={{
          id: counterparty.id,
          name: counterparty.name,
          inn: counterparty.inn,
          archived: counterparty.archived,
        }}
        onSaved={(saved) => openPayment(saved.id)}
      />
      <PaymentHosts />
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title="Перенести контрагента в архив?"
        description="Он пропадёт из выбора в новых заявках, но останется в уже созданных. Вернуть из архива можно в любой момент."
        confirmLabel="В архив"
        loading={setArchived.isPending}
        onConfirm={() => setArchived.mutate(true)}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Удалить контрагента?"
        description={`«${counterparty.name}» будет удалён без возможности восстановления.`}
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
