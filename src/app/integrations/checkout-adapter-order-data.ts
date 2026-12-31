import { matches, record, safeOrderRef, uuid } from './checkout-adapter-data';

const currencyCode = /^[A-Z]{3}$/;
const decimal = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?$/;
const quantityPattern = /^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{0,2}[1-9])?$/;
const refundLineId = /^(?:item-[1-9][0-9]{0,18}|delivery)$/;

export type Money = { currency: string; minor_units: number; scale: number };
export type RefundSelection = { full: true } | { lines: ({ line_id: string; quantity: string } | { line_id: 'delivery'; minor_units: number })[] };
type Receipt = 'pending' | 'succeeded' | 'cancelled';
type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'unknown';
type RefundLine = { line_id: string; quantity: string | null; money: Money; title?: string };
type Refund = { refund_id: string; status: RefundStatus; receipt_status: Receipt | null; money: Money; lines: RefundLine[] };
export type RefundState = { remaining: Money; payment_receipt_status: Receipt | null; available_lines: RefundLine[];
  refunds: Refund[]; can_full_refund: boolean; can_partial_refund: boolean };

export function money(value: unknown): Money | undefined {
  const part = record(value);
  if (part && matches(part.currency, currencyCode) && typeof part.minor_units === 'number' &&
      Number.isSafeInteger(part.minor_units) && part.minor_units >= 0) {
    const places = part.scale ?? scale(part.currency);
    if (typeof places === 'number' && Number.isInteger(places) && places >= 0 && places <= 6) {
      return { currency: part.currency, minor_units: part.minor_units, scale: places };
    }
  }
}

function scale(currency: string) {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function minorUnits(amount: string, reference: Pick<Money, 'scale'>): number | undefined {
  const fraction = reference.scale;
  const parts = /^(\d{1,12})(?:[.,](\d{1,6}))?$/.exec(amount.trim());
  if (!parts || (parts[2]?.length ?? 0) > fraction) return;
  const minor = Number(parts[1] + (parts[2] ?? '').padEnd(fraction, '0'));
  if (Number.isSafeInteger(minor)) return minor;
}

export function formatAdapterMoney(value: Money, locale: string) {
  const places = value.scale;
  const base = 10n ** BigInt(places);
  const units = BigInt(value.minor_units);
  const number = new Intl.NumberFormat(locale, { style: 'currency', currency: value.currency,
    minimumFractionDigits: places, maximumFractionDigits: places });
  return number.formatToParts(units / base).map(part =>
    part.type === 'fraction' ? String(units % base).padStart(places, '0') : part.value).join('');
}

export function sellerOrderMoney(value: unknown, expectedCurrency?: string | null): Money | undefined {
  const part = record(value);
  if (!part || typeof part.scale !== 'number') return;
  const amount = money(part);
  if (amount && (!expectedCurrency || amount.currency === expectedCurrency)) return amount;
}

export function sellerItemMoney(amount: string | null, reference: Money | undefined): Money | undefined {
  if (!reference || amount === null) return;
  // Normalize only trailing zeroes added by the database's fixed decimal scale.
  const precision = amount.indexOf('.');
  const input = precision < 0 ? amount : amount.replace(/0+$/, '').replace(/\.$/, '');
  const units = minorUnits(input, reference);
  if (units !== undefined) return { ...reference, minor_units: units };
}

export function hasNoCarrierShipment(value: unknown): boolean {
  if (value === null) return true;
  const shipping = record(value);
  if (!shipping || (shipping.method !== 'delivery' && shipping.method !== 'pickup' && shipping.method !== null)) return false;
  const address = shipping.address;
  const fee = shipping.fee;
  return (address === null || typeof address === 'string') &&
    (fee === null || (typeof fee === 'string' && /^\d+(?:\.\d+)?$/.test(fee))) &&
    (shipping.money == null || sellerOrderMoney(shipping.money) !== undefined);
}

function displayMoney(value: unknown, currency: string, amount: unknown): Money | undefined {
  const exact = money(value);
  if (exact) return exact.currency === currency ? exact : undefined;
  if (!matches(amount, decimal)) return;
  const places = scale(currency);
  const units = minorUnits(amount, { scale: places });
  if (units !== undefined) return { currency, minor_units: units, scale: places };
}

export function parseRefundSelection(raw: unknown): RefundSelection | undefined {
  const data = record(raw);
  if (!data || Object.keys(data).length !== 1) return;
  if (data.full === true) return { full: true };
  if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length > 101) return;
  const lines: Extract<RefundSelection, { lines: unknown }>['lines'] = [];
  for (const rawLine of data.lines) {
    const row = record(rawLine);
    if (!row || Object.keys(row).length !== 2 || !matches(row.line_id, refundLineId) ||
        lines.some(line => line.line_id === row.line_id)) return;
    if (row.line_id === 'delivery') {
      if (typeof row.minor_units !== 'number' || !Number.isSafeInteger(row.minor_units) || row.minor_units <= 0) return;
      lines.push({ line_id: 'delivery', minor_units: row.minor_units });
    } else {
      if (!matches(row.quantity, quantityPattern) || !/[1-9]/.test(row.quantity)) return;
      lines.push({ line_id: row.line_id, quantity: row.quantity });
    }
  }
  return { lines };
}

