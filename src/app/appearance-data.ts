export const navigationTargets = { home: 'Главная', catalog: 'Каталог', account: 'Личный кабинет' };
export type NavigationTarget = keyof typeof navigationTargets;

export type StorefrontLayout = 'standard' | 'editorial';
export type StorefrontSelection = { storefront_id: string; storefront_version: string };

export type Appearance = {
  theme: 'classic' | 'soft';
  accent: string;
  brand: string | null;
  headline: string | null;
  description: string | null;
  logo_url: string | null;
  cover_url: string | null;
  navigation: { target: NavigationTarget; label: string }[];
  storefront_id?: string | null;
  storefront_version?: string | null;
};

export const defaultAppearance: Appearance = {
  theme: 'classic', accent: '#2563eb', brand: null, headline: null, description: null,
  logo_url: null, cover_url: null, navigation: [],
};

export type AppearanceEditor = {
  draft_version: string | null;
  draft: Appearance | null;
  published_version: string | null;
  published: Appearance | null;
  history: { version: string; published_at: string; storefront_id?: string | null; storefront_version?: string | null }[];
  media_origin: string | null;
};

export function appearanceBackup(settings: Appearance): Appearance {
  const mediaReference = (value: string | null) => value && /^\/media\/[a-zA-Z0-9._/%-]+$/.test(value) ? value : null;
  return { theme: settings.theme, accent: settings.accent, brand: settings.brand, headline: settings.headline,
    description: settings.description, logo_url: mediaReference(settings.logo_url), cover_url: mediaReference(settings.cover_url),
    navigation: settings.navigation.map(({ target, label }) => ({ target, label })),
    storefront_id: settings.storefront_id, storefront_version: settings.storefront_version };
}
