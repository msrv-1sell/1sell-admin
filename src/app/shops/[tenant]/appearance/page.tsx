import Link from 'next/link';
import { ActionForm } from '../../../action-form';
import { changeAppearance } from '../../../actions';
import type { AgentSettings } from '../../../agent-panel-data';
import { appearanceCopy, appearanceError } from '../../../appearance-copy';
import type { AppearanceEditor } from '../../../appearance-data';
import { checkAccess, core, CoreError, sellerToken, shopApi, shopHref } from '../../../core';
import { ExtensionCatalogLinks } from '../../../extension-catalog-links';
import { extensionPlatform } from '../../../extension-compatibility';
import { isOnPremInstallation } from '../../../installation-mode';
import { canEnrollExtension, enrollmentProductEnabled } from '../../../integrations/extension-enrollment-server';
import { countryOptions } from '../../../integrations/registry';
import {
  appearanceLocale, canSelectStorefront, selectedStorefront,
} from '../../../storefront-catalog';
import { readStorefrontCatalog } from '../../../storefront-catalog-server';
import { requestedSetupStep } from '../../../shop-workspace-data';
import { studioProCopy } from '../../../studio-pro-copy';
import { studioProEnabled } from '../../../studio-pro-server';
import { AppearanceWorkspace } from './workspace';

