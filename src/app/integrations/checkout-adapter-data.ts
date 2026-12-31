export const adapterContract = 'checkout-adapter/v1';
export const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const adapterId = /^[a-z][a-z0-9-]{0,62}$/;
const release = /^[0-9]+\.[0-9]+\.[0-9]+(?:[a-z0-9.-]{1,24})?$/;
const safeText = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(value);

export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function unique<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}

function strings(value: unknown, max: number, valid: (entry: unknown) => entry is string): string[] | undefined {
  if (!Array.isArray(value) || value.length > max || !value.every(valid) || !unique(value, item => item)) return;
  return value;
}

const fieldTypes = ['text', 'secret', 'integer', 'boolean', 'select'] as const;
type FieldType = typeof fieldTypes[number];
export type Field = { id: string; title: string; type: FieldType; required: boolean; values: string[] };
type AdapterKind = 'payment' | 'shipping';
type AdapterPin = { kind: AdapterKind; adapter_id: string; adapter_version: string };
const capabilityLabels = {
  'payment.cancel': ['Отмена платежа', 'Payment cancellation'],
  'payment.refund': ['Возвраты', 'Refunds'],
  'payment.refund.partial': ['Частичные возвраты', 'Partial refunds'],
  'payment.receipt': ['Статусы чеков', 'Receipt status'],
  'payment.fiscal-documents': ['Фискальные документы', 'Fiscal documents'],
  'payment.fiscal-settlement': ['Чек зачёта', 'Settlement receipt'],
  'payment.fiscal-delivery-observation': ['Статусы доставки чека', 'Receipt delivery status'],
  'shipping.parcels': ['Грузовые места', 'Parcels'],
  'shipping.eta': ['Сроки доставки', 'Estimated delivery times'],
  'shipping.split': ['Несколько отправлений', 'Multiple shipments'],
  'shipping.tracking': ['Отслеживание', 'Tracking'],
  'shipping.cancel': ['Отмена отправления', 'Shipment cancellation'],
  'shipping.label': ['Этикетки', 'Shipping labels'],
} as const;
export { capabilityLabels };
type Capability = keyof typeof capabilityLabels;
type Method = { id: string; title: string };
export type Adapter = AdapterPin & {
  title: string; mode: 'test'; fields: Field[]; countries: string[]; currencies: string[];
  methods: Method[]; capabilities: Capability[];
};
type SettingValue = string | number | boolean;
export type Profile = AdapterPin & {
  profile_id: string; version: string; country: string; currency: string; disabled: boolean; settings: Record<string, SettingValue>;
};
type ProfileData = Pick<Profile, 'country' | 'currency' | 'settings'> & { secrets: Record<string, string> };
export type CurrencyScale = 0 | 1 | 2;
export type Profiles = { adapters: Adapter[]; profiles: Profile[]; currency_scales?: Record<string, CurrencyScale> };

function pin(value: Record<string, unknown>): AdapterPin | undefined {
  const { kind, adapter_id, adapter_version } = value;
  if ((kind === 'payment' || kind === 'shipping') && matches(adapter_id, adapterId) && matches(adapter_version, release)) {
    return { kind, adapter_id, adapter_version };
  }
}

export function pinKey(value: AdapterPin) {
  return `${value.kind}:${value.adapter_id}@${value.adapter_version}`;
}

function projectField(raw: unknown): Field | undefined {
  const value = record(raw);
  if (!value) return;
  const { id, title, type, required } = value;
  const values = strings(value.values ?? [], 50, (entry): entry is string => safeText(entry, 128));
  const fieldType = fieldTypes.find(known => known === type);
  if (!matches(id, adapterId) || !safeText(title, 128) || !fieldType || typeof required !== 'boolean' || !values ||
      (fieldType === 'select') !== (values.length > 0)) return;
  return { id, title, type: fieldType, required, values };
}

