import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

const PARAM = 'request';

/** Открытая карточка заявки хранится в адресе: ?request=<id> (на неё ведут уведомления). */
export function usePaymentCard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const paymentId = searchParams.get(PARAM);

  const open = useCallback(
    (id: string) =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set(PARAM, id);
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  const close = useCallback(
    () =>
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(PARAM);
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  return { paymentId, open, close };
}
