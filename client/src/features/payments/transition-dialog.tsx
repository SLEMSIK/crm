import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { PAYMENT_STATUS_LABELS, formatMoney } from '@crm/shared';
import { counterpartyKeys, paymentKeys, paymentsApi } from '@/api/payments';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { Button } from '@/components/ui/button';
import { inputClasses } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { usePaymentUi, type TransitionRequest } from './payment-ui-store';

/** Диалог перевода заявки: комментарий, дата «Оплатить» при утверждении, предупреждения. */
export function PaymentTransitionDialog() {
  const request = usePaymentUi((state) => state.transition);
  const close = usePaymentUi((state) => state.closeTransition);

  const finish = (changed: boolean) => {
    request?.resolve(changed);
    close();
  };

  return (
    <Modal
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
      title={request?.transition.label ?? 'Перевод заявки'}
      description={
        request
          ? `${request.payment.number} · ${request.payment.counterpartyName} · ${formatMoney(request.payment.total, request.payment.currency)}`
          : undefined
      }
      size="sm"
    >
      {request && <TransitionForm key={request.payment.id} request={request} onDone={finish} />}
    </Modal>
  );
}

function TransitionForm({
  request,
  onDone,
}: {
  request: TransitionRequest;
  onDone: (changed: boolean) => void;
}) {
  const { payment, transition } = request;
  const fieldId = useId();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');
  const [payBefore, setPayBefore] = useState<Date | null>(
    payment.payBefore ? new Date(payment.payBefore) : null,
  );
  const [touched, setTouched] = useState(false);

  const isApprove = transition.action === 'approve';
  const commentMissing = transition.commentRequired && comment.trim() === '';

  const move = useMutation({
    mutationFn: () =>
      paymentsApi.setStatus(payment.id, {
        to: transition.to,
        comment: comment.trim(),
        ...(isApprove ? { payBefore: payBefore?.toISOString() ?? null } : {}),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(paymentKeys.detail(payment.id), updated);
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
      toast.success(`Заявка ${payment.number}: «${PAYMENT_STATUS_LABELS[updated.status]}»`);
      onDone(true);
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, 'Не удалось перевести заявку'));
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!commentMissing && !move.isPending) move.mutate();
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {transition.action === 'complete' && payment.closingDocsCount === 0 && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[13px]"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />К заявке
          не приложены закрывающие документы. Завершить процесс всё равно можно — документы
          получится добавить позже.
        </p>
      )}

      {isApprove && (
        <Field
          label="Оплатить до"
          htmlFor={`${fieldId}-date`}
          hint="Дату можно скорректировать при утверждении"
        >
          <DateTimePicker
            id={`${fieldId}-date`}
            value={payBefore}
            onChange={setPayBefore}
            withTime={false}
            placeholder="Не задано"
          />
        </Field>
      )}

      <Field
        label={
          transition.commentRequired
            ? transition.action === 'reject'
              ? 'Причина отклонения *'
              : 'Комментарий *'
            : 'Комментарий'
        }
        htmlFor={`${fieldId}-comment`}
        error={touched && commentMissing ? 'Напишите комментарий' : undefined}
      >
        <textarea
          id={`${fieldId}-comment`}
          rows={3}
          maxLength={2000}
          autoFocus={transition.commentRequired}
          value={comment}
          aria-invalid={touched && commentMissing}
          onChange={(event) => setComment(event.target.value)}
          className={cn(inputClasses, 'h-auto min-h-20 resize-y py-2')}
        />
      </Field>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>
          Отмена
        </Button>
        <Button
          type="submit"
          variant={transition.action === 'reject' ? 'danger' : 'primary'}
          loading={move.isPending}
        >
          {transition.label}
        </Button>
      </div>
    </form>
  );
}
