'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { appearanceCopy } from '../../../appearance-copy';
import type { Appearance } from '../../../appearance-data';
import {
  selectedStorefront, storefrontAvailability, storefrontDistributions, storefrontKinds,
  type AppearanceLocale, type Storefront, type StorefrontCatalog,
} from '../../../storefront-catalog';
import { AppearancePreview } from './preview';

function StorefrontThumbnail({ item, locale }: { item: Storefront; locale: AppearanceLocale }) {
  const { preset } = item;
  const copy = appearanceCopy[locale];
  if (!preset) return <div className="storefront-thumbnail storefront-thumbnail-standalone">
    <span>{copy.kinds.standalone}</span>
  </div>;
  return <div className="storefront-thumbnail" data-layout={preset.layout} data-theme={preset.theme}
      style={{ '--thumbnail-accent': preset.accent } as CSSProperties}>
    <div className="storefront-thumbnail-window" aria-hidden="true">
      <div className="storefront-thumbnail-header"><span /><i /><i /></div>
      <div className="storefront-thumbnail-hero"><span /><i /></div>
      <div className="storefront-thumbnail-products"><span /><span /><span /></div>
    </div>
    <span>{copy.layouts[preset.layout]}</span>
  </div>;
}

function StorefrontCard({ item, locale, tags, onPreview }: {
  item: Storefront; locale: AppearanceLocale; tags: string[]; onPreview: () => void;
}) {
  const copy = appearanceCopy[locale];
  const region = new Intl.DisplayNames(locale, { type: 'region' });
  const language = new Intl.DisplayNames(locale, { type: 'language' });
  const availability = storefrontAvailability(item);
  return <article className="storefront-card" aria-labelledby={'storefront-' + item.id}>
    <StorefrontThumbnail item={item} locale={locale} />
    <div className="storefront-card-content">
      <p className="storefront-card-kind">{copy.kinds[item.kind]} · {copy.distributions[item.distribution]}</p>
      <h3 id={'storefront-' + item.id}>{item.name[locale]}</h3>
      {tags.length > 0 && <ul className="storefront-card-tags">{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>}
      <p>{item.description[locale]}</p>
      <dl>
        <dt>{copy.publisher}</dt><dd>{item.publisher}</dd>
        <dt>{copy.version}</dt><dd>{item.version}</dd>
        <dt>{copy.license}</dt><dd>{item.license}</dd>
        <dt>{copy.compatibility}</dt><dd>{item.compatibility}</dd>
        <dt>{copy.countries}</dt><dd>{item.countries.length ? item.countries.map(code => region.of(code) ?? code).join(', ') : copy.global}</dd>
        <dt>{copy.languages}</dt><dd>{item.languages.map(code => language.of(code) ?? code).join(', ') || '—'}</dd>
      </dl>
      <p className="storefront-card-availability" data-availability={availability}>{copy.availability[availability]}</p>
      <button type="button" className="appearance-button" aria-label={`${copy.preview} · ${item.name[locale]}`} onClick={onPreview}>
        {copy.preview}
      </button>
    </div>
  </article>;
}

export function StorefrontGallery({ catalog, locale, shopName, settings, saved, published, isDraft, canWrite,
    mediaOrigin, onChoose }: {
  catalog: StorefrontCatalog; locale: AppearanceLocale; shopName: string; settings: Appearance; saved: Appearance;
  published: Appearance | null; isDraft: boolean; canWrite: boolean; mediaOrigin: string | null;
  onChoose: (item: Storefront) => void;
}) {
  const copy = appearanceCopy[locale];
  const items = catalog.state === 'ready' ? catalog.items : [];
  const candidate = selectedStorefront(items, settings);
  const savedCard = isDraft ? selectedStorefront(items, saved) : undefined;
  const publishedCard = published ? selectedStorefront(items, published) : undefined;
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [distribution, setDistribution] = useState('');
  const [country, setCountry] = useState('');
  const [previewId, setPreviewId] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = items.find(item => item.id === previewId);
  const searchTerm = search.trim().toLocaleLowerCase(locale);
  const countries = [...new Set(items.flatMap(item => item.countries))].sort();
  const region = new Intl.DisplayNames(locale, { type: 'region' });
  const filtered = items.filter(item =>
    (!kind || item.kind === kind) && (!distribution || item.distribution === distribution) &&
    (!country || !item.countries.length || item.countries.includes(country)) &&
    [item.name.ru, item.name.en, item.publisher, item.id].some(value => value.toLocaleLowerCase(locale).includes(searchTerm)));

  return <section aria-labelledby="storefront-catalog-heading" className="storefront-catalog">
    <h2 id="storefront-catalog-heading">{copy.gallery}</h2>
    {catalog.state !== 'ready' ? <p role={catalog.state === 'old' ? undefined : 'status'}>{copy[catalog.state]}</p> :
      (!items.length ? <p>{copy.empty}</p> : <>
        <p>{copy.galleryIntro}</p>
        <div className="storefront-filters">
          <label>{copy.search}<input type="search" value={search} maxLength={120} onChange={event => setSearch(event.target.value)} /></label>
          <label>{copy.format}<select aria-label={copy.format} value={kind} onChange={event => setKind(event.target.value)}>
            <option value="">{copy.allKinds}</option>
            {storefrontKinds.map(value => <option value={value} key={value}>{copy.kinds[value]}</option>)}
          </select></label>
          <label>{copy.distribution}<select aria-label={copy.distribution} value={distribution} onChange={event => setDistribution(event.target.value)}>
            <option value="">{copy.allDistributions}</option>
            {storefrontDistributions.map(value => <option value={value} key={value}>{copy.distributions[value]}</option>)}
          </select></label>
          {countries.length > 0 && <label>{copy.country}<select aria-label={copy.country} value={country} onChange={event => setCountry(event.target.value)}>
            <option value="">{copy.allCountries}</option>
            {countries.map(value => <option value={value} key={value}>{region.of(value) ?? value}</option>)}
          </select></label>}
          {(search || kind || distribution || country) && <button type="button" className="appearance-button" onClick={() => {
            setSearch(''); setKind(''); setDistribution(''); setCountry('');
          }}>{copy.clearFilters}</button>}
        </div>
        {filtered.length === 0 ? <p role="status">{copy.noMatches}</p> : <div className="storefront-cards">
          {filtered.map(item => <StorefrontCard key={item.id} item={item} locale={locale} tags={[
            ...(savedCard === item ? [copy.current] : []),
            ...(publishedCard === item ? [copy.published] : []),
            ...(candidate === item && item !== savedCard && item !== publishedCard ? [copy.selected] : []),
          ]} onPreview={() => {
            setPreviewId(item.id);
            dialog.current?.showModal();
          }} />)}
        </div>}
      </>)}
    <dialog ref={dialog} className="storefront-dialog" aria-labelledby="storefront-preview-title" onClose={() => setPreviewId('')}>
      <div className="storefront-dialog-header">
        <h3 id="storefront-preview-title">{preview ? preview.name[locale] : copy.previewTitle}</h3>
        <button type="button" className="appearance-button" onClick={() => dialog.current?.close()}>{copy.close}</button>
      </div>
      {preview && <div>
        <p>{copy.availability[storefrontAvailability(preview)]}</p>
        {preview.preset ? <AppearancePreview key={preview.id} settings={{ ...settings, theme: preview.preset.theme, accent: preview.preset.accent }}
          shopName={shopName} mediaOrigin={mediaOrigin} locale={locale} layout={preview.preset.layout} /> : <p>{copy.standalonePreview}</p>}
        {canWrite && storefrontAvailability(preview) === 'available' &&
          <button type="button" className="appearance-button appearance-primary" onClick={() => {
            dialog.current?.close();
            onChoose(preview);
          }}>{copy.choose}</button>}
      </div>}
    </dialog>
  </section>;
}
