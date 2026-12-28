import Link from 'next/link';
import { ActionForm } from '../../../action-form';
import { changeShop } from '../../../actions';
import { readCatalogAssistant } from '../../../catalog-assistant-server';
import { checkAccess, core, CoreError, failure, offset, sellerToken, shopApi, shopHref, shopPageFilters, type CatalogGallery, type CatalogSpecifications, type ShopPageQuery } from '../../../core';
import { CatalogGalleryEditor } from './catalog-gallery';
import { CatalogSpecificationsEditor } from './catalog-specifications';
import { ProductDescription } from './product-description';
import { OfferMetricsEditor } from '../../../integrations/checkout-adapter-form';
import { checkoutAdaptersEnabled } from '../../../integrations/checkout-adapter-server';
import { projectMetrics } from '../../../integrations/checkout-adapter-data';
import { CatalogAssistantPanel } from './assistant/panel';
import { legalAiUnavailable, sellerLegalPolicy } from '../../../seller-onboarding-legal';
import { sellerLanguage, sellerText } from '../../../seller-language';

type Variant = {
  id: string;
  sku: string;
  specifications: CatalogSpecifications;
  price: string | null;
  currency: string | null;
  stock: string | null;
  available: string;
  color: string | null;
  size: string | null;
  photo_url: string | null;
  gallery: CatalogGallery;
  logistics?: unknown;
};

type Product = {
  external_id: string;
  title: string;
  description_md: string | null;
  description_html?: string | null;
  specifications: CatalogSpecifications;
  gallery: CatalogGallery;
  variants: Variant[];
  next_offset: number | null;
};

const pageSize = 25;
const quantities = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const prices = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function VariantFields({ variant }: { variant?: Variant }) {
  const stock = variant?.stock == null ? undefined : Number(variant.stock);
  return <fieldset>
    {variant === undefined && <label>SKU <input name="sku" required maxLength={128} /></label>}
    <label>Цена в рублях <input name="price" inputMode="decimal" required maxLength={13}
      defaultValue={variant?.currency === 'RUB' ? variant.price ?? undefined : undefined} /></label>
    <label>Остаток, шт. <input name="stock" inputMode="numeric" required maxLength={9}
      defaultValue={Number.isInteger(stock) ? stock : undefined} /></label>
  </fieldset>;
}

