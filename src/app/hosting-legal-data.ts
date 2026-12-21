import { isDraftSellerLegalVersion } from './seller-legal-config';
import { isUtcWireDate } from './utc-wire-date';
import { sellerText, type SellerLanguage } from './seller-language';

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

const refusals: Record<HostingLegalRefusal, [string, string]> = {
  not_available: ['Статус проверки недоступен.', 'The verification status is unavailable.'],
  missing: ['Нет подтверждённого предложения для этого тарифа.', 'There is no verified offer for this plan.'],
  stale: ['Прежняя проверка больше не подходит. Оператор должен сверить действующие условия.',
    'The previous verification no longer applies. The operator must check the current terms.'],
  expired: ['Срок проверки истёк. Нужна повторная сверка у оператора.',
    'The verification has expired. The operator needs to check the offer again.'],
};
const maxKopecks = 9_223_372_036_854_775_807n;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function refusalMessage(status: HostingLegalRefusal, reason: unknown, language: SellerLanguage) {
  const t = sellerText(language);
  if (status === 'stale' && reason === 'seller_paid_offer_changed') {
    return t('Условия предложения изменились. Оператор должен сверить действующую редакцию, сумму и период.',
      'The offer has changed. The operator must check the current revision, amount, and period.');
  }
  if (status === 'stale' && reason === 'seller_paid_authority_changed') {
    return t('Нужна повторная проверка условий и допуска магазина у оператора.',
      'The operator needs to check the terms and shop eligibility again.');
  }
  return t(...refusals[status]);
}

function projectCheck(value: unknown, language: SellerLanguage): HostingLegalCheck | undefined {
  if (!isRecord(value) || typeof value.status !== 'string') return;
  if (Object.hasOwn(refusals, value.status)) {
    const status = value.status as HostingLegalRefusal;
    return { status, message: refusalMessage(status, value.reason, language) };
  }
  const { status, reason, version, currency, amount_kopecks: amountKopecks, period_start: periodStart,
    period_end: periodEnd, valid_until: validUntil } = value;
  if (status !== 'verified') return;
  if (reason !== null || typeof version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(version) ||
      isDraftSellerLegalVersion(version) || currency !== 'RUB' ||
      typeof amountKopecks !== 'string' || !/^[1-9][0-9]{0,18}$/.test(amountKopecks) || BigInt(amountKopecks) > maxKopecks ||
      !isUtcWireDate(periodStart) || !isUtcWireDate(periodEnd) || Date.parse(periodEnd) <= Date.parse(periodStart) ||
      !isUtcWireDate(validUntil) || Date.parse(validUntil) > Date.parse(periodEnd)) {
    return { status: 'not_available', message: refusalMessage('not_available', null, language) };
  }
  return { status, version, amountKopecks, periodStart, periodEnd, validUntil };
}

export function expireHostingLegal(data: HostingLegal, now = Date.now(), language: SellerLanguage = 'ru'): HostingLegal {
  function expire(check: HostingLegalCheck): HostingLegalCheck {
    return check.status === 'verified' && Date.parse(check.validUntil) <= now
      ? { status: 'expired', message: refusalMessage('expired', null, language) }
      : check;
  }
  return { pro: expire(data.pro), enterprise: expire(data.enterprise) };
}

export function projectHostingLegal(value: unknown, now = Date.now(), language: SellerLanguage = 'ru'): HostingLegal | undefined {
  if (!isRecord(value)) return;
  const pro = projectCheck(value.pro, language);
  const enterprise = projectCheck(value.enterprise, language);
  if (pro && enterprise) return expireHostingLegal({ pro, enterprise }, now, language);
}
