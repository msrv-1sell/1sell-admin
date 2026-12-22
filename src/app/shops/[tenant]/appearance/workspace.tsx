'use client';

import { useRef, useState } from 'react';
import { ActionForm } from '../../../action-form';
import { changeAppearance } from '../../../actions';
import { appearanceCopy } from '../../../appearance-copy';
import { appearanceBackup, defaultAppearance, navigationTargets, type Appearance, type AppearanceEditor, type NavigationTarget } from '../../../appearance-data';
import type { countryOptions } from '../../../integrations/registry';
import { canSelectStorefront, selectedStorefront, type AppearanceLocale, type Storefront, type StorefrontCatalog } from '../../../storefront-catalog';
import { standardStorefront, storefrontRef, storefrontRefKey, type StorefrontPolicy } from '../../../storefront-policies';
import { storefrontReviewCopy } from '../../../storefront-review-copy';
import type { StorefrontReview } from '../../../storefront-review-server';
import { AppearanceCopyButton, StorefrontConsequences } from './storefront-review';
import { AppearancePreview } from './preview';
import { StorefrontGallery } from './storefront-gallery';

const targets = Object.keys(navigationTargets) as NavigationTarget[];

function comparableSettings(settings: Appearance) {
  const clean = (value: string | null) => value?.trim() || null;
  return JSON.stringify([storefrontRefKey(storefrontRef(settings)), settings.theme, settings.accent.toLowerCase(),
    clean(settings.brand), clean(settings.headline), clean(settings.description),
    clean(settings.logo_url), clean(settings.cover_url),
    targets.map(target => clean(settings.navigation.find(link => link.target === target)?.label ?? null))]);
}


