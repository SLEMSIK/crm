import { PaymentCardModal } from './payment-card-modal';
import { usePaymentCard } from './payment-nav';
import { PaymentTransitionDialog } from './transition-dialog';

/** Общие окна раздела: карточка заявки из адреса (?request=<id>) и диалог перевода по этапам. */
export function PaymentHosts() {
  const { paymentId, close } = usePaymentCard();
  return (
    <>
      {paymentId && <PaymentCardModal key={paymentId} paymentId={paymentId} onClose={close} />}
      <PaymentTransitionDialog />
    </>
  );
}
