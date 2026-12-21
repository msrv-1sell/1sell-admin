import type { Storefront } from '../storefront-catalog';

export const integrationCategories = ['erp', 'marketplace', 'payments', 'shipping'] as const;

// ISO 3166-1 alpha-2, kept local so validation is independent of the runtime locale data.
const countries = new Set([
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ',
  'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM',
  'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS',
  'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN',
  'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ',
  'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM',
  'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV',
  'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI',
  'VN VU WF WS YE YT ZA ZM ZW',
].join(' ').split(' '));

// ISO 639-1, as defined by registry schema v1.
const languages = new Set([
  'aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy',
  'da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht',
  'hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky',
  'la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny',
  'oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss',
  'st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo',
  'za zh zu',
].join(' ').split(' '));

export type IntegrationLocale = 'ru' | 'en';
export type IntegrationCategory = typeof integrationCategories[number];

export type Connector = {
  id: string;
  publisher: string;
  version: string;
  name: Record<string, string | undefined> & { en: string };
  category: IntegrationCategory;
  countries: string[];
  languages: string[];
  compatibility: { core: string; connector_api: '1' };
  capabilities: string[];
  permissions: string[];
  runtime: 'external' | 'container' | '1c' | 'core';
  scope: 'tenant' | 'marketplace';
  license: { type: 'open-source' | 'commercial' | 'pending'; provider?: 'gitsell' };
  status: 'preview' | 'available';
  repository?: string;
};

type RegistryResult =
  | { status: 'ready'; connectors: Connector[] }
  | { status: 'invalid' | 'unsupported' };

export const integrationOperation = 'integrations.manage';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}

function text(value: unknown, limit: number): value is string {
  return typeof value === 'string' && /\S/u.test(value) &&
    Array.from(value).length <= limit && !/[\x00-\x1f\x7f]/.test(value);
}

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === 'string' && values.some(option => option === value);
}

function list(value: unknown, check: (entry: unknown) => boolean): value is string[] {
  return Array.isArray(value) && value.every(check) && new Set(value).size === value.length;
}