export function AppearanceWorkspace({ state, catalog, tenant, locale, shopName, canWrite, canSuggest, policies, draftReviews, installedAppearance, countries, studioEnrollmentHref, studioEditorHref }: {
  state: AppearanceEditor; catalog: StorefrontCatalog; tenant: string; locale: AppearanceLocale; shopName: string;
  canWrite: boolean; canSuggest: boolean; installedAppearance?: string;
  policies: StorefrontPolicy[] | null; draftReviews: Record<string, StorefrontReview>;
  countries: ReturnType<typeof countryOptions>; studioEnrollmentHref?: string; studioEditorHref?: string;
}) {
  const copy = appearanceCopy[locale];
  const reviewCopy = storefrontReviewCopy[locale];
  const saved = state.draft ?? state.published ?? defaultAppearance;
  const revision = state.draft_version ?? state.published_version ?? '';
  const initial = { revision, baseline: saved, settings: saved, removeLogo: false, removeCover: false, editNumber: 0 };
  const [form, setForm] = useState(initial);
  const localSettings = { ...form.settings, logo_url: form.removeLogo ? null : form.settings.logo_url,
    cover_url: form.removeCover ? null : form.settings.cover_url };
  const changedLocally = comparableSettings(localSettings) !== comparableSettings(form.baseline);
  const stale = form.revision !== revision && changedLocally &&
    comparableSettings(localSettings) !== comparableSettings(saved);
  if (form.revision !== revision && !stale) setForm(initial);
  const [resetReview, setResetReview] = useState(false);
  const { settings, removeLogo, removeCover } = form.revision === revision || stale ? form : initial;
  const heading = useRef<HTMLHeadingElement>(null);

  function edit(changes: Partial<Appearance>) {
    setForm(previous => ({ ...previous, editNumber: previous.editNumber + 1, settings: { ...previous.settings, ...changes } }));
  }

  function choose(item: Storefront) {
    const preset = item.preset;
    if (stale || !preset || !canSelectStorefront(item, installedAppearance)) return;
    setResetReview(false);
    setForm(previous => ({ ...previous, editNumber: previous.editNumber + 1, settings: {
      ...previous.settings, theme: preset.theme, accent: preset.accent,
      storefront_id: item.id, storefront_version: item.version,
    } }));
    requestAnimationFrame(() => heading.current?.focus());
  }

  const items = catalog.state === 'ready' ? catalog.items : [];
  const savedCard = selectedStorefront(items, saved);
  const savedLayout = savedCard?.preset && canSelectStorefront(savedCard, installedAppearance) ? savedCard.preset.layout : 'standard';
  const editedCard = selectedStorefront(items, settings);
  const switchKey = storefrontRefKey(storefrontRef(settings));
  const switching = switchKey !== storefrontRefKey(storefrontRef(saved));
  const review = switching ? draftReviews[switchKey] : undefined;
  const unavailable = catalog.state === 'ready' && !!settings.storefront_id &&
    (!editedCard || !canSelectStorefront(editedCard, installedAppearance));
  const clearTemplate = switching && settings.storefront_id === null && settings.storefront_version === null;
  const draftVersion = <input type="hidden" name="draft_version" value={state.draft_version ?? ''} readOnly />;

  return <>
    <StorefrontGallery catalog={catalog} locale={locale} shopName={shopName} installedAppearance={installedAppearance}
      countries={countries} studioEnrollmentHref={studioEnrollmentHref} studioEditorHref={studioEditorHref} policies={policies}
      settings={{ ...settings, logo_url: removeLogo ? null : settings.logo_url, cover_url: removeCover ? null : settings.cover_url }}
      saved={saved} published={state.published} isDraft={state.draft !== null}
      canWrite={canWrite && !stale} mediaOrigin={state.media_origin} onChoose={choose} />
    <section className="appearance-settings" aria-labelledby="appearance-settings-title">
      <h2 id="appearance-settings-title" ref={heading} tabIndex={-1}>{copy.settings}</h2>
      {canWrite ? <>
        {unavailable && <p role="status">{copy.unavailableSelection}</p>}
        {stale && <div role="status">
          <p>{reviewCopy.unsaved}</p>
          <button type="button" className="appearance-button" onClick={() => { setForm(initial); setResetReview(false); }}>
            {reviewCopy.loadSaved}
          </button>
        </div>}
        {settings.storefront_id && !stale && !resetReview &&
          <button type="button" className="appearance-button" onClick={() => setResetReview(true)}>{copy.chooseStandard}</button>}
        {resetReview && !stale && <div>
          <StorefrontConsequences locale={locale} policies={policies} names={items}
            from={storefrontRef(settings)} to={standardStorefront} operation="draft" />
          <button type="button" className="appearance-button" onClick={() => {
            edit({ storefront_id: null, storefront_version: null });
            setResetReview(false);
          }}>{copy.chooseStandard}</button>
          <button type="button" className="appearance-button" onClick={() => setResetReview(false)}>{reviewCopy.cancel}</button>
        </div>}
        <div id="storefront-copies" className="storefront-copy-actions" tabIndex={-1}>
          <AppearanceCopyButton settings={appearanceBackup(localSettings)} label={reviewCopy.downloadLocal} name="appearance-editor.json" />
          {state.draft && <AppearanceCopyButton settings={appearanceBackup(state.draft)} label={reviewCopy.downloadDraft} name="appearance-draft.json" />}
          {state.published && <AppearanceCopyButton settings={appearanceBackup(state.published)} label={reviewCopy.downloadPublished} name="appearance-published.json" />}
        </div>
        <p>{reviewCopy.copyScope}</p>
        {switching && <p role="status">{editedCard && <strong>{editedCard.name[locale]} · </strong>}{copy.pendingSelection}</p>}
        <ActionForm action={changeAppearance.bind(null, tenant, 'draft', locale)} submit={copy.save} disabled={stale || unavailable || (switching && !review)}>
          <div className="appearance-fields">
            {draftVersion}
            {review && <div key={review.token + '/' + locale + '/' + form.editNumber} className="appearance-full">
              <input type="hidden" name="storefront_review" value={review.token} />
              <label className="appearance-check"><input name="confirmed" type="checkbox" required />{reviewCopy.confirm}</label>
            </div>}
            {(settings.storefront_id || clearTemplate) &&
              <input type="hidden" name="storefront_id" value={settings.storefront_id ?? ''} readOnly />}
            {(settings.storefront_version || clearTemplate) &&
              <input type="hidden" name="storefront_version" value={settings.storefront_version ?? ''} readOnly />}
            <label>{copy.theme}<select name="theme" aria-label={copy.theme} value={settings.theme}
                onChange={event => edit({ theme: event.target.value === 'soft' ? 'soft' : 'classic' })}>
              <option value="classic">{copy.classic}</option><option value="soft">{copy.soft}</option>
            </select></label>
            <label>{copy.accent}<input name="accent" type="color" value={settings.accent}
              onChange={event => edit({ accent: event.target.value })} /></label>
            <label className="appearance-full">{copy.brand}<input name="brand" maxLength={100} value={settings.brand ?? ''}
              onChange={event => edit({ brand: event.target.value })} /></label>
            <label className="appearance-full">{copy.headline}<input name="headline" maxLength={100} value={settings.headline ?? ''}
              onChange={event => edit({ headline: event.target.value })} /></label>
            <label className="appearance-full">{copy.description}<textarea name="description" rows={3} maxLength={320} value={settings.description ?? ''}
              onChange={event => edit({ description: event.target.value })} /></label>
            <fieldset className="appearance-full appearance-navigation">
              <legend>{copy.menu}</legend>
              <p>{copy.menuHint}</p>
              {targets.map(target => <label key={target}>
                {copy.navigation[target]}<input name={`navigation_${target}`} maxLength={32}
                  value={settings.navigation.find(link => link.target === target)?.label ?? ''}
                  onChange={event => {
                    const label = event.target.value;
                    edit({ navigation: [...settings.navigation.filter(link => link.target !== target), { target, label }] });
                  }} />
              </label>)}
            </fieldset>
            <input type="hidden" name="logo_url" value={settings.logo_url ?? ''} readOnly />
            <input type="hidden" name="cover_url" value={settings.cover_url ?? ''} readOnly />
            {settings.logo_url && <label className="appearance-check"><input name="remove_logo" type="checkbox" checked={removeLogo}
              onChange={event => setForm(previous => ({ ...previous, removeLogo: event.target.checked, editNumber: previous.editNumber + 1 }))} />{copy.removeLogo}</label>}
            {settings.cover_url && <label className="appearance-check"><input name="remove_cover" type="checkbox" checked={removeCover}
              onChange={event => setForm(previous => ({ ...previous, removeCover: event.target.checked, editNumber: previous.editNumber + 1 }))} />{copy.removeCover}</label>}
          </div>
        </ActionForm>
        <div className="appearance-uploads">
          {([['logo_url', copy.logo, copy.uploadLogo], ['cover_url', copy.cover, copy.uploadCover]] as const).map(([kind, label, submit]) =>
            <ActionForm action={changeAppearance.bind(null, tenant, 'image', locale)} submit={submit} key={kind} disabled={stale || unavailable || switching}>
              {draftVersion}
              <input type="hidden" name="kind" value={kind} readOnly />
              <label>{label} <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
            </ActionForm>)}
        </div>
      </> : <p>{copy.readOnly}</p>}
    </section>
    {canWrite && canSuggest && <section>
      <h2>{copy.suggest}</h2>
      <ActionForm action={changeAppearance.bind(null, tenant, 'suggest', locale)} submit={copy.suggestSave} disabled={stale || unavailable || switching}>
        {draftVersion}
        <label>{copy.suggestLabel}<input name="description_for_ai" minLength={2} maxLength={240} required
          placeholder={copy.suggestExample} /></label>
      </ActionForm>
    </section>}
    <section>
      <h2>{state.draft ? copy.draftPreview : copy.currentPreview}</h2>
      <AppearancePreview settings={saved} mediaOrigin={state.media_origin} shopName={shopName} locale={locale}
        layout={savedLayout} />
    </section>
  </>;
}
