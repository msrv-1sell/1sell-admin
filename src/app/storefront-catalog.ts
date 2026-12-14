import type { Appearance, StorefrontLayout, StorefrontSelection } from './appearance-data';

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
};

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

function storefront(value: unknown): value is Storefront {
  return objectWith(value, ['id', 'version', 'publisher', 'name', 'description', 'countries', 'languages',
    'license', 'kind', 'distribution', 'compatibility', 'preset']) &&
    matches(value.id, idPattern) && matches(value.version, versionPattern) &&
    nonempty(value.publisher) && localized(value.name) && localized(value.description) &&
    codeList(value.countries, countryPattern) && codeList(value.languages, languagePattern) && value.languages.length > 0 &&
    nonempty(value.license) && nonempty(value.compatibility) &&
    (value.kind === 'template' ? preset(value.preset) : value.kind === 'standalone' && value.preset === null) &&
    (value.distribution === 'builtin' || value.distribution === 'community' || value.distribution === 'commercial');
}

export function storefrontCatalog(value: unknown): StorefrontCatalog {
  if (!objectWith(value, ['schema_version', 'items'])) return { state: 'unavailable' };
  if (value.schema_version !== 1) return { state: 'unsupported' };
  if (!Array.isArray(value.items) || !value.items.every(storefront) ||
      new Set(value.items.map(item => item.id)).size !== value.items.length) return { state: 'unavailable' };
  return { state: 'ready', items: value.items };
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

export function storefrontAvailability(item: Storefront) {
  if (item.kind === 'standalone') return 'standalone';
  if (item.distribution === 'commercial') return 'commercial';
  return item.compatibility === 'appearance-v1' ? 'available' : 'incompatible';
}
