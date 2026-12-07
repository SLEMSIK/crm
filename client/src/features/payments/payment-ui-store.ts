import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { PaymentListItem, PaymentTransition } from '@crm/shared';

export type PaymentsView = 'kanban' | 'table';

export interface TransitionRequest {
  payment: PaymentListItem;
  transition: PaymentTransition;
  resolve: (changed: boolean) => void;
}

interface PaymentUiState {
  view: PaymentsView;
  setView: (view: PaymentsView) => void;
  /** Переход, ожидающий подтверждения в диалоге. */
  transition: TransitionRequest | null;
  askTransition: (request: TransitionRequest) => void;
  closeTransition: () => void;
}

export const usePaymentUi = create<PaymentUiState>()(
  persist(
    (set) => ({
      view: 'kanban',
      setView: (view) => set({ view }),
      transition: null,
      askTransition: (transition) => set({ transition }),
      closeTransition: () => set({ transition: null }),
    }),
    { name: 'crm-payments-ui', partialize: (state) => ({ view: state.view }) },
  ),
);

/**
 * Перевод заявки в другой статус: открывает диалог подтверждения (его рисует PaymentHosts).
 * true — статус сменён, false — отмена.
 */
export function requestPaymentTransition(
  payment: PaymentListItem,
  transition: PaymentTransition,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    usePaymentUi.getState().askTransition({ payment, transition, resolve });
  });
}