function receipt(status: unknown): Receipt | null {
  return status === 'pending' || status === 'succeeded' || status === 'cancelled' ? status : null;
}

function displayLine(raw: unknown, reference: Money): RefundLine | undefined {
  const row = record(raw);
  if (!row || !matches(row.line_id, refundLineId)) return;
  const amount = displayMoney(row.money ?? { ...reference, minor_units: row.minor_units }, reference.currency, row.amount);
  const qty = matches(row.quantity, quantityPattern) ? row.quantity : null;
  if (!amount || (row.line_id !== 'delivery' && qty === null)) return;
  const title = typeof row.title === 'string' && row.title.length <= 256 ? row.title : undefined;
  return { line_id: row.line_id, quantity: qty, money: amount, ...(title ? { title } : {}) };
}

export function projectRefund(value: unknown, currency?: string): Refund | undefined {
  const row = record(value);
  if (!row || !matches(row.refund_id, uuid) || !Array.isArray(row.lines) || row.lines.length > 101) return;
  const status = row.status;
  const code = money(row.money)?.currency ?? row.currency;
  if (!matches(code, currencyCode) || (currency && code !== currency) ||
      (status !== 'pending' && status !== 'succeeded' && status !== 'failed' && status !== 'unknown')) return;
  const amount = displayMoney(row.money, code, row.amount);
  if (!amount) return;
  const lines = row.lines.map(line => displayLine(line, amount));
  if (!lines.every(line => line !== undefined)) return;
  return { refund_id: row.refund_id, status, receipt_status: receipt(row.receipt_status), money: amount, lines };
}

export function projectRefundState(value: unknown): RefundState | undefined {
  const row = record(value);
  const code = money(row?.remaining_money)?.currency ?? row?.currency;
  if (!row || !matches(code, currencyCode) || !Array.isArray(row.available_lines) || row.available_lines.length > 101 ||
      !Array.isArray(row.refunds)) return;
  const remaining = displayMoney(row.remaining_money ?? { currency: code, minor_units: row.remaining_minor_units }, code, row.remaining_amount);
  if (!remaining) return;
  const lines = row.available_lines.map(line => displayLine(line, remaining));
  const refunds = row.refunds.map(refund => projectRefund(refund, code));
  if (!lines.every(line => line !== undefined) || !refunds.every(refund => refund !== undefined)) return;
  return { remaining, available_lines: lines, refunds, payment_receipt_status: receipt(row.payment_receipt_status),
    can_full_refund: row.can_full_refund === true, can_partial_refund: row.can_partial_refund === true };
}

const shipmentOperations = ['create', 'reconcile', 'cancel', 'prepare_label', 'label'] as const;
export type ShipmentOperation = typeof shipmentOperations[number];
export const shipmentActionKinds = ['label', 'cancel'] as const;
export type ShipmentActionKind = typeof shipmentActionKinds[number];
const shipmentActionStatuses = ['pending', 'succeeded', 'failed', 'unknown'] as const;
export type ShipmentActionStatus = typeof shipmentActionStatuses[number];
export type Shipment = { shipment_id: string; status: string | null; tracking_number: string | null; actions: ShipmentOperation[];
  parcel_ids: string[]; action_statuses?: Partial<Record<ShipmentActionKind, ShipmentActionStatus>> };
