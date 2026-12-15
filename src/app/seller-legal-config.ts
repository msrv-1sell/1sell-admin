const documentLabels = {
  privacy: 'Политика конфиденциальности',
  offer: 'Оферта SaaS',
  processing: 'Обработка персональных данных',
  tariffs: 'Тарифы',
  ai: 'Правила использования ИИ',
};

function documentUrl(value: unknown) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\]/.test(value)) return;
  const authority = /^https:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value)?.[1];
  if (!authority || authority.includes('@')) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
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
  if (!version || Array.from(version).length > 64 || /[\u0000-\u001f\u007f]/.test(version)) return;

  const links = [];
  for (const [id, label] of Object.entries(documentLabels)) {
    const href = documentUrl(config[id]);
    if (!href) return;
    links.push({ id, label, href });
  }
  return { version, links };
}
