import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Ban, CircleX } from 'lucide-react';
import { toast } from 'sonner';
import {
  PAYMENT_BOARD_STATUSES,
  PAYMENT_STATUS_LABELS,
  type PaymentBoardSummary,
  type PaymentListItem,
  type PaymentListParams,
  type PaymentStatus,
} from '@crm/shared';
import { paymentKeys, paymentsApi } from '@/api/payments';
import { InfiniteSentinel } from '@/features/tasks/views/infinite-sentinel';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { STATUS_DOT, formatTotals } from './payment-meta';
import { PaymentTile, PaymentTileSkeleton } from './payment-tile';
import { requestPaymentTransition } from './payment-ui-store';

type BoardStatus = (typeof PAYMENT_BOARD_STATUSES)[number];

const PAGE_SIZE = 20;

/** Заявки одной колонки с подгрузкой по мере прокрутки. */
function usePaymentColumn(params: PaymentListParams, status: BoardStatus) {
  const query = useInfiniteQuery({
    queryKey: paymentKeys.list({ ...params, status, limit: PAGE_SIZE, scope: 'infinite' }),
    queryFn: ({ pageParam }) =>
      paymentsApi.list({
        ...params,
        status,
        sort: 'lastMovedAt',
        order: 'desc',
        page: pageParam,
        limit: PAGE_SIZE,
      }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
  });

  const items = useMemo<PaymentListItem[]>(() => {
    // При сдвиге страниц (заявка переехала между запросами) возможны дубли — убираем.
    const seen = new Set<string>();
    const result: PaymentListItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }, [query.data]);

  return { ...query, items, total: query.data?.pages[0]?.total ?? 0 };
}

type ColumnQuery = ReturnType<typeof usePaymentColumn>;

/** Плитка, оптимистично перенесённая в другую колонку до ответа сервера. */
interface PendingMove {
  payment: PaymentListItem;
  to: PaymentStatus;
}

function DraggableTile({
  payment,
  onOpen,
  isActive,
}: {
  payment: PaymentListItem;
  onOpen: (id: string) => void;
  isActive: boolean;
}) {
  const { setNodeRef, listeners } = useDraggable({
    id: payment.id,
    data: { payment },
    disabled: payment.permissions.transitions.length === 0,
  });
  return (
    <PaymentTile
      ref={setNodeRef}
      payment={payment}
      onOpen={onOpen}
      dimmed={isActive}
      className="touch-manipulation"
      {...listeners}
    />
  );
}

interface ColumnProps {
  status: BoardStatus;
  query: ColumnQuery;
  items: PaymentListItem[];
  summary: PaymentBoardSummary | undefined;
  active: PaymentListItem | null;
  onOpen: (id: string) => void;
}

function KanbanColumn({ status, query, items, summary, active, onOpen }: ColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const label = PAYMENT_STATUS_LABELS[status];
  const count = summary?.[status].count ?? query.total;

  const isSource = active?.status === status;
  const allowed =
    active !== null &&
    !isSource &&
    active.permissions.transitions.some((transition) => transition.to === status);
  const blocked = active !== null && !isSource && !allowed;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${label}: ${count}`}
      aria-disabled={blocked || undefined}
      className={cn(
        'glass-subtle relative flex h-full w-[84vw] max-w-[340px] shrink-0 snap-center flex-col rounded-2xl p-2 transition md:w-[300px] md:snap-align-none lg:w-auto lg:max-w-none lg:flex-1',
        allowed && 'ring-2 ring-accent/40',
        allowed && isOver && 'bg-accent/10 ring-accent',
        blocked && 'cursor-not-allowed opacity-45',
      )}
    >
      <header className="shrink-0 px-2 pb-1 pt-1.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[status])} aria-hidden />
          <span className="truncate">{label}</span>
          <span className="rounded-full bg-fill/20 px-1.5 text-[11px] tabular-nums text-muted-foreground">
            {count}
          </span>
          {blocked && (
            <span className="ml-auto flex items-center gap-1 text-xs font-normal text-muted-foreground">
              <Ban className="size-3.5" aria-hidden />
              Недоступно
            </span>
          )}
        </div>
        <p className="mt-0.5 min-h-4 text-xs tabular-nums text-muted-foreground">
          {summary ? formatTotals(summary[status].totals) : ''}
        </p>
      </header>

      <div className="scrollbar-thin mt-1 min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {query.isPending && (
          <>
            <PaymentTileSkeleton />
            <PaymentTileSkeleton />
          </>
        )}
        {query.isError && (
          <p className="rounded-lg bg-danger/10 px-3 py-2 text-[13px] text-danger-text">
            {getErrorMessage(query.error, 'Не удалось загрузить заявки')}
          </p>
        )}
        {query.isSuccess && items.length === 0 && (
          <p className="px-2 py-8 text-center text-[13px] text-subtle-foreground">
            {allowed ? 'Перетащите сюда' : 'Нет заявок'}
          </p>
        )}
        {items.map((payment) => (
          <DraggableTile
            key={payment.id}
            payment={payment}
            onOpen={onOpen}
            isActive={active?.id === payment.id}
          />
        ))}
        <InfiniteSentinel
          hasMore={query.hasNextPage}
          loading={query.isFetchingNextPage}
          onReach={() => void query.fetchNextPage()}
        />
      </div>
    </section>
  );
}

/** Зона «Отклонить»: появляется, пока перетаскивается заявка, которую можно отклонить. */
function RejectZone() {
  const { setNodeRef, isOver } = useDroppable({ id: 'rejected' });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'pointer-events-auto flex h-14 w-[min(92vw,420px)] items-center justify-center gap-2 rounded-2xl border border-dashed border-danger/50 bg-danger/10 text-sm font-medium text-danger-text shadow-glass-lg backdrop-blur-xl transition animate-in fade-in-0 slide-in-from-bottom-2',
        isOver && 'scale-[1.03] border-solid bg-danger/25',
      )}
    >
      <CircleX className="size-4" aria-hidden />
      Отклонить заявку
    </div>
  );
}

interface PaymentsKanbanProps {
  /** Фильтры без статуса и сортировки. */
  params: PaymentListParams;
  onOpen: (id: string) => void;
}

/** Канбан заявок: три колонки, перетаскивание — только по разрешённым переходам. */
export function PaymentsKanban({ params, onOpen }: PaymentsKanbanProps) {
  const [active, setActive] = useState<PaymentListItem | null>(null);
  const [moves, setMoves] = useState<Record<string, PendingMove>>({});

  const summary = useQuery({
    queryKey: paymentKeys.summary(params),
    queryFn: () => paymentsApi.summary(params),
  });

  // Число колонок фиксировано, поэтому хуки вызываются явно.
  const columnApproval = usePaymentColumn(params, 'approval');
  const columnPayment = usePaymentColumn(params, 'payment');
  const columnDone = usePaymentColumn(params, 'done');
  const queries = useMemo<Record<BoardStatus, ColumnQuery>>(
    () => ({ approval: columnApproval, payment: columnPayment, done: columnDone }),
    [columnApproval, columnPayment, columnDone],
  );

  const itemsByStatus = useMemo(() => {
    const result = {} as Record<BoardStatus, PaymentListItem[]>;
    for (const status of PAYMENT_BOARD_STATUSES) {
      const base = queries[status].items.filter((payment) => {
        const move = moves[payment.id];
        return !move || move.to === status;
      });
      const baseIds = new Set(base.map((payment) => payment.id));
      const movedIn = Object.values(moves)
        .filter((move) => move.to === status && !baseIds.has(move.payment.id))
        .map((move) => ({ ...move.payment, status }));
      result[status] = [...movedIn, ...base];
    }
    return result;
  }, [queries, moves]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
  );

  const clearMove = (id: string) =>
    setMoves((current) => {
      const { [id]: _removed, ...rest } = current;
      return rest;
    });

  const handleDragStart = (event: DragStartEvent) => {
    const payment = event.active.data.current?.payment as PaymentListItem | undefined;
    setActive(payment ?? null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const payment = active;
    setActive(null);
    const target = event.over?.id;
    if (!payment || typeof target !== 'string' || target === payment.status) return;

    const transition = payment.permissions.transitions.find((item) => item.to === target);
    if (!transition) {
      toast.error(
        `Нельзя перевести заявку в «${PAYMENT_STATUS_LABELS[target as PaymentStatus] ?? target}»`,
      );
      return;
    }

    // Оптимистично переносим плитку; при отмене она вернётся на место.
    setMoves((current) => ({ ...current, [payment.id]: { payment, to: transition.to } }));
    await requestPaymentTransition(payment, transition);
    clearMove(payment.id);
  };

  const canReject =
    active !== null &&
    active.permissions.transitions.some((transition) => transition.to === 'rejected');

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={(event) => void handleDragEnd(event)}
      onDragCancel={() => setActive(null)}
    >
      <div
        className="scrollbar-thin -mx-4 flex h-[calc(100dvh-20rem)] min-h-[420px] snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:h-[calc(100dvh-17rem)] md:snap-none md:px-0"
        role="region"
        aria-label="Канбан заявок на оплату"
      >
        {PAYMENT_BOARD_STATUSES.map((status) => (
          <KanbanColumn
            key={status}
            status={status}
            query={queries[status]}
            items={itemsByStatus[status]}
            summary={summary.data}
            active={active}
            onOpen={onOpen}
          />
        ))}
      </div>
      {canReject && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
          <RejectZone />
        </div>
      )}
      <DragOverlay dropAnimation={null}>
        {active && <PaymentTile payment={active} dragging className="w-[280px]" />}
      </DragOverlay>
    </DndContext>
  );
}
