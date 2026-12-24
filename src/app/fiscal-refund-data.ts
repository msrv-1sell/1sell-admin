export type RefundLine = {
  line_id: string;
  kind: 'item' | 'delivery';
  description: string;
  paid_quantity: string;
  available_quantity: string;
  unit_amount: string;
};
type LineSelection = { line_id: string; quantity: string };
export type RefundSelection = { payment_id: string; lines: LineSelection[] };
export type FiscalRefund = {
  id: string;
  payment_id: string;
  amount: string;
  currency: 'RUB';
  status: 'created' | 'pending' | 'succeeded' | 'failed';
  receipt_registration: 'pending' | 'succeeded' | 'canceled' | null;
  lines: (LineSelection & { amount: string })[];
};
export type FiscalRefundState = {
  payment_id: string;
  currency: 'RUB';
  can_create: boolean;
  block_reason: FiscalRefundBlockReason | null;
  lines: RefundLine[];
  refunds: FiscalRefund[];
};

export const maxRefundLines = 80;
export const maxRefundQuantityLength = 13;
export const refundKey = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const decimalAmount = /^\d{1,15}\.\d{2}$/;
const status = ['created', 'pending', 'succeeded', 'failed'] as const;
const receiptStatus = ['pending', 'succeeded', 'canceled'] as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value);
}

function receiptLineId(value: unknown): value is string {
  return typeof value === 'string' && /^receipt-(?:0|[1-7]?[0-9])$/.test(value);
}

function amount(value: unknown): value is string {
  return typeof value === 'string' && decimalAmount.test(value);
}

export function fiscalRefundOrderId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 &&
    value !== '.' && value !== '..' && !/[\/\\\x00-\x1f\x7f]/.test(value);
}

export function refundQuantityUnits(value: unknown): bigint | null {
  if (typeof value !== 'string' || value.length > maxRefundQuantityLength) return null;
  const parts = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(value);
  return parts ? BigInt(parts[1]) * 1000n + BigInt((parts[2] ?? '').padEnd(3, '0')) : null;
}

function wireQuantity(units: bigint) {
  return (units / 1000n).toString() + '.' + (units % 1000n).toString().padStart(3, '0');
}

function selectionLine(value: unknown): LineSelection | undefined {
  const row = record(value);
  if (!row || !receiptLineId(row.line_id) || typeof row.quantity !== 'string' ||
      !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(row.quantity)) return;
  const units = refundQuantityUnits(row.quantity);
  if (units === null || units <= 0n) return;
  return { line_id: row.line_id, quantity: wireQuantity(units) };
}

function unique<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}

export function parseRefundSelection(value: unknown): RefundSelection | undefined {
  const row = record(value);
  if (!row || Object.keys(row).length !== 2 || !identifier(row.payment_id) || !Array.isArray(row.lines) ||
      row.lines.length < 1 || row.lines.length > maxRefundLines) return;
  const lines = row.lines.map(value => {
    const line = record(value);
    return line && Object.keys(line).length === 2 ? selectionLine(line) : undefined;
  });
  if (lines.some(line => !line)) return;
  const parsed = lines as LineSelection[];
  if (!unique(parsed, line => line.line_id)) return;
  return { payment_id: row.payment_id, lines: parsed };
}

export function projectFiscalRefund(value: unknown): FiscalRefund | undefined {
  const row = record(value);
  if (!row || !identifier(row.id) || !identifier(row.payment_id) ||
      !amount(row.amount) || row.currency !== 'RUB' || !status.some(value => value === row.status) ||
      !(row.receipt_registration === null || receiptStatus.some(value => value === row.receipt_registration)) ||
      !Array.isArray(row.lines) || row.lines.length > maxRefundLines) return;
  const lines = row.lines.map(value => {
    const selection = selectionLine(value);
    const line = record(value);
    if (selection && line && amount(line.amount)) return { ...selection, amount: line.amount };
  });
  if (lines.some(line => !line)) return;
  const parsed = lines as FiscalRefund['lines'];
  if (!unique(parsed, line => line.line_id)) return;
  return {
    id: row.id, payment_id: row.payment_id, amount: row.amount, currency: row.currency, status: row.status as FiscalRefund['status'],
    receipt_registration: row.receipt_registration as FiscalRefund['receipt_registration'], lines: parsed,
  };
}

