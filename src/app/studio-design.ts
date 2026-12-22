export const studioDesignSchema = 'studio-design-v1';
export const studioDesignByteLimit = 16_384;
type StudioText = { ru: string; en: string };
type StudioBanner = { title: StudioText; description: StudioText };

export type StudioDesign = {
  schema: typeof studioDesignSchema;
  preset: 'outdoor' | 'home' | 'apparel';
  typography: 'editorial' | 'modern';
  motion: 'subtle' | 'quiet';
  accent: string;
  hero: StudioBanner & { product_id: string };
  catalog: { density: 'roomy' | 'compact'; featured_product_ids: string[] };
  collections: { id: string; title: StudioText; product_ids: string[] }[];
  banner: StudioBanner | null;
  product: { gallery: 'rail' | 'thumbnails' };
};

const safeText = /^[^<>\x00-\x1f\x7f-\x9f]+$/u;
const itemId = /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/;
const collectionId = /^[a-z][a-z0-9-]{1,39}$/;

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value) && !/[\r\n]/.test(value);
}

function hasFields<K extends string>(value: unknown, fields: readonly K[]): value is Record<K, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function translation(value: unknown, limit: number): StudioText | undefined {
  if (!hasFields(value, ['ru', 'en']) || !matches(value.ru, safeText) || !matches(value.en, safeText) ||
      [...value.ru].length > limit || [...value.en].length > limit) return;
  return { ru: value.ru, en: value.en };
}

function copy(value: { title: unknown; description: unknown }): StudioBanner | undefined {
  const title = translation(value.title, 88);
  const description = translation(value.description, 210);
  if (title && description) return { title, description };
}

function productIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 12 &&
    value.every(id => matches(id, itemId)) && new Set(value).size === value.length;
}

export function readStudioDesign(value: unknown): StudioDesign | undefined {
  if (!hasFields(value, ['schema', 'preset', 'typography', 'motion', 'accent', 'hero', 'catalog', 'collections', 'banner', 'product'])) return;
  const { schema, preset, typography, motion, accent, hero, catalog, collections, banner, product } = value;
  if (schema !== studioDesignSchema || (preset !== 'outdoor' && preset !== 'home' && preset !== 'apparel') ||
      (typography !== 'editorial' && typography !== 'modern') || (motion !== 'subtle' && motion !== 'quiet') ||
      !matches(accent, /^#[0-9a-f]{6}$/i) || !hasFields(hero, ['title', 'description', 'product_id']) ||
      !matches(hero.product_id, itemId) || !hasFields(catalog, ['density', 'featured_product_ids']) ||
      (catalog.density !== 'roomy' && catalog.density !== 'compact') || !productIds(catalog.featured_product_ids) ||
      !hasFields(product, ['gallery']) || (product.gallery !== 'rail' && product.gallery !== 'thumbnails') ||
      !Array.isArray(collections) || collections.length > 6) return;
  const heroCopy = copy(hero);
  const bannerCopy = banner === null ? null : hasFields(banner, ['title', 'description']) ? copy(banner) : undefined;
  if (!heroCopy || bannerCopy === undefined) return;
  const groups: StudioDesign['collections'] = [];
  for (const group of collections) {
    if (!hasFields(group, ['id', 'title', 'product_ids']) || !matches(group.id, collectionId) || !productIds(group.product_ids)) return;
    const title = translation(group.title, 64);
    if (!title || groups.some(item => item.id === group.id)) return;
    groups.push({ id: group.id, title, product_ids: group.product_ids });
  }
  return { schema, preset, typography, motion, accent, hero: { ...heroCopy, product_id: hero.product_id },
    catalog: { density: catalog.density, featured_product_ids: catalog.featured_product_ids },
    collections: groups, banner: bannerCopy, product: { gallery: product.gallery } };
}

export function parseStudioDesignText(value: unknown) {
  if (typeof value !== 'string' || value.length > studioDesignByteLimit || new TextEncoder().encode(value).length > studioDesignByteLimit) return;
  try {
    return readStudioDesign(JSON.parse(value));
  } catch {
    return;
  }
}

export type StudioProduct = { id: string; title: string; primary_image_url?: string };

export function studioProducts(value: unknown, limit = 12): StudioProduct[] | null {
  if (!Array.isArray(value)) return null;
  return value.slice(0, limit).flatMap(item =>
    item && matches(item.id, itemId) && typeof item.title === 'string' && item.title.trim().length > 0
      ? [{ id: item.id, title: item.title.slice(0, 160),
          primary_image_url: typeof item.primary_image_url === 'string' ? item.primary_image_url : undefined }] : []);
}
