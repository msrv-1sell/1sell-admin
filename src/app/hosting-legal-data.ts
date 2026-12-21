import { isDraftSellerLegalVersion } from './seller-legal-config';
import { isUtcWireDate } from './utc-wire-date';

export const hostingLegalPlans = ['pro', 'enterprise'] as const;
export type HostingLegalPlan = typeof hostingLegalPlans[number];

type HostingLegalRefusal = 'not_available' | 'missing' | 'stale' | 'expired';
type VerifiedHostingOffer = {
  status: 'verified';
  version: string;
  amountKopecks: string;
  periodStart: string;
  periodEnd: string;
  validUntil: string;
};
export type HostingLegalCheck = VerifiedHostingOffer | { status: HostingLegalRefusal; message: string };
export type HostingLegal = Record<HostingLegalPlan, HostingLegalCheck>;

const refusals: Record<HostingLegalRefusal, string> = {
  not_available: 'Статус проверки недоступен.',
  missing: 'Нет подтверждённого предложения для этого тарифа.',
  stale: 'Прежняя проверка больше не подходит. Оператор должен сверить действующие условия.',
  expired: 'Срок проверки истёк. Нужна повторная сверка у оператора.',
};
const maxKopecks = 9_223_372_036_854_775_807n;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function refusalMessage(status: HostingLegalRefusal, reason: unknown) {
  if (status === 'stale' && reason === 'seller_paid_offer_changed') {
    return 'Условия предложения изменились. Оператор должен сверить действующую редакцию, сумму и период.';
  }
  if (status === 'stale' && reason === 'seller_paid_authority_changed') {
    return 'Нужна повторная проверка условий и допуска магазина у оператора.';
  }
  return refusals[status];
}

function projectCheck(value: unknown): HostingLegalCheck | undefined {
  if (!isRecord(value) || typeof value.status !== 'string') return;
  if (Object.hasOwn(refusals, value.status)) {
    const status = value.status as HostingLegalRefusal;
    return { status, message: refusalMessage(status, value.reason) };
  }
  const { status, reason, version, currency, amount_kopecks: amountKopecks, period_start: periodStart,
    period_end: periodEnd, valid_until: validUntil } = value;
  if (status !== 'verified') return;
  if (reason !== null || typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(version) ||
      isDraftSellerLegalVersion(version) || currency !== 'RUB' ||
      typeof amountKopecks !== 'string' || !/^[1-9][0-9]{0,18}$/.test(amountKopecks) || BigInt(amountKopecks) > maxKopecks ||
      !isUtcWireDate(periodStart) || !isUtcWireDate(periodEnd) || Date.parse(periodEnd) <= Date.parse(periodStart) ||
      !isUtcWireDate(validUntil) || Date.parse(validUntil) > Date.parse(periodEnd)) {
    return { status: 'not_available', message: refusals.not_available };
  }
  return { status, version, amountKopecks, periodStart, periodEnd, validUntil };
}

export function expireHostingLegal(data: HostingLegal, now = Date.now()): HostingLegal {
  function expire(check: HostingLegalCheck): HostingLegalCheck {
    return check.status === 'verified' && Date.parse(check.validUntil) <= now
      ? { status: 'expired', message: refusals.expired }
      : check;
  }
  return { pro: expire(data.pro), enterprise: expire(data.enterprise) };
}

export function projectHostingLegal(value: unknown, now = Date.now()): HostingLegal | undefined {
  if (!isRecord(value)) return;
  const pro = projectCheck(value.pro);
  const enterprise = projectCheck(value.enterprise);
  if (pro && enterprise) return expireHostingLegal({ pro, enterprise }, now);
}
