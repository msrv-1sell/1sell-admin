'use client';

import { ActionForm } from '../../../action-form';
import type { FormResult } from '../../../actions';
import { useReservationExpiry } from './reservation-deadline';

export function ManualPaymentConfirmation({ amount, expiresAt, action }: {
  amount: string;
  expiresAt: string | null;
  action: (previous: FormResult, data: FormData) => Promise<FormResult>;
}) {
  if (useReservationExpiry(expiresAt)) return <p role="status">Срок подтверждения истёк. Обновите карточку заказа.</p>;
  return <details className="manual-payment-confirmation">
    <summary>Подтвердить поступление оплаты</summary>
    <ActionForm action={action} submit="Подтвердить получение оплаты">
      <p>К получению по заказу <strong>{amount}</strong>.</p>
      <p>Сверьте полное поступление по этому заказу. Подтверждение сохраняет сумму, время и сведения о том, кто его выполнил.</p>
      <label className="profile-checkbox"><input type="checkbox" name="confirm_received" required />
        Я сверил поступление всей суммы по этому заказу</label>
    </ActionForm>
  </details>;
}
