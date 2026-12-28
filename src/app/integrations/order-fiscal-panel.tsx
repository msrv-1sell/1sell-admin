import { formatAdapterMoney, type Money, type RefundState } from './checkout-adapter-order-data';
import type { OrderFiscalState } from './order-fiscal-data';
import type { SellerLanguage } from '../seller-language';

const labels = {
  ru: {
    heading: 'Подтверждение, оплата и чеки',
    confirmation: 'Подтверждение заказа',
    confirmed: 'Заказ подтверждён покупателем',
    unavailable: 'Нет сведений',
    payment: 'Оплата',
    payments: {
      pending: 'Ожидает оплаты', succeeded: 'Оплата получена', failed: 'Оплата не прошла',
      cancelled: 'Оплата отменена', refunded: 'Оплата возвращена', unknown: 'Нет сведений',
    },
    documents: 'Фискальные документы',
    refund: 'Деньги по возврату',
    refundStatuses: { pending: 'Возврат в обработке', succeeded: 'Деньги возвращены', failed: 'Возврат не прошёл', unknown: 'Требуется сверка' },
    kinds: { sale: 'Чек прихода', prepayment: 'Чек предоплаты', settlement: 'Чек зачёта предоплаты', refund: 'Чек возврата' },
    registration: 'Регистрация',
    reconciliation: 'Требуется сверка документа',
    registrations: { pending: 'Ожидает регистрации', registered: 'Зарегистрирован', failed: 'Не удалось зарегистрировать', unknown: 'Нет сведений' },
    delivery: 'Доставка покупателю',
    deliveries: { pending: 'Ожидает доставки', delivered: 'Доставлен', failed: 'Не удалось доставить' },
    empty: 'По заказу пока нет фискальных документов.',
  },
  en: {
    heading: 'Order confirmation, payment and receipts',
    confirmation: 'Order confirmation',
    confirmed: 'Confirmed by the customer',
    unavailable: 'Unavailable',
    payment: 'Payment',
    payments: {
      pending: 'Awaiting payment', succeeded: 'Payment received', failed: 'Payment failed',
      cancelled: 'Payment cancelled', refunded: 'Payment refunded', unknown: 'Unavailable',
    },
    documents: 'Fiscal documents',
    refund: 'Refund payment',
    refundStatuses: { pending: 'Refund processing', succeeded: 'Money refunded', failed: 'Refund failed', unknown: 'Awaiting reconciliation' },
    kinds: { sale: 'Sale receipt', prepayment: 'Prepayment receipt', settlement: 'Prepayment settlement receipt', refund: 'Refund receipt' },
    registration: 'Registration',
    reconciliation: 'Document needs reconciliation',
    registrations: { pending: 'Awaiting registration', registered: 'Registered', failed: 'Registration failed', unknown: 'Unavailable' },
    delivery: 'Delivery to customer',
    deliveries: { pending: 'Awaiting delivery', delivered: 'Delivered', failed: 'Delivery failed' },
    empty: 'There are no fiscal documents for this order yet.',
  },
} as const;

export function OrderFiscalPanel({ lang, state, refunds }: {
  lang: SellerLanguage;
  state: OrderFiscalState;
  refunds?: RefundState['refunds'];
}) {
  const copy = labels[lang];
  if (!state.payment && state.documents.length === 0) {
    return <section lang={lang} aria-labelledby="seller-fiscal-heading">
      <h2 id="seller-fiscal-heading">{copy.confirmation}</h2>
      <p>{copy[state.confirmation]}</p>
    </section>;
  }

  const refundStatuses = new Map(refunds?.map(refund => [refund.refund_id, refund.status]));
  const format = (amount: Money) => formatAdapterMoney(amount, lang === 'ru' ? 'ru-RU' : 'en');

  return <section lang={lang} className="seller-fiscal" aria-labelledby="seller-fiscal-heading">
    <h2 id="seller-fiscal-heading">{copy.heading}</h2>
    <dl className="seller-fiscal-facts">
      <div>
        <dt>{copy.confirmation}</dt>
        <dd>{copy[state.confirmation]}</dd>
      </div>
      {state.payment && <div>
        <dt>{copy.payment}</dt>
        <dd>{copy.payments[state.payment.status]} · {format(state.payment.amount)}</dd>
      </div>}
    </dl>
    <h3 id="seller-fiscal-documents">{copy.documents}</h3>
    {state.documents.length > 0
      ? <ul role="list" className="seller-fiscal-documents" aria-labelledby="seller-fiscal-documents">
        {state.documents.map((document, index) => {
          const heading = 'seller-fiscal-document-' + index;
          const refundStatus = document.refundId ? refundStatuses.get(document.refundId) : undefined;
          return <li key={document.id} aria-labelledby={heading}>
            <h4 id={heading}>{copy.kinds[document.purpose]}{document.amount && <> · {format(document.amount)}</>}</h4>
            <dl>
              {refundStatus && <div><dt>{copy.refund}</dt><dd>{copy.refundStatuses[refundStatus]}</dd></div>}
              <div><dt>{copy.registration}</dt><dd>{copy.registrations[document.registration]}</dd></div>
              {document.delivery && <div>
                <dt>{copy.delivery}</dt><dd>{copy.deliveries[document.delivery]}</dd>
              </div>}
            </dl>
            {document.reconciliationRequired && <p>{copy.reconciliation}</p>}
          </li>;
        })}
      </ul>
      : <p>{copy.empty}</p>}
  </section>;
}
