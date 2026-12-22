import type { CSSProperties } from 'react';
import type { SellerLanguage } from '../../../../seller-language';
import { studioProCopy } from '../../../../studio-pro-copy';
import type { StudioDesign, StudioProduct } from '../../../../studio-design';
import { studioMediaUrl } from '../../../../studio-pro-data';

export type StudioBrand = {
  name: string;
  headline: string | null;
  description: string | null;
  cover: string | null;
  logo: string | null;
};

export type StudioPreviewProps = {
  locale: SellerLanguage; brand: StudioBrand; design: StudioDesign | null; products: StudioProduct[] | null; mediaOrigin: string | null;
};

export function StudioSummaryPreview({ locale, brand, design, products, mediaOrigin }: StudioPreviewProps) {
  const copy = studioProCopy[locale];
  const byId = new Map((products ?? []).map(item => [item.id, item]));
  const featured = design ? design.catalog.featured_product_ids.map(id => byId.get(id)).filter(item => item !== undefined)
    : (products ?? []).slice(0, 3);
  const heroProduct = design && byId.get(design.hero.product_id);
  const cover = (heroProduct && studioMediaUrl(mediaOrigin, heroProduct.primary_image_url)) || brand.cover;
  const itemCard = (item: StudioProduct) => {
    const image = studioMediaUrl(mediaOrigin, item.primary_image_url);
    return <li key={item.id}>{image && <img alt="" src={image} />}{item.title}</li>;
  };
  const theme = { '--studio-mini-accent': design?.accent ?? '#255d4f' } as CSSProperties;
  return <div className="studio-mini" style={theme} data-preset={design?.preset ?? 'home'}
    data-typography={design?.typography ?? 'editorial'} data-density={design?.catalog.density ?? 'roomy'}>
    <div className="studio-mini-label">{copy.summaryPreview}</div>
    <div className="studio-mini-brand">{brand.logo && <img alt="" src={brand.logo} />}{brand.name}</div>
    <div className="studio-mini-hero">
      <div>
        <h3>{design?.hero.title[locale] ?? (brand.headline || brand.name)}</h3>
        <p>{design?.hero.description[locale] ?? (brand.description || copy.previewCatalog)}</p>
        {heroProduct && <span className="studio-mini-product">{heroProduct.title}</span>}
      </div>
      {cover && <img className="studio-mini-cover" alt="" src={cover} />}
    </div>
    <div className="studio-mini-items">
      <h4>{copy.previewCatalog}</h4>
      {featured.length > 0 ? <ul>{featured.map(itemCard)}</ul> :
        <p>{products === null || (design && products.length > 0) ? copy.previewUnavailable : copy.noProducts}</p>}
      {design?.collections.map(group => {
        const items = group.product_ids.map(id => byId.get(id)).filter(item => item !== undefined);
        return <div className="studio-mini-collection" key={group.id}>
          <h4>{group.title[locale]}</h4>
          {items.length > 0 && <ul>{items.map(itemCard)}</ul>}
        </div>;
      })}
      {design?.banner && <div className="studio-mini-banner">
        <h4>{design.banner.title[locale]}</h4><p>{design.banner.description[locale]}</p>
      </div>}
    </div>
  </div>;
}
