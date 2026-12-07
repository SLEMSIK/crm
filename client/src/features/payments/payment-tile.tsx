import { forwardRef, type HTMLAttributes } from 'react';
import { ArrowRight, Ellipsis, FileCheck2, MessageSquare, ScanLine } from 'lucide-react';
import { formatMoney, fullName, type PaymentListItem } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip } from '@/components/ui/tooltip';
import { formatDate } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { PayBeforeChip } from './payment-bits';
import { STATUS_DOT } from './payment-meta';
import { requestPaymentTransition } from './payment-ui-store';

/** Меню «…»: переходы, доступные пользователю. */
export function PaymentQuickMenu({
  payment,
  className,
}: {
  payment: PaymentListItem;
  className?: string;
}) {
  if (payment.permissions.transitions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Действия с заявкой ${payment.number}`}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-fill/20 hover:text-foreground',
            className,
          )}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Ellipsis className="size-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {payment.permissions.transitions.map((transition) => (
          <DropdownMenuItem
            key={transition.to}
            onSelect={() => void requestPaymentTransition(payment, transition)}
          >
            <ArrowRight aria-hidden />
            {transition.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface PaymentTileProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  payment: PaymentListItem;
  dragging?: boolean;
  dimmed?: boolean;
  onOpen?: (id: string) => void;
}

/** Плитка заявки в колонке канбана. */
export const PaymentTile = forwardRef<HTMLDivElement, PaymentTileProps>(
  ({ payment, dragging, dimmed, onOpen, className, ...props }, ref) => (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={`Заявка ${payment.number}, ${payment.counterpartyName}, ${formatMoney(payment.total, payment.currency)}`}
      onClick={() => onOpen?.(payment.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen?.(payment.id);
        }
      }}
      className={cn(
        'group relative cursor-pointer overflow-hidden rounded-xl border bg-surface/80 py-2.5 pl-4 pr-2.5 text-left shadow-glass-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-glass-md motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        dragging && 'rotate-1 cursor-grabbing shadow-glass-lg',
        dimmed && 'opacity-50',
        className,
      )}
      {...props}
    >
      <span
        className={cn('absolute inset-y-0 left-0 w-1', STATUS_DOT[payment.status])}
        aria-hidden
      />

      <div className="flex items-center gap-1.5">
        <span className="text-xs font-medium tabular-nums text-muted-foreground">
          {payment.number}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {payment.hasInvoice && (
            <Tooltip label="Скан счёта приложен">
              <span className="flex text-muted-foreground">
                <ScanLine className="size-3.5" aria-hidden />
                <span className="sr-only">Скан счёта приложен</span>
              </span>
            </Tooltip>
          )}
          {payment.closingDocsCount > 0 && (
            <Tooltip label="Закрывающие документы">
              <span className="flex items-center gap-0.5 text-xs tabular-nums text-success-text">
                <FileCheck2 className="size-3.5" aria-hidden />
                {payment.closingDocsCount}
                <span className="sr-only">закрывающих документов</span>
              </span>
            </Tooltip>
          )}
          {payment.commentsCount > 0 && (
            <Tooltip label="Комментарии">
              <span className="flex items-center gap-0.5 text-xs tabular-nums text-muted-foreground">
                <MessageSquare className="size-3.5" aria-hidden />
                {payment.commentsCount}
                <span className="sr-only">комментариев</span>
              </span>
            </Tooltip>
          )}
        </span>
        <PaymentQuickMenu
          payment={payment}
          className="-mr-1 opacity-100 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
        />
      </div>

      <p className="mt-1 line-clamp-2 break-words text-sm font-medium leading-snug">
        {payment.counterpartyName}
      </p>
      <p className="mt-1.5 text-xl font-bold tabular-nums leading-tight tracking-tight">
        {formatMoney(payment.total, payment.currency)}
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <PayBeforeChip payBefore={payment.payBefore} status={payment.status} />
        <Tooltip label={`Создал: ${fullName(payment.createdBy)}`}>
          <span className="ml-auto flex">
            <Avatar user={payment.createdBy} size="xs" />
          </span>
        </Tooltip>
      </div>

      {payment.lastMovedBy && (
        <p className="mt-2 flex items-center gap-1.5 border-t pt-2 text-xs text-muted-foreground">
          <span className="shrink-0">Передвинул:</span>
          <Avatar user={payment.lastMovedBy} size="xs" className="size-5 text-[9px]" />
          <span className="min-w-0 truncate">{fullName(payment.lastMovedBy)}</span>
          {payment.lastMovedAt && (
            <time className="ml-auto shrink-0 tabular-nums" dateTime={payment.lastMovedAt}>
              {formatDate(payment.lastMovedAt)}
            </time>
          )}
        </p>
      )}
    </div>
  ),
);
PaymentTile.displayName = 'PaymentTile';

export function PaymentTileSkeleton() {
  return (
    <div className="space-y-2.5 rounded-xl border bg-surface/60 p-3">
      <div className="h-3 w-1/3 animate-pulse rounded bg-fill/20" />
      <div className="h-4 w-4/5 animate-pulse rounded bg-fill/20" />
      <div className="h-6 w-1/2 animate-pulse rounded bg-fill/20" />
    </div>
  );
}
