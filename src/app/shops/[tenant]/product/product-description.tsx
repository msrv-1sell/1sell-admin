import { sellerText, type SellerLanguage } from '../../../seller-language';

export function ProductDescription({ markdown, html, language }: {
  markdown: string | null;
  html?: string | null;
  language: SellerLanguage;
}) {
  const source = markdown?.trim() ? <p className="product-description">{markdown}</p> : null;
  if (!html?.trim()) return source;

  // Only the seller detail endpoint supplies sanitized HTML. Markdown stays text.
  const t = sellerText(language);
  return <section aria-label={t('Описание товара', 'Product description')}>
    <div className="product-description-preview" dangerouslySetInnerHTML={{ __html: html }} />
    {source && <details>
      <summary>{t('Исходный Markdown', 'Markdown source')}</summary>
      {source}
    </details>}
  </section>;
}
