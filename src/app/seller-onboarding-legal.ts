import { checkAccess, core, sellerOnboarding, shopApi } from './core';
import { isStrictSellerLegalPackage, parseSellerLegalNotices, sameSellerLegalDocuments, sellerLegalHttpsUrl } from './seller-legal-config';
import { projectSellerOnboardingLegal, projectSellerRestriction, sameLegalSnapshot, sellerLegalMode, type LegalManifest, type LegalSnapshot } from './seller-onboarding-legal-data';

export const legalAiUnavailable = 'В строгом режиме ИИ в карточке товара доступен только после отдельного допуска. Ручное редактирование доступно.';

export function sellerLegalPolicy() {
  const mode = sellerLegalMode(process.env.SAAS_LEGAL_MODE, process.env.INTEGRATION_ACCESS_MODE);
  const parsed = parseSellerLegalNotices(process.env.SELLER_LEGAL_NOTICES);
  const notices = parsed && (mode !== 'required' || isStrictSellerLegalPackage(parsed)) ? parsed : undefined;
  return { mode, notices, allowed: mode === 'pilot' || (mode === 'required' && !!notices) } as const;
}

export function sellerLegalContact() {
  if (sellerLegalPolicy().mode === 'required') return sellerLegalHttpsUrl(process.env.SELLER_LEGAL_CONTACT_URL);
}

export async function readSellerRestriction(tenant: string, token: string) {
  const result = await core<unknown>(shopApi(tenant) + '/legal/restriction', { token }).catch(() => undefined);
  return projectSellerRestriction(result);
}

export async function readSellerOnboardingLegal(token: string) {
  try {
    return projectSellerOnboardingLegal(await core<unknown>(sellerOnboarding + '/legal', { token }));
  } catch {
    return undefined;
  }
}

export function matchesSellerNotices(manifest: LegalManifest, notices: ReturnType<typeof parseSellerLegalNotices>) {
  return !!manifest && !!notices && manifest.version === notices.version &&
    sameSellerLegalDocuments(manifest.documents, notices.documents);
}

export async function checkLegalOnboarding(token: string, snapshot: LegalSnapshot, allowReplay: boolean) {
  const policy = sellerLegalPolicy();
  if (policy.mode !== 'required' || !policy.allowed) return 'unavailable';
  const state = await readSellerOnboardingLegal(token);
  if (!state?.required) return 'unavailable';
  const expected = state.receipt ? (allowReplay ? state.receipt : undefined) : state.manifest;
  if (!expected) return 'unavailable';
  if (!sameLegalSnapshot(expected, snapshot)) return 'changed';
  if (state.receipt) {
    const access = await checkAccess(state.receipt.tenant_id, token).catch(() => undefined);
    if (access?.role !== 'owner' || access.tenant_id !== state.receipt.tenant_id) return 'unavailable';
  } else {
    if (!matchesSellerNotices(expected, policy.notices)) return 'unavailable';
    const config = await core<{ domain: string | null }>(sellerOnboarding).catch(() => undefined);
    if (!config?.domain) return 'unavailable';
    if (expected.hostname !== `${expected.slug}.${config.domain}`) return 'changed';
  }
  return 'allowed';
}
