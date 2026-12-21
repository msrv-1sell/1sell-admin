import { isUtcWireDate } from '../utc-wire-date';

export const extensionEnrollmentProducts = {
  'connector.ozon': { ru: 'Ozon', en: 'Ozon', operation: 'integrations.manage' },
  'connector.wildberries': { ru: 'Wildberries', en: 'Wildberries', operation: 'integrations.manage' },
  'connector.yandex-market': { ru: 'Яндекс Маркет', en: 'Yandex Market', operation: 'integrations.manage' },
  'storefront.studio-pro': { ru: 'Студия Про', en: 'Studio Pro', operation: 'appearance.write' },
} as const;

export type ExtensionEnrollmentProduct = keyof typeof extensionEnrollmentProducts;

export function isExtensionEnrollmentProduct(value: string): value is ExtensionEnrollmentProduct {
  return Object.hasOwn(extensionEnrollmentProducts, value);
}

export const gitSellSubscriptions = 'https://gitsell.ru/account?tab=subscriptions';

const maxCodeLifetime = 15 * 60_000;
const states = ['pending', 'confirmed', 'expired', 'revoked', 'unavailable'] as const;
export type EnrollmentStatus = typeof states[number];
export type EnrollmentState = { assignment_id: string; status: EnrollmentStatus; expires_at: string | null; issuance_ready: false };
export type EnrollmentStart = { assignment_id: string; code: string; expires_at: string };
export type EnrollmentRequest = { operation: 'start' } | { operation: 'status'; assignmentId?: string } |
  { operation: 'confirm'; assignmentId: string };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assignmentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

function deadline(value: unknown): value is string {
  return isUtcWireDate(value) && /\.\d{6}Z$/.test(value);
}

export function readEnrollmentRequest(value: unknown): EnrollmentRequest | undefined {
  if (!record(value)) return;
  if ((value.operation === 'start' || value.operation === 'status') && Object.keys(value).length === 1) {
    return { operation: value.operation };
  }
  if ((value.operation === 'status' || value.operation === 'confirm') && Object.keys(value).length === 2 &&
      assignmentId(value.assignment_id)) return { operation: value.operation, assignmentId: value.assignment_id };
}

export function readEnrollmentStart(value: unknown): EnrollmentStart | undefined {
  if (!record(value) || !assignmentId(value.assignment_id) || !deadline(value.expires_at) ||
      typeof value.code !== 'string' || !/^1sell-saas-v1:[0-9a-f]{64}$/.test(value.code)) return;
  return { assignment_id: value.assignment_id, code: value.code, expires_at: value.expires_at };
}

export function projectEnrollmentStart(value: unknown, now = Date.now()): EnrollmentStart | undefined {
  const started = readEnrollmentStart(value);
  if (!started) return;
  const remaining = Date.parse(started.expires_at) - now;
  if (remaining <= 0 || remaining > maxCodeLifetime) return;
  return started;
}

export function projectEnrollmentState(value: unknown, id?: string): EnrollmentState | undefined {
  if (!record(value) || !assignmentId(value.assignment_id) || (id && value.assignment_id !== id) ||
      value.issuance_ready !== false) return;
  const status = states.find(state => state === value.status);
  if (!status) return;
  const expires_at = deadline(value.expires_at) ? value.expires_at : null;
  if (expires_at === null && (status === 'pending' || value.expires_at != null)) return;
  return { assignment_id: value.assignment_id, status, expires_at, issuance_ready: false };
}