function projectLine(value: unknown): RefundLine | undefined {
  const line = record(value);
  if (!line || !receiptLineId(line.line_id) || (line.kind !== 'item' && line.kind !== 'delivery') ||
      typeof line.description !== 'string' || !line.description.trim() || line.description.length > 256 ||
      typeof line.paid_quantity !== 'string' || typeof line.available_quantity !== 'string' ||
      line.paid_quantity.includes(',') || line.available_quantity.includes(',') || !amount(line.unit_amount)) return;
  const paid = refundQuantityUnits(line.paid_quantity);
  const available = refundQuantityUnits(line.available_quantity);
  if (paid === null || paid <= 0n || available === null || available > paid || BigInt(line.unit_amount.replace('.', '')) <= 0n ||
      (line.kind === 'delivery' && (paid !== 1000n || (available !== 0n && available !== 1000n)))) return;
  return {
    line_id: line.line_id, kind: line.kind, description: line.description, paid_quantity: wireQuantity(paid),
    available_quantity: wireQuantity(available), unit_amount: line.unit_amount,
  };
}

export function projectFiscalRefundState(value: unknown, canWrite: boolean): FiscalRefundState | undefined {
  const row = record(value);
  if (!row || !identifier(row.payment_id) || row.currency !== 'RUB' ||
      typeof row.can_create !== 'boolean' || !Array.isArray(row.lines) || row.lines.length > maxRefundLines ||
      !Array.isArray(row.refunds)) return;
  const lines = row.lines.map(projectLine);
  const refunds = row.refunds.map(projectFiscalRefund);
  if (lines.some(line => !line) || refunds.some(refund => !refund ||
    refund.payment_id !== row.payment_id || refund.currency !== row.currency)) return;
  const parsedLines = lines as RefundLine[];
  const parsedRefunds = refunds as FiscalRefund[];
  if (!unique(parsedLines, line => line.line_id) || !unique(parsedRefunds, refund => refund.id)) return;
  return { payment_id: row.payment_id, currency: row.currency, can_create: canWrite && row.can_create && row.block_reason === null,
    block_reason: fiscalRefundReason(row.block_reason), lines: canWrite ? parsedLines : [], refunds: parsedRefunds };
}

export function refundDraft(paymentId: string, lines: RefundLine[], selection: Record<string, string>) {
  if (Object.keys(selection).length === 0) return null;
  let total = 0n;
  const chosen: LineSelection[] = [];
  for (const line of lines) {
    if (!Object.hasOwn(selection, line.line_id)) continue;
    const units = refundQuantityUnits(selection[line.line_id]);
    const available = refundQuantityUnits(line.available_quantity);
    if (units === null || units <= 0n || available === null || units > available ||
        (line.kind === 'delivery' && units !== 1000n)) return null;
    const product = units * BigInt(line.unit_amount.replace('.', ''));
    if (product % 1000n !== 0n) return null;
    total += product / 1000n;
    chosen.push({ line_id: line.line_id, quantity: wireQuantity(units) });
  }
  if (chosen.length !== Object.keys(selection).length) return null;
  chosen.sort((a, b) => a.line_id.localeCompare(b.line_id, 'en'));
  const decimal = (total / 100n).toString() + '.' + (total % 100n).toString().padStart(2, '0');
  return { selection: { payment_id: paymentId, lines: chosen }, amount: decimal };
}

export function formatRefundAmount(value: string, currency: string, locale: string) {
  const [whole, cents] = value.split('.');
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .formatToParts(BigInt(whole)).map(part => part.type === 'fraction' ? cents : part.value).join('');
}

const blockReasons = [
  'fiscal_refund_payment_not_refundable', 'fiscal_refund_snapshot_unavailable',
  'fiscal_refund_receipt_not_registered', 'fiscal_refund_history_unallocated',
  'fiscal_refund_line_unavailable', 'fiscal_refund_provider_unavailable',
] as const;
const errorCodes = [
  ...blockReasons, 'unauthorized', 'fiscal_refund_forbidden', 'fiscal_refund_not_found',
  'fiscal_refund_invalid_request', 'fiscal_refund_idempotency_conflict', 'fiscal_refund_invalid_amount',
] as const;
export type FiscalRefundBlockReason = typeof blockReasons[number];
export type FiscalRefundErrorCode = typeof errorCodes[number];

function fiscalRefundReason(value: unknown): FiscalRefundBlockReason | null {
  return blockReasons.find(code => code === value) ?? null;
}

export function fiscalRefundErrorCode(value: unknown): FiscalRefundErrorCode | undefined {
  return errorCodes.find(code => code === value);
}
