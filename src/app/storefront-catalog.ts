import type { Appearance, StorefrontLayout, StorefrontSelection } from './appearance-data';
import type { Compatibility } from './extension-compatibility';

export type AppearanceLocale = 'ru' | 'en';
export const storefrontKinds = ['template', 'standalone'] as const;
export const storefrontDistributions = ['builtin', 'community', 'commercial'] as const;
export type StorefrontKind = typeof storefrontKinds[number];
export type StorefrontDistribution = typeof storefrontDistributions[number];
type Localized = Record<AppearanceLocale, string>;
type Preset = Pick<Appearance, 'theme' | 'accent'> & { layout: StorefrontLayout };

export type Storefront = {
  id: string;
  version: string;
  publisher: string;
  name: Localized;
  description: Localized;
  countries: string[];
  languages: string[];
  license: string;
  kind: StorefrontKind;
  distribution: StorefrontDistribution;
  compatibility: string;
  preset: Preset | null;
  selectable?: boolean;
};

type StorefrontWire = Omit<Storefront, 'selectable'> & { selectable?: unknown };

export type StorefrontCatalog = { state: 'ready'; items: Storefront[] } |
  { state: 'old' | 'unavailable' | 'unsupported' | 'denied' };

const idPattern = /^[a-z][a-z0-9-]{2,63}$/;
const versionPattern = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const countryPattern = /^[A-Z]{2}$/;
const languagePattern = /^[a-z]{2}$/;

function objectWith<K extends string>(value: unknown, keys: readonly K[]): value is Record<K, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function codeList(value: unknown, pattern: RegExp): value is string[] {
  return Array.isArray(value) && value.every(code => matches(code, pattern)) && new Set(value).size === value.length;
}

function localized(value: unknown): value is Localized {
  return objectWith(value, ['ru', 'en']) && nonempty(value.ru) && nonempty(value.en);
}

function preset(value: unknown): value is Preset {
  return objectWith(value, ['theme', 'accent', 'layout']) &&
    (value.theme === 'classic' || value.theme === 'soft') && matches(value.accent, /^#[0-9a-f]{6}$/i) &&
    (value.layout === 'standard' || value.layout === 'editorial');
}

function storefront(value: unknown): value is StorefrontWire {
  const keys = ['id', 'version', 'publisher', 'name', 'description', 'countries', 'languages',
    'license', 'kind', 'distribution', 'compatibility', 'preset'] as const;
  return (objectWith(value, keys) || objectWith(value, [...keys, 'selectable'])) &&
    matches(value.id, idPattern) && matches(value.version, versionPattern) &&
    nonempty(value.publisher) && localized(value.name) && localized(value.description) &&
    codeList(value.countries, countryPattern) && codeList(value.languages, languagePattern) && value.languages.length > 0 &&
    nonempty(value.license) && nonempty(value.compatibility) &&
    (value.kind === 'template' ? preset(value.preset) : value.kind === 'standalone' && value.preset === null) &&
    (value.distribution === 'builtin' || value.distribution === 'community' || value.distribution === 'commercial');
}

export function isEnrollmentStudio(item: Storefront) {
  return item.id === 'studio-pro' && item.version === '1.0.0' && item.kind === 'template' && item.distribution === 'commercial';
}

export function storefrontCatalog(value: unknown, onPrem = false, saasStudioTest = false): StorefrontCatalog {
  if (!objectWith(value, ['schema_version', 'items'])) return { state: 'unavailable' };
  if (value.schema_version !== 1) return { state: 'unsupported' };
  if (!Array.isArray(value.items) || !value.items.every(storefront) ||
      new Set(value.items.map(item => item.id)).size !== value.items.length) return { state: 'unavailable' };
  return { state: 'ready', items: value.items.map(({ selectable, ...card }) =>
    selectable === true && card.kind === 'template' && card.distribution === 'commercial' &&
      (onPrem || (saasStudioTest && isEnrollmentStudio(card)))
      ? { ...card, selectable } : card) };
}

export function appearanceLocale(value: unknown): AppearanceLocale {
  return value === 'en' ? 'en' : 'ru';
}

export function storefrontSelection(id: unknown, version: unknown): StorefrontSelection | undefined {
  if (matches(id, idPattern) && matches(version, versionPattern)) return { storefront_id: id, storefront_version: version };
}

export function selectedStorefront(items: Storefront[], settings: Appearance) {
  return items.find(item => item.id === settings.storefront_id && item.version === settings.storefront_version);
}

export function storefrontCompatibility(item: Storefront, installedAppearance?: string): Compatibility {
  if (item.compatibility !== 'appearance-v1') return 'incompatible';
  if (!installedAppearance) return 'unknown';
  return installedAppearance === item.compatibility ? 'compatible' : 'incompatible';
}

export function storefrontAvailability(item: Storefront, installedAppearance?: string) {
  if (item.kind === 'standalone') return 'standalone';
  const compatibility = storefrontCompatibility(item, installedAppearance);
  if (compatibility === 'incompatible') return 'incompatible';
  if (item.distribution === 'commercial') {
    return compatibility === 'compatible' && item.selectable === true ? 'licensed' : 'commercial';
  }
  return 'available';
}

export function canSelectStorefront(item: Storefront, installedAppearance?: string) {
  const availability = storefrontAvailability(item, installedAppearance);
  return availability === 'available' || availability === 'licensed';
}
