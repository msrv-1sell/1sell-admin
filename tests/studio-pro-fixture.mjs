export const studioDesign = {
  schema: 'studio-design-v1', preset: 'home', typography: 'editorial', motion: 'quiet', accent: '#285e4c',
  hero: { title: { ru: 'Керамика для дома', en: 'Ceramics for everyday living' },
    description: { ru: 'Небольшая мастерская и знакомые формы.', en: 'Small-batch pieces in familiar shapes.' }, product_id: 'mug-a' },
  catalog: { density: 'roomy', featured_product_ids: ['mug-a', 'plate-a'] },
  collections: [{ id: 'table', title: { ru: 'Для стола', en: 'For the table' }, product_ids: ['plate-a', 'mug-a'] }],
  banner: null, product: { gallery: 'rail' },
};

export function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, child]) => [key, reverseKeys(child)]));
  }
  return value;
}
