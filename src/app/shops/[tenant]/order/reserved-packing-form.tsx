'use client';

import { ActionForm } from '../../../action-form';
import type { FormResult } from '../../../actions';
import { utcDeadline } from '../../../utc-wire-date';
import { useReservationExpiry } from './reservation-deadline';

export function ReservedPackingForm({ action, orderId, expiresAt }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  orderId: string;
  expiresAt: string | null;
}) {
  if (useReservationExpiry(expiresAt)) return <p role="status">Срок резерва истёк. Обновите карточку заказа.</p>;

  return <ActionForm action={action} submit="Подтвердить упаковку">
    <input type="hidden" name="order" value={orderId} />
    <input type="hidden" name="status" value="packed" />
    {expiresAt && <p>Резерв действует до <time dateTime={expiresAt}>{utcDeadline.format(new Date(expiresAt))} UTC</time>.</p>}
    <p>Подтверждение упаковки спишет товар со склада один раз. Оплата учитывается отдельно.</p>
  </ActionForm>;
}
