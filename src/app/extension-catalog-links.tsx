const catalogs = {
  ru: { platform: 'https://gitsell.ru/platform/1sell', catalog: 'https://gitsell.ru/?platform=1sell' },
  en: { platform: 'https://gitsell.tech/platform/1sell', catalog: 'https://gitsell.tech/catalog/?platform=1sell' },
} as const;

const labels = {
  ru: { navigation: 'Платформа и каталоги расширений', ru: 'Российский каталог', en: 'Международный каталог' },
  en: { navigation: 'Platform and extension catalogs', ru: 'Russian catalog', en: 'International catalog' },
};

export function ExtensionCatalogLinks({ locale }: { locale: 'ru' | 'en' }) {
  const copy = labels[locale];
  const regions = locale === 'ru' ? ['ru', 'en'] as const : ['en', 'ru'] as const;
  return <nav className="extension-catalog-links" aria-label={copy.navigation}>
    {regions.map(region => <span key={region}>
      <a href={catalogs[region].platform} rel="noreferrer">1sell · {region === 'ru' ? 'GitSell.ru' : 'GitSell.tech'}</a>
      <a href={catalogs[region].catalog} rel="noreferrer">{copy[region]}</a>
    </span>)}
  </nav>;
}
