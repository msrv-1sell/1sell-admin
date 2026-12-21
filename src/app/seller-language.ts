export type SellerLanguage = 'ru' | 'en';

export function sellerLanguage(value: unknown): SellerLanguage {
  return value === 'en' ? 'en' : 'ru';
}

export function sellerText(language: SellerLanguage) {
  return (ru: string, en: string) => language === 'en' ? en : ru;
}

export function sellerLanguagePath(path: string, language: SellerLanguage) {
  const url = new URL(path, 'https://seller.invalid');
  if (language === 'ru' && !url.searchParams.has('lang')) return path;
  url.searchParams.set('lang', language);
  return url.pathname + url.search + url.hash;
}
