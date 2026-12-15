export const assistantActions = ['content', 'analyze', 'generate', 'edit'] as const;
export const assistantFields = ['description', 'specifications', 'alt'] as const;
export const assistantLimits = { externalId: 128, instruction: 500, description: 2000, alt: 300,
  specs: 20, specName: 80, specValue: 500, image: 900 * 1024 } as const;

export type CatalogAssistantAction = typeof assistantActions[number];
export type CatalogAssistantField = typeof assistantFields[number];
export type CatalogAssistantSpecification = { name: string; value: string };
export type CatalogAssistantState = {
  version: string;
  enabled: boolean;
  actions: CatalogAssistantAction[];
  photo_ids: string[];
  reservations: Partial<Record<CatalogAssistantAction, string>>;
};

export type CatalogAssistantDraftRequest = {
  external_id: string;
  expected_version: string;
  request_id: string;
  action: CatalogAssistantAction;
  instruction: string;
  fields: CatalogAssistantField[];
  photo_id?: string;
};

export type CatalogAssistantDraft = {
  draft_id: string;
  external_id: string;
  version: string;
  action: CatalogAssistantAction;
  description: string | null;
  specifications: CatalogAssistantSpecification[];
  photo_id: string | null;
  alt: string | null;
  image_base64: string | null;
  tokens: string;
};

export type CatalogAssistantChanges = {
  expected_version: string;
  description?: string;
  specifications?: CatalogAssistantSpecification[];
  alt?: string;
  add_image?: true;
};

export type CatalogAssistantAccess =
  | { kind: 'ready'; state: CatalogAssistantState; remaining?: string }
  | { kind: 'old' | 'forbidden' | 'unavailable' };

export function assistantRecord(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

function instructionTooLong(issue: unknown) {
  const entry = assistantRecord(issue);
  const location = entry?.loc;
  return Array.isArray(location) && location.length === 2 && location[0] === 'body' && location[1] === 'instruction' &&
    (entry?.type === 'string_too_long' || entry?.code === 'string_too_long');
}

export function catalogAssistantDraftReason(status: number, body: unknown) {
  const error = assistantRecord(body);
  const detail = assistantRecord(error?.error) ?? assistantRecord(error?.detail);
  const code = detail?.code;
  if (status === 403 && code === 'catalog_ai_disabled') return 'action_disabled';
  if (status === 409) {
    if (code === 'catalog_ai_request_pending') return 'pending';
    if (code === 'catalog_ai_draft_expired') return 'expired';
  }
  if (status !== 422) return;
  if (code === 'catalog_ai_privacy_blocked') return 'photo_blocked';
  if (code === 'catalog_ai_photo_unavailable') return 'photo_unavailable';
  const errors = assistantRecord(detail?.details)?.errors ?? error?.detail;
  const issues = Array.isArray(errors) ? errors : [];
  if (issues.some(instructionTooLong) || (code === 'catalog_ai_invalid_input' && !issues.length)) return 'shorten_instruction';
}

function bounded(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && Array.from(value).length <= maximum;
}

function text(value: unknown, maximum: number): value is string {
  return bounded(value, maximum) && !!value.trim();
}

export function catalogAssistantExternalId(value: unknown): value is string {
  return text(value, assistantLimits.externalId);
}

export function catalogAssistantUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

function photoId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

function allowedKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key));
}

function version(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function catalogAssistantTokens(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]+$/.test(value);
}

function action(value: unknown): value is CatalogAssistantAction {
  return (assistantActions as readonly unknown[]).includes(value);
}

function field(value: unknown): value is CatalogAssistantField {
  return (assistantFields as readonly unknown[]).includes(value);
}

export function needsPhoto(kind: CatalogAssistantAction) {
  return kind === 'analyze' || kind === 'edit';
}

export function createsImage(kind: CatalogAssistantAction) {
  return kind === 'generate' || kind === 'edit';
}

function specifications(value: unknown): CatalogAssistantSpecification[] | undefined {
  if (!Array.isArray(value) || value.length > assistantLimits.specs) return;
  const result = [];
  for (const item of value) {
    const specification = assistantRecord(item);
    if (!specification || !text(specification.name, assistantLimits.specName) || !text(specification.value, assistantLimits.specValue)) return;
    result.push({ name: specification.name.trim(), value: specification.value.trim() });
  }
  if (new Set(result.map(item => item.name.toLocaleLowerCase('ru'))).size === result.length) return result;
}

