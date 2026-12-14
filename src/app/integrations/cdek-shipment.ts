export const shipmentLabels = {
  UNKNOWN: 'Нужна сверка', PENDING: 'Создание обрабатывается', ACCEPTED: 'Принято СДЭК', CREATED: 'Создано',
  CANCEL_PENDING: 'Ожидает подтверждения отмены', REMOVED: 'Отменено', DELETED: 'Отменено', DELIVERED: 'Доставлено',
  RECEIVED_AT_SENDER_WAREHOUSE: 'На складе отправителя', READY_FOR_SHIPMENT_IN_SENDER_CITY: 'Готово к отправке',
  RETURNED_TO_SENDER_CITY_WAREHOUSE: 'Возвращено на склад отправителя',
  TAKEN_BY_TRANSPORTER_FROM_SENDER_CITY: 'Передано перевозчику', SENT_TO_TRANSIT_CITY: 'В пути',
  ACCEPTED_IN_TRANSIT_CITY: 'Прибыло в транзитный город', ACCEPTED_AT_TRANSIT_WAREHOUSE: 'На транзитном складе',
  RETURNED_TO_TRANSIT_WAREHOUSE: 'Возвращено на транзитный склад', READY_FOR_SHIPMENT_IN_TRANSIT_CITY: 'Готово к отправке из транзитного города',
  TAKEN_BY_TRANSPORTER_FROM_TRANSIT_CITY: 'Передано перевозчику в транзитном городе',
  SENT_TO_RECIPIENT_CITY: 'В пути в город получателя', ARRIVED_AT_RECIPIENT_CITY: 'Прибыло в город получателя',
  ACCEPTED_AT_RECIPIENT_CITY_WAREHOUSE: 'На складе получателя', ACCEPTED_AT_PICK_UP_POINT: 'В пункте выдачи',
  TAKEN_BY_COURIER: 'У курьера', RETURNED_TO_RECIPIENT_CITY_WAREHOUSE: 'Возвращено на склад в городе получателя',
  NOT_DELIVERED: 'Не доставлено',
} as const;

export type Shipment = { status: keyof typeof shipmentLabels; cdek_number: string | null;
  cancel_requested: boolean; label_requested: boolean; refund_review_required: boolean };
export type ShipmentState = { kind: 'missing' } | { kind: 'ready'; shipment: Shipment };

export function projectShipment(value: unknown): Shipment | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  if (typeof row.status !== 'string' || !Object.hasOwn(shipmentLabels, row.status) ||
      (row.cdek_number !== null && (typeof row.cdek_number !== 'string' || !/^\d{1,32}$/.test(row.cdek_number))) ||
      typeof row.cancel_requested !== 'boolean' || typeof row.label_requested !== 'boolean') return;
  return { status: row.status as Shipment['status'], cdek_number: row.cdek_number,
    cancel_requested: row.cancel_requested, label_requested: row.label_requested, refund_review_required: row.refund_review_required === true };
}

export function shipmentOrderId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 && !/[\x00-\x1f\x7f]/.test(value);
}
