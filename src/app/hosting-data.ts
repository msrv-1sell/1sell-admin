import type { AiUsage } from './ai-usage-panel';
import type { SellerLanguage } from './seller-language';

export type ProQuote = {
  amount_kopecks: string;
  period_start: string;
  period_end: string;
};

type HostingPeriodStatus = 'unpaid' | 'scheduled' | 'active' | 'expired';
export type HostingInvoice = ProQuote & {
  external_number: string;
  plan: string;
  period_status: HostingPeriodStatus;
};

export type AiPackOffer = { code: string; tokens: string; amount_kopecks: string };
export type AiPackInvoice = AiPackOffer & {
  id: string;
  external_number: string;
  status: 'issued' | 'paid';
  paid_at: string | null;
};

type AssistantBudget = { limit: string; used: string; reserved: string; remaining: string };
type AssistantDetails = {
  included_limit: string;
  included_remaining: string;
  pack_remaining: string;
  reservation_tokens: string;
  estimate_tokens: string;
  estimated_requests: string;
};

export type Hosting = {
  plan: string;
  orders_count: number;
  agent_orders_count: number;
  orders_limit?: number | null;
  sku_count: number;
  sku_limit?: number | null;
  period_end: string | null;
  invoices?: HostingInvoice[];
  pro_quote?: ProQuote | null;
  pro_annual_quote?: ProQuote | null;
  ai_usage?: AiUsage;
  assistant_budget?: AssistantBudget;
  assistant_details?: AssistantDetails | null;
  ai_pack_offers?: AiPackOffer[];
  ai_pack_invoices?: AiPackInvoice[];
};

export const planLabels: Record<string, string> = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };
export const periodLabels: Record<SellerLanguage, Record<HostingPeriodStatus, string>> = {
  ru: { unpaid: 'Ожидает оплаты', scheduled: 'Оплачен, начнётся позже', active: 'Действует', expired: 'Завершён' },
  en: { unpaid: 'Awaiting payment', scheduled: 'Paid, starts later', active: 'Active', expired: 'Ended' },
};

const integers = { ru: new Intl.NumberFormat('ru-RU'), en: new Intl.NumberFormat('en-GB') };
const rubles = {
  ru: new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' }),
  en: new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
};

export function numberLabel(value: bigint | number, language: SellerLanguage = 'ru') {
  return integers[language].format(value);
}

export function invoiceAmount(kopecks: string | bigint, showWholeDecimals = false, language: SellerLanguage = 'ru') {
  const amount = BigInt(kopecks);
  const fractional = amount % 100n;
  if (!fractional && !showWholeDecimals) return `${numberLabel(amount / 100n, language)} ${language === 'en' ? 'RUB' : '₽'}`;
  const formatted = rubles[language].formatToParts(amount / 100n)
    .map(part => part.type === 'fraction' ? fractional.toString().padStart(2, '0') : part.value).join('');
  return language === 'en' ? `${formatted} RUB` : formatted;
}

export function positiveDecimal(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
}

export function isAiPackOffer(value: unknown): value is AiPackOffer {
  if (!value || typeof value !== 'object') return false;
  const offer = value as Partial<AiPackOffer>;
  return typeof offer.code === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(offer.code) &&
    positiveDecimal(offer.tokens) && offer.tokens.length <= 16 &&
    positiveDecimal(offer.amount_kopecks) && offer.amount_kopecks.length <= 12;
}

export function usableProQuote(quote?: ProQuote | null) {
  return quote && /^[1-9][0-9]{0,11}$/.test(quote.amount_kopecks) &&
    Date.parse(quote.period_end) > Date.parse(quote.period_start) ? quote : null;
}

export function annualSavings(monthly?: ProQuote | null, annual?: ProQuote | null) {
  if (!monthly || !annual || Date.parse(monthly.period_start) !== Date.parse(annual.period_start)) return 0n;
  const saving = BigInt(monthly.amount_kopecks) * 12n - BigInt(annual.amount_kopecks);
  return saving > 0n ? saving : 0n;
}

export function estimatedRequests(remaining: bigint, reservation: bigint, average: bigint) {
  return remaining < reservation || reservation <= 0n || average <= 0n ? 0n : 1n + (remaining - reservation) / average;
}

export function assistantBalance(budget: AssistantBudget, details?: AssistantDetails | null) {
  const remaining = BigInt(budget.remaining);
  const reservation = BigInt(details?.reservation_tokens ?? '3000');
  const average = BigInt(details?.estimate_tokens ?? '1000');
  return {
    remaining, reservation, average,
    included: BigInt(details?.included_limit ?? budget.limit),
    includedRemaining: BigInt(details?.included_remaining ?? budget.remaining),
    packRemaining: details ? BigInt(details.pack_remaining) : undefined,
    used: BigInt(budget.used),
    reserved: BigInt(budget.reserved),
    requests: details ? BigInt(details.estimated_requests) : estimatedRequests(remaining, reservation, average),
  };
}

export function quotaWarning(used: bigint, limit: bigint) {
  if (limit <= 0n || used * 5n < limit * 4n) return null;
  return used >= limit ? 100 : Number(used * 100n / limit);
}

export function nextUtcMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
