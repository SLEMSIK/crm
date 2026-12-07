import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileCheck2, Receipt, ScanLine, SearchX } from 'lucide-react';
import {
  formatMoney,
  type PaymentListParams,
  type PaymentSortField,
  type PaymentStatus,
} from '@crm/shared';
import { paymentKeys, paymentsApi } from '@/api/payments';
import { UserCell } from '@/components/common/user-cell';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Pagination } from '@/components/ui/pagination';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { formatDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { PayBeforeChip, PaymentStatusBadge, SortTh } from './payment-bits';
import { PaymentQuickMenu } from './payment-tile';

const PAGE_SIZE = 20;

interface PaymentsTableProps {
  /** Фильтры без статуса, страницы и сортировки. */
  params: PaymentListParams;
  statuses: readonly PaymentStatus[];
  onOpen: (id: string) => void;
  /** Скрыть столбец контрагента (таблица внутри карточки контрагента). */
  hideCounterparty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
}

/** Таблица заявок: сортировка и разбивка на страницы — на сервере. */
export function PaymentsTable({
  params,
  statuses,
  onOpen,
  hideCounterparty,
  emptyTitle = 'Заявок нет',
  emptyDescription,
}: PaymentsTableProps) {
  const [sort, setSort] = useState<PaymentSortField>('createdAt');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  // При смене фильтров возвращаемся на первую страницу.
  const filterKey = JSON.stringify([params, statuses]);
  const [seenKey, setSeenKey] = useState(filterKey);
  if (seenKey !== filterKey) {
    setSeenKey(filterKey);
    setPage(1);
  }

  const request: PaymentListParams = {
    ...params,
    status: statuses.join(','),
    sort,
    order,
    page,
    limit: PAGE_SIZE,
  };
  const query = useQuery({
    queryKey: paymentKeys.list(request),
    queryFn: () => paymentsApi.list(request),
    placeholderData: keepPreviousData,
  });

  const handleSort = (field: PaymentSortField) => {
    if (field === sort) setOrder(order === 'asc' ? 'desc' : 'asc');
    else {
      setSort(field);
      setOrder(field === 'counterparty' || field === 'number' ? 'asc' : 'desc');
    }
    setPage(1);
  };
  const sortProps = { sort, order, onSort: handleSort };

  const items = query.data?.items ?? [];
  const columns = hideCounterparty ? 8 : 9;

  if (query.isError) {
    return (
      <GlassPanel>
        <EmptyState
          icon={SearchX}
          title="Не удалось загрузить заявки"
          description={getErrorMessage(query.error)}
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              Повторить
            </Button>
          }
        />
      </GlassPanel>
    );
  }
  if (!query.isPending && items.length === 0) {
    return (
      <GlassPanel>
        <EmptyState icon={Receipt} title={emptyTitle} description={emptyDescription} />
      </GlassPanel>
    );
  }

  return (
    <>
      <GlassPanel className="overflow-hidden">
        <TableContainer>
          <Table>
            <thead>
              <tr>
                <SortTh field="number" {...sortProps}>
                  Номер
                </SortTh>
                <SortTh field="createdAt" {...sortProps}>
                  Создана
                </SortTh>
                {!hideCounterparty && (
                  <SortTh field="counterparty" {...sortProps}>
                    Контрагент
                  </SortTh>
                )}
                <SortTh field="total" className="text-right" {...sortProps}>
                  Сумма
                </SortTh>
                <SortTh field="payBefore" {...sortProps}>
                  Оплатить
                </SortTh>
                <SortTh field="status" {...sortProps}>
                  Статус
                </SortTh>
                <Th>Создал</Th>
                <Th>Документы</Th>
                <Th>
                  <span className="sr-only">Действия</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {query.isPending ? (
                <TableSkeleton columns={columns} />
              ) : (
                items.map((payment) => (
                  <Tr
                    key={payment.id}
                    className="cursor-pointer"
                    tabIndex={0}
                    onClick={() => onOpen(payment.id)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && event.key === 'Enter') {
                        onOpen(payment.id);
                      }
                    }}
                  >
                    <Td className="whitespace-nowrap font-medium tabular-nums">{payment.number}</Td>
                    <Td className="whitespace-nowrap tabular-nums text-muted-foreground">
                      {formatDate(payment.createdAt)}
                    </Td>
                    {!hideCounterparty && (
                      <Td className="min-w-[180px] max-w-[320px]">
                        <span className="line-clamp-2 break-words">{payment.counterpartyName}</span>
                      </Td>
                    )}
                    <Td className="whitespace-nowrap text-right font-semibold tabular-nums">
                      {formatMoney(payment.total, payment.currency)}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {payment.payBefore ? (
                        <PayBeforeChip payBefore={payment.payBefore} status={payment.status} />
                      ) : (
                        <span className="text-subtle-foreground">—</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <PaymentStatusBadge status={payment.status} />
                    </Td>
                    <Td className="min-w-[180px]">
                      <UserCell user={payment.createdBy} size="sm" />
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="flex items-center gap-2 text-muted-foreground">
                        {payment.hasInvoice && (
                          <ScanLine className="size-4" aria-label="Скан счёта приложен" />
                        )}
                        {payment.closingDocsCount > 0 && (
                          <span className="flex items-center gap-0.5 text-xs tabular-nums text-success-text">
                            <FileCheck2 className="size-4" aria-label="Закрывающие документы" />
                            {payment.closingDocsCount}
                          </span>
                        )}
                        {!payment.hasInvoice && payment.closingDocsCount === 0 && '—'}
                      </span>
                    </Td>
                    <Td className="w-10">
                      <PaymentQuickMenu payment={payment} />
                    </Td>
                  </Tr>
                ))
              )}
            </tbody>
          </Table>
        </TableContainer>
      </GlassPanel>
      {query.data && (
        <Pagination
          page={query.data.page}
          limit={query.data.limit}
          total={query.data.total}
          onPageChange={setPage}
        />
      )}
    </>
  );
}
