import { isUtcWireDate } from './utc-wire-date';

export const manualPaymentLabels = {
  on_receipt: 'Оплата при получении',
  bank_transfer: 'Перевод по реквизитам',
} as const;

export const reserveHours = { min: 1, max: 720 };
export const transferInstructionsLimit = 4000;
export const confirmManualPaymentOperation = 'orders.manual_payment.confirm';

export type ManualPaymentMethods = {
  on_receipt: { enabled: boolean; reserve_hours: number };
  bank_transfer: {
    enabled: boolean;
    reserve_hours: number;
    instructions: string;
    require_confirmation_before_packing: boolean;
  };
};

export type ManualPaymentSettings = ManualPaymentMethods & { version: number };
export type ManualPaymentSettingsResult = { message: string; error?: boolean; conflict?: boolean };

const reservationStates = ['active', 'expired', 'released', 'consumed'] as const;
export type ManualPayment = {
  method: keyof typeof manualPaymentLabels;
  reserve_hours: number;
  reserve_until: string;
  reservation_state: typeof reservationStates[number];
  status: 'pending' | 'confirmed';
  require_confirmation_before_packing: boolean;
  amount: string;
  currency: string;
  confirmed_at: string | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isManualPaymentVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function validHours(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= reserveHours.min && value <= reserveHours.max;
}

export function projectManualPaymentSettings(value: unknown): ManualPaymentSettings | undefined {
  if (!record(value) || !isManualPaymentVersion(value.version) || !record(value.on_receipt) || !record(value.bank_transfer)) return;
  const receipt = value.on_receipt;
  const transfer = value.bank_transfer;
  if (typeof receipt.enabled !== 'boolean' || typeof transfer.enabled !== 'boolean' || (!receipt.enabled && !transfer.enabled) ||
      !validHours(receipt.reserve_hours) || !validHours(transfer.reserve_hours) ||
      typeof transfer.require_confirmation_before_packing !== 'boolean') return;
  if (transfer.instructions !== null && (typeof transfer.instructions !== 'string' ||
      Array.from(transfer.instructions).length > transferInstructionsLimit)) return;
  if (transfer.enabled && !transfer.instructions?.trim()) return;

  return {
    version: value.version,
    on_receipt: { enabled: receipt.enabled, reserve_hours: receipt.reserve_hours },
    bank_transfer: {
      enabled: transfer.enabled,
      reserve_hours: transfer.reserve_hours,
      instructions: transfer.instructions ?? '',
      require_confirmation_before_packing: transfer.require_confirmation_before_packing,
    },
  };
}

export function isManualPaymentAmount(amount: unknown, currency: unknown): boolean {
  return typeof amount === 'string' && /^\d+\.\d{2}$/.test(amount) &&
    typeof currency === 'string' && /^[A-Z]{3}$/.test(currency);
}

export function formatManualPaymentAmount({ amount, currency }: Pick<ManualPayment, 'amount' | 'currency'>) {
  const [whole, fraction] = amount.split('.');
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .formatToParts(BigInt(whole)).map(part => part.type === 'fraction' ? fraction : part.value).join('');
}

export function projectOrderManualPayment(value: unknown, orderId: string): { payment: ManualPayment; canConfirm: boolean } | undefined {
  if (!record(value) || value.order_id !== orderId || typeof value.can_confirm !== 'boolean' || !record(value.manual_payment)) return;
  const { method, settings_version, reserve_hours, reserve_until, reservation_state, status, amount, currency,
    confirmed_at, require_confirmation_before_packing } = value.manual_payment;
  if ((method !== 'on_receipt' && method !== 'bank_transfer') || !isManualPaymentVersion(settings_version) ||
      !validHours(reserve_hours) || !isUtcWireDate(reserve_until) ||
      (reservation_state !== 'active' && reservation_state !== 'expired' && reservation_state !== 'released' && reservation_state !== 'consumed') ||
      (status !== 'pending' && status !== 'confirmed') ||
      (status === 'pending' ? confirmed_at !== null : !isUtcWireDate(confirmed_at)) ||
      typeof require_confirmation_before_packing !== 'boolean' ||
      typeof amount !== 'string' || typeof currency !== 'string' || !isManualPaymentAmount(amount, currency)) return;
  return {
    payment: { method, reserve_hours, reserve_until, reservation_state, status, amount, currency,
      confirmed_at: typeof confirmed_at === 'string' ? confirmed_at : null, require_confirmation_before_packing },
    canConfirm: record(value.capabilities) && value.capabilities[confirmManualPaymentOperation] === true &&
      value.can_confirm && status === 'pending' && /[1-9]/.test(amount) &&
      (reservation_state === 'consumed' || (reservation_state === 'active' && Date.parse(reserve_until) > Date.now())),
  };
}

function parseHours(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value)) return null;
  const hours = Number(value);
  return validHours(hours) ? hours : null;
}

export function readManualPaymentForm(data: FormData):
  { methods: ManualPaymentMethods } | { error: string } {
  const receiptEnabled = data.get('receipt_enabled') === 'on';
  const transferEnabled = data.get('transfer_enabled') === 'on';
  if (!receiptEnabled && !transferEnabled) return { error: 'Включите хотя бы один способ оплаты.' };

  const receiptHours = parseHours(data.get('receipt_hours'));
  const transferHours = parseHours(data.get('transfer_hours'));
  if (receiptHours === null || transferHours === null) return { error: 'Укажите целый срок резерва от 1 до 720 часов.' };

  const rawInstructions = data.get('transfer_instructions');
  if (typeof rawInstructions !== 'string') return { error: 'Проверьте инструкцию для перевода.' };
  const instructions = rawInstructions.trim();
  if (transferEnabled && !instructions) return { error: 'Добавьте инструкцию для оплаты переводом.' };
  if (Array.from(instructions).length > transferInstructionsLimit) return { error: `Сократите инструкцию до ${transferInstructionsLimit} знаков.` };

  return { methods: {
    on_receipt: { enabled: receiptEnabled, reserve_hours: receiptHours },
    bank_transfer: {
      enabled: transferEnabled,
      reserve_hours: transferHours,
      instructions,
      require_confirmation_before_packing: data.get('transfer_confirmation') === 'on',
    },
  } };
}