export function countryOptions(locale: IntegrationLocale) {
  const regions = new Intl.DisplayNames(locale, { type: 'region' });
  return [...countries].map(code => ({ code, name: regions.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

export function isCountry(value: unknown): value is string {
  return typeof value === 'string' && countries.has(value);
}

function isLanguage(value: unknown): value is string {
  return typeof value === 'string' && languages.has(value);
}

function semver(value: unknown) {
  if (!text(value, 96)) return false;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  return !!match && (!match[4] || match[4].split('.').every(part => !/^0\d+$/.test(part)));
}

function isRepository(value: unknown) {
  if (!text(value, 512) ||
      !/^https:\/\/(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+\/?$/.test(value)) {
    return false;
  }
  try {
    // The source registry attests public visibility. Reject reserved hostnames offline.
    return !/\.(?:local|localhost|lan|internal|test|invalid|example|home|onion)$/i.test(new URL(value).hostname);
  } catch {
    return false;
  }
}

function isConnector(value: unknown): value is Connector {
  if (!record(value) || !onlyKeys(value, [
    'id', 'publisher', 'version', 'name', 'category', 'countries', 'languages', 'compatibility',
    'capabilities', 'permissions', 'runtime', 'scope', 'license', 'status', 'repository',
  ])) return false;
  const { id, publisher, version, name, category, countries, languages, compatibility,
    capabilities, permissions, runtime, scope, license, status, repository } = value;
  return text(id, 96) && /^connector\.[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) &&
    text(publisher, 160) && semver(version) &&
    record(name) && text(name.en, 160) && Object.entries(name).every(([language, translation]) =>
      isLanguage(language) && text(translation, 160)) &&
    oneOf(category, integrationCategories) && list(countries, isCountry) && list(languages, isLanguage) && languages.length > 0 &&
    record(compatibility) && onlyKeys(compatibility, ['core', 'connector_api']) &&
    text(compatibility.core, 160) && compatibility.connector_api === '1' &&
    list(capabilities, entry => text(entry, 96) && /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/.test(entry)) &&
    list(permissions, entry => text(entry, 160)) &&
    oneOf(runtime, ['external', 'container', '1c', 'core']) && oneOf(scope, ['tenant', 'marketplace']) &&
    record(license) && onlyKeys(license, ['type', 'provider']) && oneOf(license.type, ['open-source', 'commercial', 'pending']) &&
    (license.provider === undefined || (license.type === 'commercial' && license.provider === 'gitsell')) &&
    (license.type !== 'pending' || (status === 'preview' && repository === undefined)) &&
    oneOf(status, ['preview', 'available']) && (repository === undefined || isRepository(repository));
}

function hasDuplicateKeys(json: string) {
  // JSON.parse has already checked syntax. Walk string tokens and container boundaries to detect repeated keys.
  const scopes: (Set<string> | null)[] = [];
  let previousString = '';
  for (const [token] of json.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:]/gs)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '[') scopes.push(null);
    else if (token === '}' || token === ']') scopes.pop();
    else if (token === ':') {
      const keys = scopes.at(-1)!;
      const key: string = JSON.parse(previousString);
      if (keys.has(key)) return true;
      keys.add(key);
    } else {
      previousString = token;
    }
  }
  return false;
}

function registryJson(raw: string | Uint8Array): unknown {
  try {
    const json = typeof raw === 'string' ? raw : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    const payload: unknown = JSON.parse(json);
    if (!hasDuplicateKeys(json)) return payload;
  } catch {
    return undefined;
  }
}

export function parseRegistry(raw: string | Uint8Array): RegistryResult {
  const payload = registryJson(raw);
  if (!record(payload) || typeof payload.schema_version !== 'number' || !Number.isInteger(payload.schema_version)) {
    return { status: 'invalid' };
  }
  if (payload.schema_version !== 1) return { status: 'unsupported' };
  if (!onlyKeys(payload, ['schema_version', 'connectors']) || !Array.isArray(payload.connectors) ||
      !payload.connectors.every(isConnector)) return { status: 'invalid' };
  const connectors = payload.connectors;
  if (new Set(connectors.map(({ id }) => id)).size !== connectors.length) return { status: 'invalid' };
  return {
    status: 'ready',
    connectors: connectors.map(connector => {
      if (connector.id !== 'connector.1c' || connector.status !== 'preview' || connector.license.type !== 'open-source') {
        return connector;
      }
      // Older v1 snapshots incorrectly classified the 1C preview as open source.
      const { repository, ...profile } = connector;
      return { ...profile, license: { type: 'pending' } };
    }),
  };
}

const connectorDeliveryStates = {
  sales_closed: 'commercial', paid_listing: 'commercial', unpublished: 'pending', public_source: 'open-source', test_only: 'open-source',
} as const;
const storefrontDeliveryStates = {
  builtin: ['template', 'builtin'], community: ['template', 'community'],
  commercial_demo: ['template', 'commercial'], standalone_demo: ['standalone', 'community'],
} as const;
type Listings = Partial<Record<'ru' | 'tech', string>>;
type ConnectorDelivery = { package_version: string; state: keyof typeof connectorDeliveryStates; listings?: Listings };
type StorefrontDelivery = { version: string; state: keyof typeof storefrontDeliveryStates; listings?: Listings };
export type DeliverySnapshot = { connectors: Record<string, ConnectorDelivery>; storefronts: Record<string, StorefrontDelivery> };
const releaseVersion = /^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}$/;
const repositoryPath = '[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\\.{1,2}(?:/|$))[A-Za-z0-9_.-]{1,100}';
const listingUrls = { ru: new RegExp('^https://gitsell\\.ru/' + repositoryPath + '$'),
  tech: new RegExp('^https://gitsell\\.tech/catalog/' + repositoryPath + '/$') };

function listingsValid(listings: unknown, state: unknown) {
  if (listings === undefined) return true;
  return state !== 'unpublished' && state !== 'commercial_demo' && record(listings) && Object.keys(listings).length > 0 &&
    Object.entries(listings).every(([region, url]) => Object.hasOwn(listingUrls, region) && typeof url === 'string' &&
      url.trim() === url && listingUrls[region as keyof Listings].test(url));
}

export function parseDeliverySnapshot(raw: string | Uint8Array): DeliverySnapshot | undefined {
  const payload = registryJson(raw);
  if (!record(payload) || payload.schema_version !== 1 || !onlyKeys(payload, ['schema_version', 'connectors', 'storefronts'])) return;
  const { connectors, storefronts } = payload;
  if (!record(connectors) || !record(storefronts)) return;
  const metafields = (entry: Record<string, unknown>, key: string, states: object) => onlyKeys(entry, [key, 'state', 'listings']) &&
    typeof entry[key] === 'string' && releaseVersion.test(entry[key]) && typeof entry.state === 'string' &&
    Object.hasOwn(states, entry.state) && listingsValid(entry.listings, entry.state);
  if (!Object.entries(connectors).every(([id, entry]) => /^connector\.[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) &&
      record(entry) && metafields(entry, 'package_version', connectorDeliveryStates) &&
      (entry.state !== 'paid_listing' || (record(entry.listings) && Object.keys(entry.listings).length === 1 &&
        typeof entry.listings.ru === 'string'))) ||
      !Object.entries(storefronts).every(([id, entry]) => /^[a-z][a-z0-9-]{2,63}$/.test(id) &&
        record(entry) && metafields(entry, 'version', storefrontDeliveryStates))) return;
  return { connectors: connectors as DeliverySnapshot['connectors'], storefronts: storefronts as DeliverySnapshot['storefronts'] };
}

export function connectorDelivery(snapshot: DeliverySnapshot | undefined, card: Connector) {
  const entry = snapshot?.connectors[card.id];
  if (!entry || connectorDeliveryStates[entry.state] !== card.license.type) return;
  if (entry.state === 'paid_listing') {
    if (card.license.provider !== 'gitsell' || !entry.listings?.ru) return;
    // First-party profiles use their connector ID in the official GitSell repository path.
    if (card.publisher === '1sell' && entry.listings.ru !== `https://gitsell.ru/msrv-1sell/1sell-${card.id.replace('.', '-')}`) return;
  }
  return entry;
}

export function storefrontDelivery(snapshot: DeliverySnapshot | undefined, card: Storefront) {
  const entry = snapshot?.storefronts[card.id];
  if (entry?.version !== card.version || !entry) return;
  const [kind, distribution] = storefrontDeliveryStates[entry.state];
  if (card.kind === kind && card.distribution === distribution) return entry;
}

export function connectorName(connector: Connector, locale: IntegrationLocale) {
  return connector.name[locale] ?? connector.name.en;
}

export type IntegrationQuery = Partial<Record<'lang' | 'country' | 'category' | 'q' | 'compatible', string | string[]>>;

export function integrationFilters(query: IntegrationQuery) {
  const country = typeof query.country === 'string' ? query.country.toUpperCase() : '';
  const locale: IntegrationLocale = query.lang === 'en' ? 'en' : 'ru';
  return {
    locale,
    country: query.country === 'global' ? 'global' : isCountry(country) ? country : '',
    category: oneOf(query.category, integrationCategories) ? query.category : '',
    compatibleOnly: query.compatible === '1',
    search: typeof query.q === 'string' ? query.q.trim().slice(0, 120) : '',
  };
}

export function matchingConnectors(connectors: Connector[], filters: ReturnType<typeof integrationFilters>) {
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
  const search = normalize(filters.search);
  return connectors.filter(connector =>
    (!filters.category || connector.category === filters.category) &&
    (!filters.country || connector.countries.length === 0 || connector.countries.includes(filters.country)) &&
    (!search || [connector.id, connector.publisher, ...Object.values(connector.name)]
      .some(value => value !== undefined && normalize(value).includes(search))));
}
