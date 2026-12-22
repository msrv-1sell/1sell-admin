export const policyTextFields = ['additional_data', 'on_switch', 'on_expiry', 'retention', 'export_instructions'] as const;
type PolicyTextField = typeof policyTextFields[number];
export type PolicyLocale = 'ru' | 'en';
type Localized = Record<PolicyLocale, string>;
export type StorefrontPolicy = {
  id: string;
  version: string;
  saas: boolean;
  self_hosted: boolean;
  ai_ready: boolean;
  verified: boolean;
  storage: 'core_only' | 'external' | 'unknown';
} & Record<PolicyTextField, Localized>;

export type StorefrontRef = { kind: 'standard' } | { kind: 'unknown' } |
  { kind: 'versioned'; id: string; version: string };

export const standardStorefront: StorefrontRef = { kind: 'standard' };
export const unknownStorefront: StorefrontRef = { kind: 'unknown' };

const idPattern = /^[a-z][a-z0-9-]{2,63}$/;
const versionPattern = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;
const flags = ['saas', 'self_hosted', 'ai_ready', 'verified'] as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && value === value.trim() && pattern.test(value);
}

export function exactStorefront(id: unknown, version: unknown): StorefrontRef {
  return matches(id, idPattern) && matches(version, versionPattern) ? { kind: 'versioned', id, version } : unknownStorefront;
}

export function storefrontRef(value: { storefront_id?: unknown; storefront_version?: unknown } | null | undefined): StorefrontRef {
  if (value === undefined) return unknownStorefront;
  if (value === null || (value.storefront_id == null && value.storefront_version == null)) return standardStorefront;
  return exactStorefront(value.storefront_id, value.storefront_version);
}

export function historyStorefront(value: { storefront_id?: unknown; storefront_version?: unknown } | undefined): StorefrontRef {
  if (!value || !Object.hasOwn(value, 'storefront_id') || !Object.hasOwn(value, 'storefront_version')) return unknownStorefront;
  return storefrontRef(value);
}

export function storefrontRefKey(ref: StorefrontRef) {
  return ref.kind === 'versioned' ? ref.id + '@' + ref.version : ref.kind;
}

export function policyFor(policies: readonly StorefrontPolicy[] | null, ref: StorefrontRef) {
  return ref.kind === 'versioned' ? policies?.find(policy => policy.id === ref.id && policy.version === ref.version) : undefined;
}

function plainText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && [...value].length <= 2048 &&
    !/[<>\x00-\x1f\x7f-\x9f]/.test(value);
}

function localized(value: unknown): Localized | undefined {
  const pair = record(value);
  if (!pair || Object.keys(pair).length !== 2 || !plainText(pair.ru) || !plainText(pair.en)) return;
  return { ru: pair.ru, en: pair.en };
}

function readPolicy(input: unknown): StorefrontPolicy | undefined {
  const row = record(input);
  if (!row || Object.keys(row).length !== 12 || !matches(row.id, idPattern) || !matches(row.version, versionPattern) ||
      !flags.every(key => typeof row[key] === 'boolean') ||
      (row.storage !== 'core_only' && row.storage !== 'external' && row.storage !== 'unknown')) return;
  const additional_data = localized(row.additional_data);
  const on_switch = localized(row.on_switch);
  const on_expiry = localized(row.on_expiry);
  const retention = localized(row.retention);
  const export_instructions = localized(row.export_instructions);
  if (!additional_data || !on_switch || !on_expiry || !retention || !export_instructions) return;
  return { id: row.id, version: row.version, saas: row.saas === true, self_hosted: row.self_hosted === true,
    ai_ready: row.ai_ready === true, verified: row.verified === true, storage: row.storage,
    additional_data, on_switch, on_expiry, retention, export_instructions };
}

export function storefrontPolicies(value: unknown): StorefrontPolicy[] | null {
  const root = record(value);
  if (!root || Object.keys(root).length !== 2 || root.schema_version !== 1 || !Array.isArray(root.items)) return null;
  const rows = new Map<string, StorefrontPolicy>();
  const ambiguous = new Set<string>();
  for (const item of root.items) {
    const row = record(item);
    const ref = exactStorefront(row?.id, row?.version);
    if (ref.kind !== 'versioned') continue;
    const key = storefrontRefKey(ref);
    const policy = readPolicy(item);
    if (!policy || rows.has(key)) ambiguous.add(key);
    else rows.set(key, policy);
  }
  return [...rows].filter(([key]) => !ambiguous.has(key)).map(([, row]) => row);
}