export default async function ProductPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<ShopPageQuery & { external_id?: string | string[]; variants?: string }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const language = sellerLanguage(query.lang);
  const t = sellerText(language);
  const externalId = query.external_id;
  const variantOffset = offset(query.variants);
  const filters = { ...shopPageFilters(query), ...(language === 'en' ? { lang: language } : {}) };
  const back = <Link href={`${shopHref(tenant)}?${new URLSearchParams(filters)}#catalog`} lang={language}>
    {t('К каталогу', 'Back to catalog')}</Link>;
  const canUseAssistant = sellerLegalPolicy().mode === 'pilot';

  async function loadProduct() {
    if (typeof externalId !== 'string' || !externalId || externalId.length > 128) throw new CoreError(400);
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'catalog.read');
    if (shop.tenant_id !== tenant || !shop.operations.includes('catalog.read')) throw new CoreError(403);
    const lookup = new URLSearchParams({ external_id: externalId, limit: String(pageSize), offset: String(variantOffset) });
    const product = await core<Product>(`${shopApi(tenant)}/catalog/detail?${lookup}`, { token });
    const assistant = canUseAssistant && shop.operations.includes('catalog.write')
      ? await readCatalogAssistant(tenant, token, product.external_id, shop.operations.includes('billing.manage')) : undefined;
    return { shop, product, assistant };
  }

  const result = await loadProduct().catch((error: unknown) => ({ error: failure(error) }));
  if ('error' in result) return <main><nav>{back}</nav><p role="alert">{result.error}</p></main>;
  const { shop, product, assistant } = result;
  const editable = shop.operations.includes('catalog.write');
  const edit = changeShop.bind(null, tenant, 'variant');
  const editAttributes = changeShop.bind(null, tenant, 'variant-attributes');
  const saveProductSpecifications = changeShop.bind(null, tenant, 'product-specifications');
  const saveVariantSpecifications = changeShop.bind(null, tenant, 'variant-specifications');
  const uploadPhoto = changeShop.bind(null, tenant, 'variant-gallery-upload');
  const saveGallery = changeShop.bind(null, tenant, 'variant-gallery-save');
  const uploadProductPhoto = changeShop.bind(null, tenant, 'product-gallery-upload');
  const saveProductGallery = changeShop.bind(null, tenant, 'product-gallery-save');
  const productId = <input type="hidden" name="external_id" value={product.external_id} />;
  function variantsLink(at: number) {
    const lookup = new URLSearchParams({ ...filters, external_id: product.external_id, variants: String(at) });
    return `${shopHref(tenant)}/product?${lookup}#variants`;
  }

  return <main className="order-detail">
    <nav>{back}</nav>
    <h1>{product.title}</h1>
    <p>Внешний ID <code>{product.external_id}</code></p>
    <ProductDescription markdown={product.description_md} html={product.description_html} language={language} />
    {assistant?.kind === 'ready' && <CatalogAssistantPanel key={JSON.stringify([tenant, product.external_id])} state={assistant.state}
      endpoint={shopHref(tenant) + '/product/assistant'} externalId={product.external_id} remaining={assistant.remaining} language={language}
      description={product.description_md} specifications={product.specifications} gallery={product.gallery} />}
    {assistant?.kind === 'forbidden' && <p className="catalog-ai-access" lang={language}>{t('Помощник недоступен. Доступ к блоку каталога выдаёт владелец магазина.',
      'The assistant is unavailable. The shop owner controls access to the catalog assistant.')}</p>}
    {assistant?.kind === 'unavailable' && <p className="catalog-ai-access" lang={language} role="status">{t('Помощник временно недоступен. Ручное редактирование доступно.',
      'The assistant is temporarily unavailable. You can still edit the product manually.')}</p>}
    {!canUseAssistant && editable && <p className="catalog-ai-access" lang={language} role="status">{t(legalAiUnavailable,
      'Product AI requires separate approval in this mode. You can still edit the product manually.')}</p>}
    <section>
      <h2>Характеристики товара</h2>
      <CatalogSpecificationsEditor key={product.external_id} initial={product.specifications}
        label="Характеристики товара" externalId={product.external_id}
        save={editable ? saveProductSpecifications : undefined} />
    </section>
    <section id="product-gallery">
      <h2>Галерея товара</h2>
      <CatalogGalleryEditor key={product.external_id} initial={product.gallery} label="Галерея товара"
        externalId={product.external_id} editable={editable} upload={uploadProductPhoto} save={saveProductGallery} />
    </section>
    <section id="variants">
      <h2 id="variant-list">Варианты товара</h2>
      {product.variants.length === 0 ? <p>На этой странице нет вариантов.</p> : (
        <div className="table-scroll" role="region" aria-labelledby="variant-list" tabIndex={0}>
          <table aria-labelledby="variant-list">
            <thead><tr><th scope="col">SKU</th><th scope="col">Базовая цена</th><th scope="col">Остаток</th>
              <th scope="col">Доступно к продаже</th>{editable && <th scope="col">Управление</th>}</tr></thead>
            <tbody>{product.variants.map(variant => {
              const variantId = <input type="hidden" name="offer_id" value={variant.id} />;
              const specifications = <CatalogSpecificationsEditor initial={variant.specifications}
                label={`Характеристики ${variant.sku}`} externalId={product.external_id}
                offerId={variant.id} save={editable ? saveVariantSpecifications : undefined} />;
              return <tr key={variant.id}>
                <th scope="row">
                  {variant.sku}
                  {variant.photo_url && <img className="variant-photo" src={variant.photo_url} alt={`Фото ${variant.sku}`}
                    width={64} height={64} loading="lazy" referrerPolicy="no-referrer" />}
                  {variant.color && <div><small>Цвет {variant.color}</small></div>}
                  {variant.size && <div><small>Размер {variant.size}</small></div>}
                  {!editable && (Object.keys(variant.specifications.values).length > 0
                    || Object.keys(variant.specifications.manual ?? {}).length > 0) &&
                    <details><summary>Характеристики варианта</summary>{specifications}</details>}
                </th>
                <td>{variant.price === null ? '—' : `${prices.format(Number(variant.price))} ${variant.currency ?? ''}`}</td>
                <td>{variant.stock === null ? '—' : quantities.format(Number(variant.stock))}</td>
                <td>{quantities.format(Number(variant.available))}</td>
                {editable && <td>
                  <details><summary>Характеристики варианта</summary>{specifications}</details>
                  <details><summary>Изменить цену и остаток</summary>
                    <ActionForm action={edit} submit="Сохранить вариант">
                      {productId}{variantId}<VariantFields variant={variant} />
                    </ActionForm>
                  </details>
                  <details><summary>Цвет, размер и галерея</summary>
                    <ActionForm action={editAttributes} submit="Сохранить цвет и размер">
                      {productId}{variantId}
                      <input type="hidden" name="saved_color" value={variant.color ?? ''} />
                      <input type="hidden" name="saved_size" value={variant.size ?? ''} />
                      <fieldset>
                        <label>Цвет <input key={variant.color ?? ''} name="color" defaultValue={variant.color ?? ''} maxLength={80} /></label>
                        <label>Размер <input key={variant.size ?? ''} name="size" defaultValue={variant.size ?? ''} maxLength={80} /></label>
                      </fieldset>
                    </ActionForm>
                    <CatalogGalleryEditor initial={variant.gallery} label={`Галерея ${variant.sku}`} externalId={product.external_id}
                      offerId={variant.id} upload={uploadPhoto} save={saveGallery} />
                  </details>
                  {checkoutAdaptersEnabled() && <OfferMetricsEditor offer={variant.id} lang={language}
                    initial={projectMetrics(variant.logistics)} endpoint={shopHref(tenant) + '/checkout-adapters/settings?target=metrics'} />}
                </td>}
              </tr>;
            })}</tbody>
          </table>
        </div>
      )}
      {(variantOffset > 0 || product.next_offset !== null) && <nav aria-label="Страницы вариантов">
        {variantOffset > 0 && <Link href={variantsLink(Math.max(0, variantOffset - pageSize))}>Предыдущая</Link>}
        {product.next_offset !== null && <Link href={variantsLink(product.next_offset)}>Следующая</Link>}
      </nav>}
      {editable && <details><summary>Добавить или обновить вариант по SKU</summary>
        <ActionForm action={edit} submit="Сохранить по SKU">
          {productId}<VariantFields />
        </ActionForm>
      </details>}
    </section>
  </main>;
}
