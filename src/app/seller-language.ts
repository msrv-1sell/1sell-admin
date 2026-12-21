export type SellerLanguage = 'ru' | 'en';

export function sellerLanguage(value: unknown): SellerLanguage {
  return value === 'en' ? 'en' : 'ru';
}

export function sellerText(language: SellerLanguage) {
  return (ru: string, en: string) => language === 'en' ? en : ru;
}
