'use client';

import { useRef, useState } from 'react';
import { ActionForm } from '../../../action-form';
import { changeAppearance } from '../../../actions';
import { appearanceCopy } from '../../../appearance-copy';
import { defaultAppearance, navigationTargets, type Appearance, type AppearanceEditor, type NavigationTarget } from '../../../appearance-data';
import type { countryOptions } from '../../../integrations/registry';
import { canSelectStorefront, selectedStorefront, type AppearanceLocale, type Storefront, type StorefrontCatalog } from '../../../storefront-catalog';
import { AppearancePreview } from './preview';
import { StorefrontGallery } from './storefront-gallery';

const targets = Object.keys(navigationTargets) as NavigationTarget[];

export function AppearanceWorkspace({ state, catalog, tenant, locale, shopName, canWrite, canSuggest, onPrem, installedAppearance, countries, studioEnrollmentHref }: {
  state: AppearanceEditor; catalog: StorefrontCatalog; tenant: string; locale: AppearanceLocale; shopName: string;
  canWrite: boolean; canSuggest: boolean; onPrem: boolean; installedAppearance?: string;
  countries: ReturnType<typeof countryOptions>; studioEnrollmentHref?: string;
}) {
  const copy = appearanceCopy[locale];
  const saved = state.draft ?? state.published ?? defaultAppearance;
  const revision = `${state.draft_version ?? ''}:${state.published_version ?? ''}`;
  const initial = { revision, settings: saved, removeLogo: false, removeCover: false };
  const [form, setForm] = useState(initial);
  if (form.revision !== revision) setForm(initial);
  const { settings, removeLogo, removeCover } = form.revision === revision ? form : initial;
  const heading = useRef<HTMLHeadingElement>(null);

  function edit(changes: Partial<Appearance>) {
    setForm(previous => ({ ...previous, settings: { ...previous.settings, ...changes } }));
  }

  function choose(item: Storefront) {
    const preset = item.preset;
    if (!preset || !canSelectStorefront(item, installedAppearance)) return;
    setForm(previous => ({ ...previous, settings: {
      ...previous.settings, theme: preset.theme, accent: preset.accent,
      storefront_id: item.id, storefront_version: item.version,
    } }));
    requestAnimationFrame(() => heading.current?.focus());
  }

  const items = catalog.state === 'ready' ? catalog.items : [];
  const savedCard = selectedStorefront(items, saved);
  const savedLayout = savedCard?.preset && canSelectStorefront(savedCard, installedAppearance) ? savedCard.preset.layout : 'standard';
  const editedCard = selectedStorefront(items, settings);
  const switching = settings.storefront_id !== saved.storefront_id || settings.storefront_version !== saved.storefront_version;
  const unavailable = catalog.state === 'ready' && !!settings.storefront_id &&
    (!editedCard || !canSelectStorefront(editedCard, installedAppearance));
  const clearTemplate = switching && settings.storefront_id === null && settings.storefront_version === null;
  const draftVersion = <input type="hidden" name="draft_version" value={state.draft_version ?? ''} readOnly />;

  return <>
    <StorefrontGallery catalog={catalog} locale={locale} shopName={shopName} installedAppearance={installedAppearance}
      countries={countries} studioEnrollmentHref={studioEnrollmentHref}
      settings={{ ...settings, logo_url: removeLogo ? null : settings.logo_url, cover_url: removeCover ? null : settings.cover_url }}
      saved={saved} published={state.published} isDraft={state.draft !== null}
      canWrite={canWrite} mediaOrigin={state.media_origin} onChoose={choose} />
    <section className="appearance-settings" aria-labelledby="appearance-settings-title">
      <h2 id="appearance-settings-title" ref={heading} tabIndex={-1}>{copy.settings}</h2>
      {canWrite ? <>
        {unavailable && <p role="status">{copy.unavailableSelection}</p>}
        {onPrem && unavailable && <button type="button" className="appearance-button" onClick={() => {
          edit({ storefront_id: null, storefront_version: null });
        }}>{copy.chooseStandard}</button>}
        {switching && <p role="status">{editedCard && <strong>{editedCard.name[locale]} · </strong>}{copy.pendingSelection}</p>}
        <ActionForm action={changeAppearance.bind(null, tenant, 'draft', locale)} submit={copy.save} disabled={unavailable}>
          <div className="appearance-fields">
            {draftVersion}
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
              onChange={event => setForm(previous => ({ ...previous, removeLogo: event.target.checked }))} />{copy.removeLogo}</label>}
            {settings.cover_url && <label className="appearance-check"><input name="remove_cover" type="checkbox" checked={removeCover}
              onChange={event => setForm(previous => ({ ...previous, removeCover: event.target.checked }))} />{copy.removeCover}</label>}
          </div>
        </ActionForm>
        <div className="appearance-uploads">
          {([['logo_url', copy.logo, copy.uploadLogo], ['cover_url', copy.cover, copy.uploadCover]] as const).map(([kind, label, submit]) =>
            <ActionForm action={changeAppearance.bind(null, tenant, 'image', locale)} submit={submit} key={kind} disabled={unavailable || switching}>
              {draftVersion}
              <input type="hidden" name="kind" value={kind} readOnly />
              <label>{label} <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
            </ActionForm>)}
        </div>
      </> : <p>{copy.readOnly}</p>}
    </section>
    {canWrite && canSuggest && <section>
      <h2>{copy.suggest}</h2>
      <ActionForm action={changeAppearance.bind(null, tenant, 'suggest', locale)} submit={copy.suggestSave} disabled={unavailable || switching}>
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
