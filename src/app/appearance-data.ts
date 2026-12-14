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
  history: { version: string; published_at: string }[];
  media_origin: string | null;
};
