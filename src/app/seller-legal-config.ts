const documentLabels = {
  privacy: 'Политика конфиденциальности',
  offer: 'Оферта SaaS',
  processing: 'Обработка персональных данных',
  tariffs: 'Тарифы',
  ai: 'Правила использования ИИ',
};
type DocumentId = keyof typeof documentLabels;
export type SellerLegalDocuments = Record<DocumentId, string>;
const documentIds = Object.keys(documentLabels) as DocumentId[];
const englishDocumentLabels: Record<DocumentId, string> = {
  privacy: 'Privacy policy', offer: 'SaaS offer', processing: 'Personal data processing', tariffs: 'Plans and pricing',
  ai: 'AI usage rules',
};

export function sellerLegalHttpsUrl(value: unknown) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\]/.test(value)) return;
  const authority = /^https:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value)?.[1];
  if (!authority || authority.includes('@')) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) return value;
  } catch {
    return;
  }
}

export function isDraftSellerLegalVersion(value: string) {
  return /^RU-2026-12-15\.[12]$/i.test(value);
}

export function sellerLegalVersion(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && !!value &&
    Array.from(value).length <= 64 && !/[\u0000-\u001f\u007f]/.test(value) && !isDraftSellerLegalVersion(value);
}

export function parseSellerLegalDocuments(value: unknown): SellerLegalDocuments | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  const documents = {} as SellerLegalDocuments;
  for (const id of documentIds) {
    const url = sellerLegalHttpsUrl(record[id]);
    if (!url) return;
    documents[id] = url;
  }
  return documents;
}

export function sellerLegalDocumentLinks(documents: SellerLegalDocuments, language = 'ru') {
  const labels = language === 'en' ? englishDocumentLabels : documentLabels;
  return documentIds.map(id => ({ id, label: labels[id], href: documents[id] }));
}

export function sameSellerLegalDocuments(first: SellerLegalDocuments, second: SellerLegalDocuments) {
  return documentIds.every(id => first[id] === second[id]);
}

export function isStrictSellerLegalPackage(notices: NonNullable<ReturnType<typeof parseSellerLegalNotices>>) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(notices.version) && documentIds.every(id => {
    const raw = notices.documents[id];
    const url = new URL(raw);
    return !/[?#]/.test(raw) && !url.port && /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(url.hostname);
  });
}

export function parseSellerLegalNotices(raw: string | undefined) {
  if (!raw) return;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const config = value as Record<string, unknown>;
  if (config.approved !== true || typeof config.version !== 'string') return;
  const version = config.version.trim();
  const documents = parseSellerLegalDocuments(config);
  if (sellerLegalVersion(version) && documents) return { version, documents, links: sellerLegalDocumentLinks(documents) };
}
