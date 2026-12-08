import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, CircleX, Download, Eye, Pencil, Plus, SearchX, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  VAT_MODE_LABELS,
  formatMoney,
  fullName,
  type CounterpartyBrief,
  type FileDto,
  type PaymentAction,
  type PaymentDetail,
} from '@crm/shared';
import { counterpartyKeys, paymentKeys, paymentsApi } from '@/api/payments';
import { UserCell } from '@/components/common/user-cell';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button, type ButtonProps } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CounterpartyCombobox } from '@/features/counterparties/counterparty-combobox';
import { CounterpartyFormModal } from '@/features/counterparties/counterparty-form-modal';
import { formatDate, formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { fileUrl, formatFileSize } from '@/lib/utils';
import { ClosingDocsSection } from './card/closing-docs-section';
import { DiscussionTab } from './card/discussion-tab';
import { PaymentHistoryTab } from './card/history-tab';
import { fileIcon, isPreviewable } from './file-utils';
import { FilePreviewModal, InlinePreview } from './files';
import { PayBeforeChip, PaymentStatusBadge } from './payment-bits';
import { PaymentFormModal } from './payment-form-modal';
import { requestPaymentTransition } from './payment-ui-store';

const ACTION_VARIANT: Record<PaymentAction, ButtonProps['variant']> = {
  approve: 'primary',
  complete: 'primary',
  resubmit: 'primary',
  reject: 'danger',
  return: 'secondary',
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] items-baseline gap-x-3 py-1.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

/** Привязка заявки со свободным названием к контрагенту из справочника. */
function LinkCounterpartyDialog({
  payment,
  open,
  onOpenChange,
}: {
  payment: PaymentDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<CounterpartyBrief | null>(null);
  const [creating, setCreating] = useState<{ name: string } | null>(null);

  const link = useMutation({
    mutationFn: (counterpartyId: string) => paymentsApi.update(payment.id, { counterpartyId }),
    onSuccess: (updated) => {
      queryClient.setQueryData(paymentKeys.detail(payment.id), updated);
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
      toast.success('Заявка привязана к справочнику');
      setSelected(null);
      onOpenChange(false);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось привязать контрагента')),
  });

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title="Привязать к справочнику"
        description={`Сейчас в заявке указано: «${payment.counterpartyName}»`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button
              disabled={!selected}
              loading={link.isPending}
              onClick={() => {
                if (selected) link.mutate(selected.id);
              }}
            >
              Привязать
            </Button>
          </>
        }
      >
        <Field label="Контрагент из справочника">
          <CounterpartyCombobox
            value={selected}
            onChange={setSelected}
            placeholder="Найти по названию или ИНН"
            footer={({ search, close }) => (
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-accent-text transition hover:bg-accent/10 focus-visible:bg-accent/10 focus-visible:outline-none"
                onClick={() => {
                  close();
                  setCreating({ name: search.trim() || payment.counterpartyName });
                }}
              >
                <Plus className="size-4 shrink-0" aria-hidden />
                Создать нового контрагента
              </button>
            )}
          />
        </Field>
      </Modal>
      <CounterpartyFormModal
        open={creating !== null}
        onOpenChange={(next) => {
          if (!next) setCreating(null);
        }}
        initialName={creating?.name ?? ''}
        onSaved={(created) =>
          setSelected({
            id: created.id,
            name: created.name,
            inn: created.inn,
            archived: created.archived,
          })
        }
      />
    </>
  );
}

function CardBody({ payment, onDeleted }: { payment: PaymentDetail; onDeleted: () => void }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [preview, setPreview] = useState<FileDto | null>(null);
  const { permissions } = payment;
  const scan = payment.invoiceScan;
  const ScanIcon = scan ? fileIcon(scan.originalName) : null;

  const remove = useMutation({
    mutationFn: () => paymentsApi.remove(payment.id),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success(`Заявка ${payment.number} удалена`);
      onDeleted();
      queryClient.removeQueries({ queryKey: paymentKeys.detail(payment.id) });
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить заявку')),
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <PaymentStatusBadge status={payment.status} />
        <PayBeforeChip payBefore={payment.payBefore} status={payment.status} />
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          {permissions.transitions.map((transition) => (
            <Button
              key={transition.to}
              size="sm"
              variant={ACTION_VARIANT[transition.action]}
              className="flex-1 sm:flex-none"
              onClick={() => void requestPaymentTransition(payment, transition)}
            >
              {transition.label}
            </Button>
          ))}
        </div>
      </div>

      {payment.status === 'rejected' && payment.rejectionReason && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3"
        >
          <CircleX className="mt-0.5 size-4 shrink-0 text-danger-text" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-danger-text">Заявка отклонена</p>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">
              {payment.rejectionReason}
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <dl className="flex flex-col divide-y divide-border/10">
          <Row label="Контрагент">
            {payment.counterparty ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Link
                  to={`/counterparties/${payment.counterparty.id}`}
                  className="font-medium text-accent-text underline-offset-2 hover:underline"
                >
                  {payment.counterparty.name}
                </Link>
                {payment.counterparty.inn && (
                  <span className="text-xs tabular-nums text-subtle-foreground">
                    ИНН {payment.counterparty.inn}
                  </span>
                )}
                {payment.counterparty.archived && <Badge>В архиве</Badge>}
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">{payment.counterpartyName}</span>
                <Badge variant="warning">Не из справочника</Badge>
                {permissions.canEdit && (
                  <button
                    type="button"
                    className="flex items-center gap-1 text-[13px] font-medium text-accent-text underline-offset-2 hover:underline"
                    onClick={() => setLinking(true)}
                  >
                    <BookOpen className="size-3.5" aria-hidden />
                    Привязать к справочнику
                  </button>
                )}
              </span>
            )}
          </Row>
          <Row label="Сумма">
            <span className="tabular-nums">{formatMoney(payment.amount, payment.currency)}</span>
          </Row>
          {/* НДС больше не выбирается; строка остаётся только у старых заявок с НДС. */}
          {payment.vatMode !== 'none' && (
            <Row label="НДС">
              <span className="tabular-nums">
                {VAT_MODE_LABELS[payment.vatMode]}, {payment.vatRate}% —{' '}
                {formatMoney(payment.vatAmount, payment.currency)}
              </span>
            </Row>
          )}
          <Row label="Итого к оплате">
            <span className="text-xl font-bold tabular-nums tracking-tight">
              {formatMoney(payment.total, payment.currency)}
            </span>
          </Row>
          <Row label="Желаемая дата оплаты">{formatDate(payment.desiredPaymentDate)}</Row>
          <Row label="Оплатить до">{formatDate(payment.payBefore)}</Row>
          <Row label="Дата создания">{formatDateTime(payment.createdAt)}</Row>
          <Row label="Создал">
            <UserCell user={payment.createdBy} size="sm" />
          </Row>
          {payment.departmentName && <Row label="Отдел">{payment.departmentName}</Row>}
          {payment.lastMovedBy && (
            <Row label="Передвинул">
              <span className="flex flex-wrap items-center gap-1.5">
                <Avatar user={payment.lastMovedBy} size="xs" />
                {fullName(payment.lastMovedBy)}
                {payment.lastMovedAt && (
                  <time
                    className="text-xs tabular-nums text-subtle-foreground"
                    dateTime={payment.lastMovedAt}
                  >
                    {formatDateTime(payment.lastMovedAt)}
                  </time>
                )}
              </span>
            </Row>
          )}
          {payment.comment && (
            <Row label="Комментарий">
              <span className="whitespace-pre-wrap">{payment.comment}</span>
            </Row>
          )}
        </dl>

        <section aria-label="Скан счёта" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Скан счёта</h3>
          {scan && ScanIcon ? (
            <div className="flex flex-col gap-2 rounded-xl border bg-surface/50 p-2.5">
              <InlinePreview file={scan} className="h-80 max-h-80" />
              <div className="flex items-center gap-2.5">
                <ScanIcon className="size-5 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{scan.originalName}</span>
                  <span className="block text-xs text-subtle-foreground">
                    {formatFileSize(scan.size)}
                  </span>
                </span>
                {isPreviewable(scan) && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Открыть скан во весь экран"
                    onClick={() => setPreview(scan)}
                  >
                    <Eye aria-hidden />
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" asChild>
                  <a href={fileUrl(scan.id, 'download')} aria-label="Скачать скан">
                    <Download aria-hidden />
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-subtle-foreground">
              Скан не приложен
            </p>
          )}
        </section>
      </div>

      <ClosingDocsSection payment={payment} />

      {(permissions.canEdit || permissions.canDelete) && (
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          {permissions.canDelete && (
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
          {permissions.canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil aria-hidden />
              Изменить
            </Button>
          )}
        </div>
      )}

      <Tabs defaultValue="discussion">
        <TabsList>
          <TabsTrigger value="discussion">
            Обсуждение
            {payment.commentsCount > 0 && (
              <span className="tabular-nums text-subtle-foreground">{payment.commentsCount}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="history">История</TabsTrigger>
        </TabsList>
        <TabsContent value="discussion">
          <DiscussionTab paymentId={payment.id} canComment={permissions.canComment} />
        </TabsContent>
        <TabsContent value="history">
          <PaymentHistoryTab paymentId={payment.id} currency={payment.currency} />
        </TabsContent>
      </Tabs>

      <FilePreviewModal file={preview} onClose={() => setPreview(null)} />
      <PaymentFormModal open={editing} onOpenChange={setEditing} payment={payment} />
      <LinkCounterpartyDialog payment={payment} open={linking} onOpenChange={setLinking} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Удалить заявку ${payment.number}?`}
        description="Заявка, её документы и обсуждение будут удалены. Это действие нельзя отменить."
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

/** Карточка заявки на оплату. */
export function PaymentCardModal({
  paymentId,
  onClose,
}: {
  paymentId: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: paymentKeys.detail(paymentId),
    queryFn: () => paymentsApi.get(paymentId),
  });

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={query.data ? `Заявка ${query.data.number}` : 'Заявка на оплату'}
      description={query.data?.counterpartyName}
      size="xl"
    >
      {query.isPending ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-8 w-1/2" />
          <div className="grid gap-5 lg:grid-cols-2">
            <Skeleton className="h-64" />
            <Skeleton className="h-64" />
          </div>
          <Skeleton className="h-24" />
        </div>
      ) : query.isError ? (
        <EmptyState
          icon={SearchX}
          title="Заявка недоступна"
          description={getErrorMessage(query.error, 'Не удалось загрузить заявку')}
          action={
            <Button variant="secondary" onClick={onClose}>
              Закрыть
            </Button>
          }
        />
      ) : (
        <CardBody payment={query.data} onDeleted={onClose} />
      )}
    </Modal>
  );
}