export function projectAssistantState(value: unknown): CatalogAssistantState | undefined {
  const input = assistantRecord(value);
  if (!input || !version(input.version) || typeof input.enabled !== 'boolean' || !Array.isArray(input.actions) ||
      !Array.isArray(input.photo_ids)) return;
  const reservations = assistantRecord(input.reservations);
  if (!reservations) return;
  const costs: CatalogAssistantState['reservations'] = {};
  const actions = [...new Set(input.actions.filter(action))].filter(kind => {
    const cost = reservations[kind];
    if (typeof cost !== 'string' || !/^[1-9][0-9]*$/.test(cost)) return false;
    costs[kind] = cost;
    return true;
  });
  return { version: input.version, enabled: input.enabled, actions,
    photo_ids: [...new Set(input.photo_ids.filter(photoId))], reservations: costs };
}

export function parseAssistantDraftRequest(value: unknown): CatalogAssistantDraftRequest | undefined {
  const input = assistantRecord(value);
  if (!input || !allowedKeys(input, ['external_id', 'expected_version', 'request_id', 'action', 'instruction', 'fields', 'photo_id']) ||
      !catalogAssistantExternalId(input.external_id) || !version(input.expected_version) ||
      !catalogAssistantUuid(input.request_id) || !action(input.action) || !bounded(input.instruction, assistantLimits.instruction) ||
      !Array.isArray(input.fields) || !input.fields.every(field) || new Set(input.fields).size !== input.fields.length) return;
  const { action: kind, fields, photo_id } = input;
  if (needsPhoto(kind) ? !photoId(photo_id) : photo_id !== undefined) return;
  if (createsImage(kind) ? fields.length !== 0 || !input.instruction.trim()
    : fields.length === 0 || kind === 'content' && fields.includes('alt')) return;
  return { external_id: input.external_id, expected_version: input.expected_version, request_id: input.request_id,
    action: kind, instruction: input.instruction.trim(), fields, ...(typeof photo_id === 'string' ? { photo_id } : {}) };
}

export function parseAssistantChanges(value: unknown): CatalogAssistantChanges | undefined {
  const input = assistantRecord(value);
  if (!input || !allowedKeys(input, ['expected_version', 'description', 'specifications', 'alt', 'add_image']) ||
      !version(input.expected_version)) return;
  const output: CatalogAssistantChanges = { expected_version: input.expected_version };
  if (input.description !== undefined) {
    if (!bounded(input.description, assistantLimits.description)) return;
    output.description = input.description.trim();
  }
  if (input.specifications !== undefined) {
    const list = specifications(input.specifications);
    if (!list?.length) return;
    output.specifications = list;
  }
  if (input.alt !== undefined) {
    if (!bounded(input.alt, assistantLimits.alt)) return;
    output.alt = input.alt.trim();
  }
  if (input.add_image !== undefined) {
    if (input.add_image !== true) return;
    output.add_image = true;
  }
  if (Object.keys(output).length > 1) return output;
}

function webp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > Math.ceil(assistantLimits.image / 3) * 4 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const header = atob(value.slice(0, 16));
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return value.length / 4 * 3 - padding <= assistantLimits.image && header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
}

export function projectAssistantDraft(value: unknown, request: CatalogAssistantDraftRequest): CatalogAssistantDraft | undefined {
  const input = assistantRecord(value);
  if (!input || !catalogAssistantUuid(input.draft_id) || input.external_id !== request.external_id ||
      input.action !== request.action || input.version !== request.expected_version || !catalogAssistantTokens(input.tokens)) return;
  const list = specifications(input.specifications);
  if (!list || (input.description !== null && !bounded(input.description, assistantLimits.description)) ||
     (input.alt !== null && !bounded(input.alt, assistantLimits.alt)) ||
     (input.photo_id !== null && input.photo_id !== request.photo_id) ||
     (input.image_base64 !== null && !webp(input.image_base64))) return;
  if (createsImage(request.action) !== (input.image_base64 !== null)) return;
  const wanted = request.fields;
  return {
    draft_id: input.draft_id, external_id: request.external_id, version: request.expected_version, action: request.action,
    description: wanted.includes('description') ? input.description : null,
    specifications: wanted.includes('specifications') ? list : [],
    photo_id: request.photo_id ?? null,
    alt: wanted.includes('alt') || createsImage(request.action) ? input.alt : null,
    image_base64: input.image_base64, tokens: input.tokens,
  };
}
