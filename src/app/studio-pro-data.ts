import { readStudioDesign, type StudioDesign } from './studio-design';
import { historyStorefront, storefrontRefKey, type StorefrontRef } from './storefront-policies';
import { isUtcWireDate } from './utc-wire-date';

export type StudioState = {
  draft_version: string | null;
  draft: StudioDesign | null;
  published_version: string | null;
  published: StudioDesign | null;
  history: { version: string; published_at: string; storefront: StorefrontRef; can_restore?: boolean }[];
  can_publish: boolean;
  can_restore_standard: boolean;
  can_attach_license: boolean;
  license: StudioLicense | null;
  release?: { current: string | null; publish: string | null; publishedLicense: StudioLicense | null };
};

export function studioRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function studioVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value) && value.length === 36;
}

export function readStudioState(value: unknown, onPrem = false): StudioState | undefined {
  const state = studioRecord(value);
  if (!state || !(state.draft_version === null || studioVersion(state.draft_version)) ||
      !(state.published_version === null || studioVersion(state.published_version)) ||
      typeof state.can_publish !== 'boolean' || !Array.isArray(state.history)) return;
  const draft = state.draft === null ? null : readStudioDesign(state.draft);
  const published = state.published === null ? null : readStudioDesign(state.published);
  if (draft === undefined || published === undefined || (draft === null) !== (state.draft_version === null) ||
      (published !== null && state.published_version === null)) return;
  const history = state.history.flatMap(item => {
    const row = studioRecord(item);
    return row && studioVersion(row.version) && isUtcWireDate(row.published_at)
      ? [{ version: row.version, published_at: row.published_at, storefront: historyStorefront(row),
        ...(Object.hasOwn(row, 'can_restore') && { can_restore: row.can_restore === true }) }] : [];
  });
  const release = ['current_release_version', 'publish_release_version', 'published_license'].some(key => Object.hasOwn(state, key))
    ? { current: studioReleaseVersion(state.current_release_version), publish: studioReleaseVersion(state.publish_release_version),
      publishedLicense: readStudioLicense(state.published_license, onPrem) } : undefined;
  return { draft_version: state.draft_version, draft, published_version: state.published_version,
    published, history, can_publish: state.can_publish, can_restore_standard: state.can_restore_standard === true,
    can_attach_license: state.can_attach_license === true, license: readStudioLicense(state.license, onPrem), release };
}

export function canRestoreStudioRevision(state: StudioState, version: string, storefront: StorefrontRef) {
  const rows = state.history.filter(row => row.version === version);
  if (rows.length !== 1 || version === state.published_version) return false;
  if (storefront.kind === 'unknown') return false;
  const [row] = rows;
  if (state.release || row.can_restore !== undefined) {
    return row.can_restore === true && storefrontRefKey(row.storefront) === storefrontRefKey(storefront);
  }
  return state.can_publish && (storefront.kind !== 'versioned' || storefront.id !== 'studio-pro' ||
    (state.license?.publish_allowed === true && state.license.version === storefront.version));
}

export function studioPublishRelease(state: StudioState) {
  if (!state.can_publish) return null;
  const version = state.release ? state.release.publish : state.license?.version;
  const licensed = [state.license, state.release?.publishedLicense].some(license =>
    license?.version === version && license?.publish_allowed === true);
  return licensed ? version ?? null : null;
}

export const studioFields = ['preset', 'typography', 'motion', 'accent', 'hero', 'catalog', 'collections', 'banner', 'product'] as const;

export function studioDiff(draft: StudioDesign, published: StudioDesign | null) {
  return studioFields.flatMap(field => {
    const before = published ? published[field] : null;
    const after = draft[field];
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ field, before, after }];
  });
}

export function studioMediaUrl(origin: string | null | undefined, path: string | null | undefined) {
  if (!origin || !path || path.length > 1024 || !/^\/media\/[A-Za-z0-9._/%-]+$/.test(path) ||
      path.includes('//') || /%(?:2e|2f|5c|0a|0d|00)/i.test(path)) return null;
  try {
    const base = new URL(origin);
    const image = new URL(path, base);
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password ||
        base.pathname !== '/' || base.search || base.hash || image.pathname !== path) return null;
    return image.href;
  } catch {
    return null;
  }
}