function projectMethods(raw: unknown): Method[] {
  if (!Array.isArray(raw) || raw.length > 30) return [];
  const methods: Method[] = [];
  for (const entry of raw) {
    const method = record(entry);
    if (!method || !matches(method.id, adapterId) || !safeText(method.title, 128)) return [];
    methods.push({ id: method.id, title: method.title });
  }
  return unique(methods, method => method.id) ? methods : [];
}

function projectCapabilities(raw: unknown, kind: AdapterKind): Capability[] {
  const declared = strings(raw, 16, (entry): entry is string => safeText(entry, 64)) ?? [];
  const normalized = new Set(declared);
  if (normalized.has('payment.partial-refund')) normalized.add('payment.refund.partial');
  if (normalized.has('shipping.cancel-async')) normalized.add('shipping.cancel');
  if (normalized.has('shipping.label-async')) normalized.add('shipping.label');
  return (Object.keys(capabilityLabels) as Capability[]).filter(flag => flag.startsWith(kind + '.') && normalized.has(flag));
}

function projectAdapter(raw: unknown): Adapter | undefined {
  const value = record(raw);
  if (!value || value.contract !== adapterContract || value.mode !== 'test' || !safeText(value.title, 128)) return;
  const identity = pin(value);
  const countries = strings(value.countries, 100, (entry): entry is string => matches(entry, /^[A-Z]{2}$/));
  const currencies = strings(value.currencies, 100, (entry): entry is string => matches(entry, /^[A-Z]{3}$/));
  if (!identity || !countries?.length || !currencies?.length || !Array.isArray(value.fields) || value.fields.length > 32) return;
  const fields = value.fields.map(projectField);
  if (!fields.every(field => field !== undefined) || !unique(fields, field => field.id)) return;
  return { ...identity, title: value.title, mode: value.mode, fields, countries, currencies,
    methods: projectMethods(value.methods), capabilities: projectCapabilities(value.capabilities, identity.kind) };
}

function fieldValue(field: Field, value: unknown): value is SettingValue {
  if (field.type === 'boolean') return typeof value === 'boolean';
  if (field.type === 'integer') return typeof value === 'number' && Number.isInteger(value) && value >= -(2 ** 31) && value < 2 ** 31;
  return safeText(value, 512) && (field.type !== 'select' || field.values.includes(value));
}

function projectSettings(adapter: Adapter, settings: unknown, secret: boolean, strict: boolean) {
  const values = record(settings);
  if (!values) return;
  const fields = adapter.fields.filter(field => (field.type === 'secret') === secret);
  if (strict && Object.keys(values).some(key => !fields.some(field => field.id === key))) return;
  const selected: [string, SettingValue][] = [];
  for (const field of fields) {
    if (!Object.hasOwn(values, field.id)) {
      if (strict && field.required) return;
    } else if (fieldValue(field, values[field.id])) {
      selected.push([field.id, values[field.id] as SettingValue]);
    } else return;
  }
  return Object.fromEntries(selected);
}

export function projectProfile(raw: unknown, adapter?: Adapter): Profile | undefined {
  const value = record(raw);
  if (!value) return;
  const identity = pin(value);
  const { profile_id, version, country, currency, disabled } = value;
  if (!identity || !matches(profile_id, uuid) || !matches(version, uuid) || !matches(country, /^[A-Z]{2}$/) ||
      !matches(currency, /^[A-Z]{3}$/) || typeof disabled !== 'boolean') return;
  if (adapter && (pinKey(adapter) !== pinKey(identity) || !adapter.countries.includes(country) || !adapter.currencies.includes(currency))) return;
  const settings = adapter ? projectSettings(adapter, value.settings, false, false) : {};
  if (!settings) return;
  return { ...identity, profile_id, version, country, currency, disabled, settings };
}