export default async function AppearancePage({ params, searchParams }: {
  params: Promise<{ tenant: string }>; searchParams: Promise<{ lang?: string | string[]; setup?: string | string[] }>;
}) {
  const [{ tenant }, query] = await Promise.all([params, searchParams]);
  const locale = appearanceLocale(query.lang);
  const onPrem = isOnPremInstallation();
  const copy = appearanceCopy[locale];
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
  const href = shopHref(tenant);
  const editor = await sellerToken().then(async token => {
    const access = await checkAccess(tenant, token, 'appearance.read');
    if (access.tenant_id !== tenant || !access.operations.includes('appearance.read')) throw new CoreError(403);
    const shop = shopApi(tenant);
    const canWrite = access.operations.includes('appearance.write');
    const [state, catalog, assistant] = await Promise.all([
      core<AppearanceEditor>(shop + '/appearance', { token }),
      readStorefrontCatalog(shop, token, onPrem),
      canWrite ? core<AgentSettings>(shop + '/assistant', { token }).catch(() => undefined) : undefined,
    ]);
    if (catalog.state === 'denied') throw new CoreError(403);
    return { state, catalog, name: access.name, canWrite, owner: access.role === 'owner',
      studioEnrollmentHref: canEnrollExtension(access, 'storefront.studio-pro') ?
        `${href}/integrations/connect/storefront.studio-pro?lang=${locale}` : undefined,
      installedAppearance: extensionPlatform(access.extension_compatibility).appearance,
      canPublish: access.operations.includes('appearance.publish'), canSuggest: assistant?.can_suggest_appearance === true };
  }).catch(error => ({ error: appearanceError(copy, error instanceof CoreError ? error.status : undefined) }));

  if ('error' in editor) return <main lang={locale}>
    <nav><Link href={href}>{copy.back}</Link></nav>
    <h1>{copy.title}</h1>
    <p role="alert">{editor.error}</p>
  </main>;

  const { state, catalog, name, canWrite, canPublish, canSuggest, owner, installedAppearance, studioEnrollmentHref } = editor;
  const setup = owner ? requestedSetupStep(query.setup) : undefined;
  const items = catalog.state === 'ready' ? catalog.items : [];
  const draftCard = state.draft ? selectedStorefront(items, state.draft) : undefined;
  const publishedCard = state.published ? selectedStorefront(items, state.published) : undefined;
  const unavailableDraft = catalog.state === 'ready' && !!state.draft?.storefront_id &&
    (!draftCard || !canSelectStorefront(draftCard, installedAppearance));
  const unavailablePublished = catalog.state === 'ready' && !!state.published?.storefront_id &&
    (!publishedCard || !canSelectStorefront(publishedCard, installedAppearance));
  const draftVersion = <input type="hidden" name="draft_version" value={state.draft_version ?? ''} readOnly />;
  const publishedVersion = <input type="hidden" name="published_version" value={state.published_version ?? ''} readOnly />;

  return <main lang={locale} className="appearance-page">
    <nav>
      <Link href={href}>{copy.back}</Link>
      {setup && <a href={`${href}?step=${setup}#first-steps`}>{locale === 'en' ? 'Back to setup' : 'Вернуться в мастер'}</a>}
      {canSuggest && <Link href={href + '#seller-assistant'}>{copy.assistant}</Link>}
      <Link href={`${href}/integrations?lang=${locale}&center=1`} prefetch={false}>{locale === 'en' ? 'Extension center' : 'Центр расширений'}</Link>
      <Link href={href + '/appearance?lang=' + (locale === 'ru' ? 'en' : 'ru') + (setup ? `&setup=${setup}` : '')} lang={locale === 'ru' ? 'en' : 'ru'}
        aria-label={copy.language + ' · ' + (locale === 'ru' ? 'English' : 'Русский')}>
        {locale === 'ru' ? 'English' : 'Русский'}
      </Link>
    </nav>
    <header className="appearance-page-header"><h1>{copy.title}</h1><p>{name}</p></header>
    {owner && studioProEnabled() && <section>
      <h2>{studioProCopy[locale].title}</h2>
      <p>{studioProCopy[locale].intro}</p>
      <Link href={href + '/appearance/studio-pro?lang=' + locale} prefetch={false}>{studioProCopy[locale].preview}</Link>
    </section>}
    {onPrem && <ExtensionCatalogLinks locale={locale} />}
    <AppearanceWorkspace key={tenant + '/' + locale} state={state} catalog={catalog} tenant={tenant}
      locale={locale} shopName={name} canWrite={canWrite} canSuggest={canSuggest} onPrem={onPrem}
      installedAppearance={installedAppearance} studioEnrollmentHref={studioEnrollmentHref} countries={countryOptions(locale)} />
    <section aria-labelledby="appearance-publishing-title">
      <h2 id="appearance-publishing-title">{copy.publishing}</h2>
      <p>{state.published_version ? copy.publishedInUse : copy.defaultInUse}
        {publishedCard && !unavailablePublished && <> <strong>{publishedCard.name[locale]}</strong></>}</p>
      {unavailablePublished && (onPrem || (state.published?.storefront_id === 'studio-pro' && enrollmentProductEnabled('storefront.studio-pro'))) &&
        <p role="status">{copy.publishedFallback}</p>}
      {canPublish && unavailableDraft && <p>{copy.unavailableSelection}</p>}
      {canPublish && state.draft && <ActionForm action={changeAppearance.bind(null, tenant, 'publish', locale)}
        submit={copy.publish} disabled={unavailableDraft}>
        <div key={`${state.draft_version}:${state.published_version}`}>
          {draftVersion}{publishedVersion}
          <label className="appearance-check"><input name="confirmed" type="checkbox" required />{copy.confirmPublish}</label>
        </div>
      </ActionForm>}
      {canPublish && state.published_version && <details>
        <summary>{copy.restore}</summary>
        <ActionForm action={changeAppearance.bind(null, tenant, 'restore', locale)} submit={copy.restoreButton}>
          <div className="appearance-restore-fields" key={state.published_version}>
            {publishedVersion}
            <label>{copy.versionToRestore}<select name="target_version" aria-label={copy.versionToRestore} defaultValue="" required>
              <option value="" disabled>{copy.selectVersion}</option>
              <option value="default">{copy.defaultVersion}</option>
              {state.history.filter(item => item.version !== state.published_version).map(item =>
                <option key={item.version} value={item.version}>{date.format(new Date(item.published_at))} UTC · {item.version.slice(0, 8)}</option>)}
            </select></label>
            <label className="appearance-check"><input name="confirmed" type="checkbox" required />{copy.confirmRestore}</label>
          </div>
        </ActionForm>
      </details>}
    </section>
  </main>;
}