const licenseStatuses = ['confirmed', 'display_grace', 'cached_display', 'unavailable', 'revoked', 'expired'] as const;
type LicenseStatus = typeof licenseStatuses[number];
export type StudioLicense = {
  status: LicenseStatus;
  kind: 'term' | 'perpetual';
  display_allowed: boolean;
  publish_allowed: boolean;
  access_ends_at: string | null;
  display_until: string | null;
  updates_until: string | null;
  confirmation_expires_at: string | null;
  version: string;
  source?: 'continuity';
};

function isLicenseStatus(value: unknown): value is LicenseStatus {
  return licenseStatuses.some(status => status === value);
}

function optionalDate(value: unknown): value is string | null {
  return value === null || isUtcWireDate(value);
}

function studioReleaseVersion(value: unknown) {
  return typeof value === 'string' && /^(?:0|[1-9][0-9]{0,8})(?:[.](?:0|[1-9][0-9]{0,8})){2}$/.test(value) ? value : null;
}

function readStudioLicense(value: unknown, onPrem: boolean): StudioLicense | null {
  const item = studioRecord(value);
  if (!item) return null;
  const { status, kind, display_allowed, publish_allowed, access_ends_at, display_until, updates_until,
    confirmation_expires_at, source } = item;
  const version = studioReleaseVersion(item.version);
  const continuity = source === 'continuity';
  if (!isLicenseStatus(status) || (kind !== 'term' && kind !== 'perpetual') ||
      typeof display_allowed !== 'boolean' || typeof publish_allowed !== 'boolean' ||
      !optionalDate(access_ends_at) || !optionalDate(display_until) || !optionalDate(updates_until) ||
      !optionalDate(confirmation_expires_at) || version === null ||
      (kind === 'term' ? (!access_ends_at || !display_until) : (access_ends_at !== null || display_until !== null)) ||
      (continuity ? (!onPrem || kind !== 'perpetual' || status !== 'confirmed' || !display_allowed || !publish_allowed ||
        confirmation_expires_at !== null || updates_until !== null) : ((display_allowed || publish_allowed) && !confirmation_expires_at)) ||
      (publish_allowed && status !== 'confirmed')) return null;
  return { status, kind, display_allowed, publish_allowed, access_ends_at, display_until, updates_until,
    confirmation_expires_at, version, ...(continuity && { source: 'continuity' }) };
}

export function shownStudioStatus(license: StudioLicense | null, now: number): LicenseStatus | 'publish_only' {
  if (!license) return 'unavailable';
  if (license.status === 'revoked' || license.status === 'expired') return license.status;
  if (license.display_until && Date.parse(license.display_until) <= now) return 'expired';
  if (license.confirmation_expires_at && Date.parse(license.confirmation_expires_at) <= now) return 'unavailable';
  if (license.status === 'confirmed' && license.access_ends_at && Date.parse(license.access_ends_at) <= now) return 'unavailable';
  if (license.display_allowed) return license.status;
  return license.status === 'confirmed' && license.publish_allowed ? 'publish_only' : 'unavailable';
}

export function studioPurchaseUrl(value: unknown) {
  // The operator supplies the exact approved GitSell card. Match only a canonical repository URL.
  return typeof value === 'string' && value === value.trim() && value.length < 200 &&
    /^https:\/\/gitsell\.ru\/[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value) ? value : undefined;
}

export type StudioAssignment = { assignment_id: string; code: string; expires_at: string };

export function readStudioAssignment(value: unknown, onPrem: boolean, now: number): StudioAssignment | undefined {
  const item = studioRecord(value);
  if (!item || !studioVersion(item.assignment_id) || !isUtcWireDate(item.expires_at) ||
      typeof item.code !== 'string' || item.code.trim() !== item.code) return;
  const pattern = onPrem ? /^1sell-onprem-release-v1:[a-f0-9]{64}$/ : /^1sell-saas-release-v1:[a-f0-9]{64}$/;
  const expires = Date.parse(item.expires_at);
  if (!pattern.test(item.code) || expires <= now || expires > now + 15 * 60_000) return;
  return { assignment_id: item.assignment_id, code: item.code, expires_at: item.expires_at };
}
