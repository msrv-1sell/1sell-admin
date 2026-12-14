'use client';

import { useRef, useState } from 'react';
import type { ProfileCopy } from './provider-profile-copy';
import { packageFields, profileLimits, type CdekSettings, type PackageSize, type YooSettings } from './provider-profile';

const positiveIntMax = 2147483647;
const vatCodes = Array.from({ length: 12 }, (_, index) => index + 1);

export function YooFields({ settings, copy }: { settings: YooSettings | null; copy: ProfileCopy }) {
  const [receiptEnabled, setReceiptEnabled] = useState(Boolean(settings?.receipt));
  const receipt = settings?.receipt;
  return <>
    <label>{copy.shopId}<input name="shop_id" inputMode="numeric" pattern="[1-9][0-9]*" maxLength={32}
      required defaultValue={settings?.shop_id} /></label>
    <label className="profile-checkbox"><input type="checkbox" name="receipt" checked={receiptEnabled}
      onChange={event => setReceiptEnabled(event.currentTarget.checked)} />{copy.receipt}</label>
    {receiptEnabled && <div className="profile-fields">
      <label>{copy.vat}<select name="vat_code" defaultValue={receipt?.vat_code ?? ''} required>
        <option value="" disabled>{copy.noDeliveryVat}</option>
        {vatCodes.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>{copy.deliveryVat}<select name="delivery_vat_code" defaultValue={receipt?.delivery_vat_code ?? ''}>
        <option value="">{copy.noDeliveryVat}</option>
        {vatCodes.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>{copy.subject}<select name="payment_subject" defaultValue={receipt?.payment_subject ?? 'commodity'}>
        <option value="commodity">{copy.commodity}</option><option value="excise">{copy.excise}</option>
      </select></label>
      <label>{copy.paymentMode}<select name="payment_mode" defaultValue={receipt?.payment_mode ?? 'full_payment'}>
        <option value="full_payment">{copy.fullPayment}</option><option value="full_prepayment">{copy.prepayment}</option>
      </select></label>
    </div>}
  </>;
}

type CatalogProduct = { id: string; title: string };
type CatalogVariant = { id: string; sku: string };
type CatalogPage<T> = { items: T[]; next: number | null };

function VariantPicker({ endpoint, copy, select }: { endpoint: string; copy: ProfileCopy; select: (variant: CatalogVariant) => void }) {
  const [search, setSearch] = useState('');
  const [matched, setMatched] = useState('');
  const [product, setProduct] = useState<CatalogProduct>();
  const [products, setProducts] = useState<CatalogPage<CatalogProduct>>();
  const [variants, setVariants] = useState<CatalogPage<CatalogVariant>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function lookup(mode: 'products' | 'variants', q: string, at: number) {
    const query = new URLSearchParams({ catalog: mode, q, offset: String(at) });
    const response = await fetch(endpoint + '?' + query, { cache: 'no-store' });
    if (!response.ok) throw new Error('Catalog lookup failed');
    return response.json();
  }

  async function findProducts(at = 0) {
    const q = at === 0 ? search.trim() : matched;
    if (!q || busy) return;
    setBusy(true);
    setError(false);
    setProducts(undefined);
    setProduct(undefined);
    setVariants(undefined);
    try {
      const result = await lookup('products', q, at);
      setMatched(q);
      setProducts({ items: result.products, next: result.next });
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  async function findVariants(chosen: CatalogProduct, at = 0) {
    if (busy) return;
    setBusy(true);
    setError(false);
    setProduct(chosen);
    setVariants(undefined);
    try {
      const result = await lookup('variants', chosen.id, at);
      setVariants({ items: result.variants, next: result.next });
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <div className="profile-catalog-picker" aria-busy={busy}>
    <div className="profile-catalog-query">
      <label>{copy.skuSearch}<input type="search" value={search} maxLength={128}
        onChange={event => setSearch(event.currentTarget.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); void findProducts(); }
        }} /></label>
      <button type="button" disabled={busy || !search.trim()} onClick={() => void findProducts()}>{copy.search}</button>
    </div>
    {busy && <p role="status">{copy.loading}</p>}
    {error && <p role="alert">{copy.catalogError}</p>}
    {products && <>
      <p>{products.items.length ? copy.products : copy.noProducts}</p>
      <div className="profile-actions">
        {products.items.map(item => <button key={item.id} type="button" disabled={busy}
          onClick={() => void findVariants(item)}>{item.title}</button>)}
        {products.next !== null && <button type="button" disabled={busy} onClick={() => void findProducts(products.next!)}>{copy.next}</button>}
      </div>
    </>}
    {product && variants && <>
      <p>{product.title} · {variants.items.length ? copy.variants : copy.noVariants}</p>
      <div className="profile-actions">
        {variants.items.map(item => <button type="button" key={item.id} disabled={busy}
          onClick={() => select(item)}>{item.sku} · {copy.addPackage}</button>)}
        {variants.next !== null && <button type="button" disabled={busy}
          onClick={() => void findVariants(product, variants.next!)}>{copy.next}</button>}
      </div>
    </>}
  </div>;
}

export function CdekFields({ settings, copy, endpoint, canReadCatalog, editable }: {
  settings: CdekSettings | null; copy: ProfileCopy; endpoint: string; canReadCatalog: boolean; editable: boolean;
}) {
  const [cities, setCities] = useState((settings?.cities ?? [{ code: undefined, name: '' }])
    .map((city, key) => ({ ...city, key })));
  const nextCity = useRef(cities.length);
  const [dispatch, setDispatch] = useState(Boolean(settings?.shipment_point || settings?.origin_address));
  const [tariff, setTariff] = useState(settings?.tariff_code ?? 136);
  const warehouse = tariff === 136 || tariff === 137;
  const [packages, setPackages] = useState<{ id: string; sku?: string; size?: PackageSize }[]>(
    Object.entries(settings?.packages ?? {}).map(([id, size]) => ({ id, size })),
  );
  const [offer, setOffer] = useState('');
  const [duplicate, setDuplicate] = useState(false);

  function addPackage(id: string, sku?: string) {
    if (!id || packages.length >= profileLimits.packages) return;
    const exists = packages.some(item => item.id === id);
    setDuplicate(exists);
    if (!exists) {
      setPackages([...packages, { id, sku }]);
      setOffer('');
    }
  }

  return <>
    <div className="profile-fields">
      <label>{copy.origin}<input name="origin_city_code" type="number" min={1} max={positiveIntMax} required
        defaultValue={settings?.origin_city_code} /></label>
      <label>{copy.shipmentMode}<select name="shipment_mode" value={dispatch ? 'dispatch' : 'quote'} onChange={event => {
        const enabled = event.currentTarget.value === 'dispatch';
        setDispatch(enabled);
        if (!enabled) setTariff(warehouse ? 136 : 138);
      }}>
        <option value="quote">{copy.quoteOnly}</option><option value="dispatch">{copy.dispatch}</option>
      </select></label>
      <label>{copy.tariff}<select name="tariff_code" value={tariff} onChange={event => {
        const code = Number(event.currentTarget.value);
        if (code === 136 || code === 137 || code === 138 || code === 139) setTariff(code);
      }}>
        {(dispatch ? [136, 137, 138, 139] as const : [136, 138] as const).map(code =>
          <option value={code} key={code}>{copy.tariffs[code]}</option>)}
      </select></label>
      {dispatch && (warehouse ? <label>{copy.shipmentPoint}<input name="shipment_point" required maxLength={64}
        pattern="[A-Za-z0-9_\-]{1,64}" defaultValue={settings?.shipment_point} /></label>
        : <label>{copy.originAddress}<input name="origin_address" required maxLength={255}
          defaultValue={settings?.origin_address} /></label>)}
    </div>
    <fieldset className="profile-group">
      <legend>{copy.cities}</legend>
      {cities.map(city => <div key={city.key} className="profile-row">
        <div className="profile-fields">
          <label>{copy.cityCode}<input name="city_code" type="number" min={1} max={positiveIntMax} required defaultValue={city.code} /></label>
          <label>{copy.cityName}<input name="city_name" maxLength={512} required defaultValue={city.name} /></label>
        </div>
        {editable && cities.length > 1 && <button type="button" onClick={() => setCities(cities.filter(item => item.key !== city.key))}>
          {copy.removeCity}
        </button>}
      </div>)}
      {editable && <button type="button" disabled={cities.length >= profileLimits.cities}
        onClick={() => setCities([...cities, { key: nextCity.current++, code: undefined, name: '' }])}>
        {copy.addCity}
      </button>}
    </fieldset>
    <fieldset className="profile-group">
      <legend>{copy.packages}</legend>
      {editable && packages.length < profileLimits.packages && <>
        {canReadCatalog && <VariantPicker endpoint={endpoint} copy={copy} select={item => addPackage(item.id, item.sku)} />}
        <details open={!canReadCatalog || undefined}>
          <summary>{copy.offerId}</summary>
          <p>{copy.offerIdHint}</p>
          <div className="profile-catalog-query">
            <label>{copy.offerId}<input maxLength={64} value={offer} onChange={event => setOffer(event.currentTarget.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addPackage(offer.trim()); } }} /></label>
            <button type="button" onClick={() => addPackage(offer.trim())} disabled={!offer.trim()}>{copy.addPackage}</button>
          </div>
        </details>
        {duplicate && <p role="alert">{copy.alreadyAdded}</p>}
      </>}
      {packages.map(item => <fieldset className="profile-row profile-package" key={item.id}>
        <legend>{item.sku ?? `${copy.offerId} ${item.id}`}</legend>
        <input type="hidden" name="offer_id" value={item.id} />
        <div className="profile-fields profile-size-fields">
          {packageFields.map(key => <label key={key}>{copy.dimensions[key]}<input name={key} type="number"
            min={1} max={positiveIntMax} required defaultValue={item.size?.[key]} /></label>)}
        </div>
        {editable && <button type="button" onClick={() => { setPackages(packages.filter(pack => pack.id !== item.id)); setDuplicate(false); }}>
          {copy.removePackage}
        </button>}
      </fieldset>)}
    </fieldset>
  </>;
}

export function settingsFromForm(provider: 'yookassa' | 'cdek', data: FormData) {
  const number = (name: string) => Number(data.get(name));
  if (provider === 'yookassa') return {
    shop_id: data.get('shop_id'),
    ...(data.has('receipt') ? { receipt: {
      mode: 'with_payment', vat_code: number('vat_code'), payment_subject: data.get('payment_subject'),
      payment_mode: data.get('payment_mode'),
      ...(data.get('delivery_vat_code') ? { delivery_vat_code: number('delivery_vat_code') } : {}),
    } } : {}),
  };
  const cities = data.getAll('city_name');
  const codes = data.getAll('city_code');
  const offers = data.getAll('offer_id');
  const dimensions = packageFields.map(key => [key, data.getAll(key)] as const);
  const tariff = number('tariff_code');
  const location = tariff === 136 || tariff === 137 ? 'shipment_point' : 'origin_address';
  return {
    origin_city_code: number('origin_city_code'), tariff_code: tariff,
    ...(data.get('shipment_mode') === 'dispatch' ? { [location]: data.get(location) } : {}),
    cities: cities.map((name, index) => ({ name, code: Number(codes[index]) })),
    packages: Object.fromEntries(offers.map((offer, index) => [offer,
      Object.fromEntries(dimensions.map(([key, values]) => [key, Number(values[index])])),
    ])),
  };
}