export function projectProfiles(raw: unknown): Profiles | undefined {
  const value = record(raw);
  if (value?.contract !== adapterContract || !Array.isArray(value.adapters) || !Array.isArray(value.profiles) ||
      value.adapters.length > 250 || value.profiles.length > 500) return;
  const adapters = value.adapters.map(projectAdapter).filter(adapter => adapter !== undefined);
  if (!unique(adapters, pinKey)) return;
  const profiles = value.profiles.flatMap(rawProfile => {
    const identity = record(rawProfile);
    const profilePin = identity && pin(identity);
    const adapter = profilePin && adapters.find(item => pinKey(item) === pinKey(profilePin));
    const profile = projectProfile(rawProfile, adapter);
    return profile ? [profile] : [];
  });
  if (!unique(profiles, profile => profile.profile_id)) return;
  const rawScales = record(value.currency_scales);
  if (!rawScales) return { adapters, profiles };
  const supported = new Set(adapters.flatMap(adapter => adapter.currencies));
  const currency_scales: Record<string, CurrencyScale> = {};
  for (const currency of supported) {
    const scale = rawScales[currency];
    if (scale === 0 || scale === 1 || scale === 2) currency_scales[currency] = scale;
  }
  return { adapters, profiles, currency_scales };
}

export function parseProfileData(adapter: Adapter, raw: unknown): ProfileData | undefined {
  const value = record(raw);
  if (!value || typeof value.country !== 'string' || typeof value.currency !== 'string' ||
      !adapter.countries.includes(value.country) || !adapter.currencies.includes(value.currency)) return;
  const settings = projectSettings(adapter, value.settings, false, true);
  const secrets = projectSettings(adapter, value.secrets, true, true);
  if (!settings || !secrets) return;
  return { country: value.country, currency: value.currency, settings, secrets: secrets as Record<string, string> };
}

export function checkStatus(value: unknown) {
  const status = record(value)?.status;
  return status === 'verified' || status === 'format_only' || status === 'rejected' || status === 'unavailable' ? status : undefined;
}

const axes = ['length_mm', 'width_mm', 'height_mm'] as const;
type Size = Record<typeof axes[number], number>;
export { axes };
export type Metrics = Size & { weight_g: number };
export type Box = { inner: Size; outer: Size; tare_g: number; max_gross_g: number };
export type Packaging = { origin: string; warehouse_id: string; boxes: Box[] };
export type PackagingState = { version: null } | ({ version: string } & Packaging);

function measure(value: unknown, minimum = 1): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 100_000_000;
}

function size(value: unknown): Size | undefined {
  const row = record(value);
  if (row && measure(row.length_mm) && measure(row.width_mm) && measure(row.height_mm)) {
    return { length_mm: row.length_mm, width_mm: row.width_mm, height_mm: row.height_mm };
  }
}

export function projectMetrics(value: unknown): Metrics | undefined {
  const row = record(value);
  const dimensions = size(row);
  if (row && dimensions && measure(row.weight_g)) return { ...dimensions, weight_g: row.weight_g };
}

function box(value: unknown): Box | undefined {
  const row = record(value);
  if (!row) return;
  const { tare_g, max_gross_g } = row;
  const inner = size(row.inner);
  const outer = size(row.outer);
  if (measure(tare_g, 0) && measure(max_gross_g) && max_gross_g > tare_g && inner && outer &&
      axes.every(axis => inner[axis] <= outer[axis])) return { inner, outer, tare_g, max_gross_g };
}

export function projectPackaging(value: unknown): Packaging | undefined {
  const row = record(value);
  if (!row || !safeText(row.origin, 255) || !matches(row.warehouse_id, adapterId)) return;
  if (row.boxes !== undefined && !Array.isArray(row.boxes)) return;
  const formats = Array.isArray(row.boxes) && row.boxes.length ? row.boxes : [row];
  if (formats.length > 20) return;
  const boxes = formats.map(box);
  if (boxes.every(item => item !== undefined)) return { origin: row.origin, warehouse_id: row.warehouse_id, boxes };
}

export function projectPackagingState(value: unknown): PackagingState | undefined {
  const row = record(value);
  if (row?.version === null) return { version: null };
  const packaging = projectPackaging(row);
  if (row && matches(row.version, uuid) && packaging) return { version: row.version, ...packaging };
}

export function safeOrderRef(value: unknown): value is string {
  return safeText(value, 64) && value !== '.' && value !== '..' && !/[\/\\]/.test(value);
}
