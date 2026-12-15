import { parseSellerLegalDocuments, sellerLegalVersion, type SellerLegalDocuments } from './seller-legal-config';

export type LegalSnapshot = { version: string; sha256: string; slug: string; hostname: string };
export type LegalManifest = LegalSnapshot & { party: string; documents: SellerLegalDocuments };
export type LegalReceipt = LegalManifest & { tenant_id: string; accepted_at: string };

export const legalUnavailable = 'Подключение магазина сейчас недоступно. Проверьте допуск и документы у оператора сервиса.';
export const legalChanged = 'Редакция или условия подключения изменились. Откройте актуальные документы и подтвердите их заново.';
export const paidInvoicesUnavailable = 'Новые счета недоступны до проверки подписанного индивидуального приложения и поручения.';

const restrictionReasons = {
  operator_review: 'Проверка оператором сервиса',
  policy_review: 'Проверка соблюдения правил сервиса',
  content_review: 'Проверка материалов магазина',
};
export type SellerRestriction =
  | { kind: 'active'; reason: string; decidedAt: string; reviewAt: string }
  | { kind: 'clear' | 'unknown' };

export function sellerLegalMode(mode: string | undefined, integrationMode: string | undefined) {
  if (integrationMode === 'on-prem' || mode === undefined || mode === 'pilot') return 'pilot';
  return mode === 'required' ? 'required' : 'blocked';
}

export function canIssueSellerMcp(mode: ReturnType<typeof sellerLegalMode>, restriction?: SellerRestriction) {
  return mode !== 'blocked' && restriction?.kind !== 'active';
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

function instant(value: unknown): value is string {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function projectSellerRestriction(value: unknown): SellerRestriction {
  const fields = record(value);
  if (fields?.restricted === false && fields.scope === null && fields.reason === null &&
      fields.decided_at === null && fields.review_at === null) return { kind: 'clear' };
  if (fields?.restricted === true && fields.scope === 'store' && typeof fields.reason === 'string' &&
      Object.hasOwn(restrictionReasons, fields.reason) && instant(fields.decided_at) && instant(fields.review_at) &&
      Date.parse(fields.review_at) >= Date.parse(fields.decided_at)) {
    return { kind: 'active', reason: restrictionReasons[fields.reason as keyof typeof restrictionReasons],
      decidedAt: fields.decided_at, reviewAt: fields.review_at };
  }
  return { kind: 'unknown' };
}

function snapshot(version: unknown, sha256: unknown, slug: unknown, hostname: unknown): LegalSnapshot | undefined {
  if (sellerLegalVersion(version) && typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) &&
      typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(slug) &&
      typeof hostname === 'string' && hostname.length <= 253 && hostname.startsWith(slug + '.') &&
      hostname.split('.').length >= 3 && hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    return { version, sha256, slug, hostname };
  }
}

function manifest(fields: Record<string, unknown> | undefined): LegalManifest | undefined {
  if (!fields) return;
  const identity = snapshot(fields.version, fields.sha256, fields.slug, fields.hostname);
  const documents = parseSellerLegalDocuments(fields.documents);
  const party = fields.party;
  if (identity && documents && typeof party === 'string' && party.trim() && !/[\u0000-\u001f\u007f]/.test(party)) {
    return { ...identity, party, documents };
  }
}

function receipt(fields: Record<string, unknown> | undefined): LegalReceipt | undefined {
  const historical = manifest(fields);
  const accepted_at = fields?.accepted_at;
  const tenant_id = fields?.tenant_id;
  if (historical && typeof tenant_id === 'string' && !!tenant_id && !/[/\\\u0000-\u001f\u007f]/.test(tenant_id) &&
      tenant_id !== '.' && tenant_id !== '..' && instant(accepted_at)) return { ...historical, tenant_id, accepted_at };
}

export function projectSellerOnboardingLegal(value: unknown) {
  const fields = record(value);
  if (!fields || typeof fields.required !== 'boolean' || typeof fields.eligible !== 'boolean') return;
  return {
    required: fields.required,
    manifest: fields.required && fields.eligible ? manifest(fields) : undefined,
    receipt: receipt(record(fields.receipt)),
  };
}

function oneField(form: FormData, key: string) {
  const values = form.getAll(key);
  return values.length === 1 ? values[0] : undefined;
}

export function readLegalSnapshot(form: FormData) {
  return snapshot(oneField(form, 'legal_version'), oneField(form, 'legal_sha256'), oneField(form, 'slug'), oneField(form, 'legal_hostname'));
}

export function hasSellerLegalConfirmations(form: FormData) {
  return oneField(form, 'accept_offer') === 'true' && oneField(form, 'accept_processing') === 'true';
}

export function sellerLegalAcceptance({ version, sha256 }: LegalSnapshot) {
  return { version, sha256, accept_offer: true, accept_processing: true };
}

export function sameLegalSnapshot(first: LegalSnapshot, second: LegalSnapshot) {
  return first.version === second.version && first.sha256 === second.sha256 && first.slug === second.slug &&
    first.hostname === second.hostname;
}

export function sellerLegalError(status: number, body: unknown) {
  const value = record(body);
  const code = (record(value?.error) ?? record(value?.detail))?.code;
  if (status === 409 && code === 'seller_legal_changed') return 'changed';
  if (status === 403 && code === 'seller_legal_unavailable') return 'unavailable';
}