export type CarrierParcel = {
  parcel_id: string;
  outer_mm: { length: number; width: number; height: number };
  gross_g: number;
  volumetric_weight_g?: number;
  chargeable_weight_g?: number;
  items: { offer_id: string; quantity: number }[];
};
export type CarrierOrder = { method: 'pickup_point' | 'door'; money: Money; eta?: { min_days: number; max_days: number };
  label?: string; address?: string; pickup_point_id?: string; shipments: Shipment[]; parcels: CarrierParcel[] };

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function projectCarrierParcel(raw: unknown): CarrierParcel | undefined {
  const row = record(raw);
  const outer = record(row?.outer_mm);
  if (!row || !safeOrderRef(row.parcel_id) || !outer ||
      !positiveInteger(outer.length) || !positiveInteger(outer.width) || !positiveInteger(outer.height) ||
      !positiveInteger(row.gross_g) || !Array.isArray(row.items) || !row.items.length || row.items.length > 100) return;
  const items = row.items.map(value => {
    const item = record(value);
    return item && safeOrderRef(item.offer_id) && positiveInteger(item.quantity)
      ? { offer_id: item.offer_id, quantity: item.quantity } : undefined;
  });
  if (!items.every(item => item !== undefined) || new Set(items.map(item => item.offer_id)).size !== items.length) return;
  return { parcel_id: row.parcel_id, outer_mm: { length: outer.length, width: outer.width, height: outer.height },
    gross_g: row.gross_g, items,
    ...(positiveInteger(row.volumetric_weight_g) ? { volumetric_weight_g: row.volumetric_weight_g } : {}),
    ...(positiveInteger(row.chargeable_weight_g) ? { chargeable_weight_g: row.chargeable_weight_g } : {}) };
}

function projectCarrierParcels(raw: unknown): CarrierParcel[] {
  if (!Array.isArray(raw) || raw.length > 100) return [];
  const parcels = raw.map(projectCarrierParcel);
  if (!parcels.every(parcel => parcel !== undefined) || new Set(parcels.map(parcel => parcel.parcel_id)).size !== parcels.length) return [];
  return parcels;
}

function shipmentActionStatus(value: unknown): ShipmentActionStatus | undefined {
  return shipmentActionStatuses.find(status => status === value);
}

export function projectShipmentAction(raw: unknown, action: ShipmentActionKind) {
  const row = record(raw);
  const status = shipmentActionStatus(row?.status);
  if (row?.action === action && matches(row.operation_id, uuid) && status) return { status };
}

function projectShipment(raw: unknown): Shipment | undefined {
  const row = record(raw);
  if (!row || !safeOrderRef(row.shipment_id) || !Array.isArray(row.parcel_ids) || !row.parcel_ids.length ||
      row.parcel_ids.length > 100 || !row.parcel_ids.every(safeOrderRef) || new Set(row.parcel_ids).size !== row.parcel_ids.length) return;
  const actions = Array.isArray(row.actions) ? shipmentOperations.filter(action => (row.actions as unknown[]).includes(action)) : [];
  const statuses = record(row.action_statuses);
  const action_statuses: Partial<Record<ShipmentActionKind, ShipmentActionStatus>> = {};
  for (const kind of shipmentActionKinds) {
    const status = shipmentActionStatus(statuses?.[kind]);
    if (status) action_statuses[kind] = status;
  }
  const text = (value: unknown) => typeof value === 'string' && value.length <= 128 ? value : null;
  return { shipment_id: row.shipment_id, status: text(row.status), tracking_number: text(row.tracking_number),
    actions, parcel_ids: row.parcel_ids, ...(Object.keys(action_statuses).length ? { action_statuses } : {}) };
}

export function projectCarrierOrder(raw: unknown): CarrierOrder | undefined {
  const row = record(raw);
  if (!row || (row.delivery_mode !== 'pickup_point' && row.delivery_mode !== 'door') ||
      !Array.isArray(row.shipments) || row.shipments.length > 100) return;
  const cost = money(row.money);
  const shipments = row.shipments.map(projectShipment);
  if (!cost || !shipments.every(item => item !== undefined) || new Set(shipments.map(item => item.shipment_id)).size !== shipments.length) return;
  const time = record(row.eta);
  const eta = time && typeof time.min_days === 'number' && typeof time.max_days === 'number' && Number.isInteger(time.min_days) &&
    Number.isInteger(time.max_days) && time.min_days >= 0 && time.max_days <= 365 && time.min_days <= time.max_days
    ? { min_days: time.min_days, max_days: time.max_days } : undefined;
  const display = record(row.address)?.display;
  const address = typeof display === 'string' && display.length <= 512 ? display : undefined;
  const label = typeof row.label === 'string' && row.label.length <= 128 ? row.label : undefined;
  const pointCode = row.pickup_point_id ?? row.pickup_point_code;
  const point = row.delivery_mode === 'pickup_point' && typeof pointCode === 'string' && pointCode.length > 0 && pointCode.length <= 256
    ? pointCode : undefined;
  return { method: row.delivery_mode, money: cost, eta, address, label, pickup_point_id: point, shipments,
    parcels: projectCarrierParcels(row.parcels) };
}
