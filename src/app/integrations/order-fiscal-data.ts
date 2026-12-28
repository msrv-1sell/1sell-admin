import { matches, record, uuid } from './checkout-adapter-data';
import { sellerOrderMoney, type Money } from './checkout-adapter-order-data';

const purposes = ['sale', 'prepayment', 'settlement', 'refund'] as const;
const paymentStatuses = ['pending', 'succeeded', 'failed', 'cancelled', 'refunded', 'unknown'] as const;
const registrationStatuses = ['pending', 'registered', 'failed', 'unknown'] as const;
const deliveryStatuses = ['pending', 'delivered', 'failed'] as const;

export type FiscalDocument = {
  id: string;
  paymentId: string;
  refundId: string | null;
  purpose: typeof purposes[number];
  amount: Money | null;
  reconciliationRequired: boolean;
  registration: typeof registrationStatuses[number];
  delivery?: typeof deliveryStatuses[number];
};

export type OrderFiscalState = {
  confirmation: 'confirmed' | 'unavailable';
  payment: { id: string; status: typeof paymentStatuses[number]; amount: Money } | null;
  documents: FiscalDocument[];
};

function projectDocument(value: unknown): FiscalDocument | undefined {
  const document = record(value);
  if (!document || !matches(document.document_id, uuid) || !matches(document.payment_operation_id, uuid)) return;
  const purpose = purposes.find(entry => entry === document.purpose);
  const amount = sellerOrderMoney(document.money);
  const reconciliationRequired = purpose === 'settlement' && document.reconciliation_required === true;
  const refundId = document.refund_operation_id;
  if (!purpose || (!amount && !(document.money === null && reconciliationRequired)) ||
      (purpose === 'refund' ? !matches(refundId, uuid) : refundId !== null)) return;
  return {
    id: document.document_id,
    paymentId: document.payment_operation_id,
    refundId: typeof refundId === 'string' ? refundId : null,
    purpose,
    amount: amount ?? null,
    reconciliationRequired,
    registration: registrationStatuses.find(entry => entry === document.registration_status) ?? 'unknown',
    delivery: deliveryStatuses.find(entry => entry === document.delivery_status),
  };
}

export function projectOrderFiscalState(value: unknown, orderId: string): OrderFiscalState | undefined {
  const row = record(value);
  const confirmation = record(row?.confirmation)?.status;
  if (!row || row.order_id !== orderId || (confirmation !== 'confirmed' && confirmation !== 'unavailable') ||
      !Array.isArray(row.documents) || row.documents.length > 1000) return;

  let payment: OrderFiscalState['payment'] = null;
  if (row.payment !== null) {
    const source = record(row.payment);
    const amount = sellerOrderMoney(source?.money);
    if (!source || !matches(source.operation_id, uuid) || !amount) return;
    payment = {
      id: source.operation_id,
      status: paymentStatuses.find(entry => entry === source.status) ?? 'unknown',
      amount,
    };
  }

  const documents = row.documents.map(projectDocument);
  if (!documents.every(document => document !== undefined) ||
      new Set(documents.map(document => document.id)).size !== documents.length) return;
  return { confirmation, payment, documents };
}
