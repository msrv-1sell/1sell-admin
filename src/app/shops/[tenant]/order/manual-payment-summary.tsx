import type { ReactNode } from 'react';
import { formatManualPaymentAmount, manualPaymentLabels, type ManualPayment } from '../../../manual-payment-data';
import { utcDeadline } from '../../../utc-wire-date';
const reserveLabels: Record<ManualPayment['reservation_state'], string> = {
  active: 'Товар в резерве', expired: 'Срок резерва истёк', released: 'Резерв освобождён', consumed: 'Товар списан при упаковке',
};

export function ManualPaymentSummary({ payment, children }: { payment: ManualPayment; children: ReactNode }) {
  const amount = formatManualPaymentAmount(payment);
  const confirmed = payment.status === 'confirmed';
  return <section aria-labelledby="manual-payment-title">
    <h2 id="manual-payment-title">Оплата заказа</h2>
    <dl>
      <dt>Способ оплаты</dt><dd>{manualPaymentLabels[payment.method]}</dd>
      <dt>Сумма по заказу</dt><dd>{amount}</dd>
      <dt>Поступление оплаты</dt><dd>{confirmed ? 'Подтверждено продавцом' : 'Ожидает подтверждения'}</dd>
      {payment.confirmed_at && <><dt>Подтверждено в</dt>
        <dd><time dateTime={payment.confirmed_at}>{utcDeadline.format(new Date(payment.confirmed_at))} UTC</time></dd></>}
      <dt>Состояние резерва</dt><dd>{reserveLabels[payment.reservation_state]}</dd>
      <dt>{confirmed || payment.reservation_state !== 'active' ? 'Исходный срок резерва' : 'Резерв действует до'}</dt>
      <dd><time dateTime={payment.reserve_until}>{utcDeadline.format(new Date(payment.reserve_until))} UTC</time>
        {' · '}{payment.reserve_hours} ч с момента заказа</dd>
    </dl>
    {confirmed && payment.reservation_state === 'active' && <p>После подтверждения товар остаётся в резерве до упаковки.</p>}
    {!confirmed && payment.reservation_state === 'active' && payment.require_confirmation_before_packing &&
      <p>Перед упаковкой подтвердите получение оплаты.</p>}
    {children}
  </section>;
}
