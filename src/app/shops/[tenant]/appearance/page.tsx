import Link from 'next/link';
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
import { exactStorefront, standardStorefront, storefrontRef, storefrontRefKey } from '../../../storefront-policies';
import { previousStorefront, publishedStorefront, readStorefrontPolicies, storefrontReview } from '../../../storefront-review-server';
import { storefrontReviewCopy, storefrontTitle } from '../../../storefront-review-copy';
import { PublicationReview } from './storefront-review';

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
    const [state, catalog, assistant, policies] = await Promise.all([
      core<AppearanceEditor>(shop + '/appearance', { token }),
      readStorefrontCatalog(shop, token, onPrem),
      canWrite ? core<AgentSettings>(shop + '/assistant', { token }).catch(() => undefined) : undefined,
      readStorefrontPolicies(shop, token),
    ]);
    if (catalog.state === 'denied') throw new CoreError(403);
    return { state, catalog, policies, name: access.name, canWrite, owner: access.role === 'owner',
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

  const { state, catalog, policies, name, canWrite, canPublish, canSuggest, owner, installedAppearance, studioEnrollmentHref } = editor;
  const studioEnabled = studioProEnabled();
  const studioEditorHref = owner && studioEnabled ? href + '/appearance/studio-pro?lang=' + locale : undefined;
  const setup = owner ? requestedSetupStep(query.setup) : undefined;
  const items = catalog.state === 'ready' ? catalog.items : [];
  const draftCard = state.draft ? selectedStorefront(items, state.draft) : undefined;
  const publishedCard = state.published ? selectedStorefront(items, state.published) : undefined;
  const unavailableDraft = catalog.state === 'ready' && !!state.draft?.storefront_id &&
    (!draftCard || !canSelectStorefront(draftCard, installedAppearance));
  const unavailablePublished = catalog.state === 'ready' && !!state.published?.storefront_id &&
    (!publishedCard || !canSelectStorefront(publishedCard, installedAppearance));
  const published = publishedStorefront(state);
  const studioPublished = state.published?.storefront_id === 'studio-pro';
  const pastPublications = state.history.filter(item => item.version !== state.published_version);
  const studioHistory = studioEnabled && pastPublications.some(item => item.storefront_id === 'studio-pro');
  const draft = storefrontRef(state.draft ?? state.published);
  const draftReviews = Object.fromEntries([standardStorefront, ...items.map(item => exactStorefront(item.id, item.version))]
    .map(to => [storefrontRefKey(to), storefrontReview(tenant, 'draft', policies, draft, to,
      state.draft_version, state.published_version)]));
  const publicationReview = (target: string | null, operation: 'publish' | 'restore') => storefrontReview(
    tenant, operation, policies, published, operation === 'publish' ? storefrontRef(state.draft) : previousStorefront(state, target),
    state.draft_version, state.published_version, target,
  );
  const restoreChoices = [
    { value: 'default', label: copy.defaultVersion, review: publicationReview(null, 'restore'), operation: 'reset' as const },
    ...pastPublications.filter(item => !studioEnabled || item.storefront_id !== 'studio-pro').map(item => ({
      value: item.version,
      label: storefrontTitle(previousStorefront(state, item.version), items, locale) +
        ' — ' + date.format(new Date(item.published_at)) + ' UTC · ' + item.version.slice(0, 8),
      review: publicationReview(item.version, 'restore'), operation: 'restore' as const,
    })),
  ];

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
    {studioEditorHref && <section>
      <h2>{studioProCopy[locale].title}</h2>
      <p>{studioProCopy[locale].intro}</p>
      <Link href={studioEditorHref} prefetch={false}>{studioProCopy[locale].preview}</Link>
    </section>}
    {onPrem && <ExtensionCatalogLinks locale={locale} />}
    <AppearanceWorkspace key={tenant} state={state} catalog={catalog} tenant={tenant}
      locale={locale} shopName={name} canWrite={canWrite} canSuggest={canSuggest} policies={policies} draftReviews={draftReviews}
      installedAppearance={installedAppearance} studioEnrollmentHref={studioEnrollmentHref} studioEditorHref={studioEditorHref} countries={countryOptions(locale)} />
    <section aria-labelledby="appearance-publishing-title">
      <h2 id="appearance-publishing-title">{copy.publishing}</h2>
      <p>{studioPublished ? (locale === 'ru'
        ? 'Studio Pro сохранена в последней публикации.' : 'Studio Pro is saved in the latest publication.')
        : state.published_version ? copy.publishedInUse : copy.defaultInUse}
        {publishedCard && !unavailablePublished && <> <strong>{publishedCard.name[locale]}</strong></>}</p>
      {studioPublished && studioEditorHref &&
        <p><Link href={studioEditorHref}>{storefrontReviewCopy[locale].studioEditor}</Link></p>}
      {canPublish && studioHistory && studioEditorHref &&
        <p><Link href={studioEditorHref + '#studio-restore'} prefetch={false}>{studioProCopy[locale].restoreInStudio}</Link></p>}
      {unavailablePublished && !(studioPublished && studioEditorHref) && (onPrem || (state.published?.storefront_id === 'studio-pro' && enrollmentProductEnabled('storefront.studio-pro'))) &&
        <p role="status">{copy.publishedFallback}</p>}
      {canPublish && unavailableDraft && <p>{copy.unavailableSelection}</p>}
      {canPublish && state.draft && !unavailableDraft && <PublicationReview locale={locale} policies={policies} names={items}
        choices={[{ value: 'publish', label: copy.publish, review: publicationReview(null, 'publish'), operation: 'publish' }]}
        action={changeAppearance.bind(null, tenant, 'publish', locale)} submit={copy.publish} confirm={copy.confirmPublish}
        draftVersion={state.draft_version} publishedVersion={state.published_version} copiesHref={canWrite ? "#storefront-copies" : undefined} />}
      {canPublish && state.published_version && <PublicationReview locale={locale} policies={policies} names={items}
        choices={restoreChoices} chooseLabel={copy.versionToRestore} placeholder={copy.selectVersion}
        action={changeAppearance.bind(null, tenant, 'restore', locale)} submit={copy.restoreButton} confirm={copy.confirmRestore}
        publishedVersion={state.published_version} copiesHref={canWrite ? "#storefront-copies" : undefined} />}
    </section>
  </main>;
}
