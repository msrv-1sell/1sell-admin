import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '../../../../action-form';
import { appearanceBackup, type AppearanceEditor } from '../../../../appearance-data';
import { core, shopApi, shopHref } from '../../../../core';
import { isOnPremInstallation } from '../../../../installation-mode';
import { sellerLanguage, sellerLanguagePath, type SellerLanguage } from '../../../../seller-language';
import { studioProducts } from '../../../../studio-design';
import { changeStudioDesign } from '../../../../studio-pro-actions';
import { studioProCopy } from '../../../../studio-pro-copy';
import { canRestoreStudioRevision, studioMediaUrl, studioPublishRelease, studioRecord } from '../../../../studio-pro-data';
import { configuredStudioPurchaseUrl, studioLinkingEnabled, previewStudioBaseline, previewStudioDraft, readStudioWorkspace, studioOwner, studioProEnabled, studioRequest } from '../../../../studio-pro-server';
import { StudioPreview } from './studio-preview';
import { StudioTask } from './studio-task';
import { StudioComparison } from './studio-comparison';
import { StudioSuggestion } from './studio-suggestion';
import { StudioRights } from './studio-rights';
import { StudioLink } from './studio-link';
import { StudioDraftForm } from './studio-draft-form';
import { AppearanceCopyButton, PolicyFacts, PublicationReview } from '../storefront-review';
import { exactStorefront, storefrontRef } from '../../../../storefront-policies';
import { readStorefrontCatalog } from '../../../../storefront-catalog-server';
import { storefrontReviewCopy, storefrontTitle } from '../../../../storefront-review-copy';
import { previousStorefront, publishedStorefront, readStorefrontPolicies, storefrontReview } from '../../../../storefront-review-server';
import './studio.css';

function Terms({ locale, purchase }: { locale: SellerLanguage; purchase?: string }) {
  const copy = studioProCopy[locale];
  const prices = [[copy.annual, copy.annualNote, 2990], [copy.forever, copy.foreverNote, 6990],
    [copy.renewal, copy.renewalNote, 1990]] as const;
  const amount = new Intl.NumberFormat(locale === 'ru' ? 'ru-RU' : 'en-GB');
  return <section className="studio-admin-section" aria-labelledby="studio-terms">
    <h2 id="studio-terms">{copy.terms}</h2>
    <div className="studio-prices">
      {prices.map(([title, detail, price]) => <article key={title}>
        <h3>{title}</h3>
        <strong>{amount.format(price)} ₽</strong>
        <p>{detail}</p>
      </article>)}
    </div>
    <p>{copy.paymentNote}</p>
    <p>{copy.shopNote}</p>
    {purchase ? <a className="studio-admin-button studio-admin-primary" href={purchase} target="_blank" rel="noopener noreferrer">{copy.buy}</a> :
      <p className="studio-admin-notice">{copy.unavailablePurchase}</p>}
  </section>;
}

export default async function StudioProPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>; searchParams: Promise<{ lang?: string | string[] }>;
}) {
  if (!studioProEnabled()) notFound();
  const [{ tenant }, query] = await Promise.all([params, searchParams]);
  const locale = sellerLanguage(query.lang);
  const copy = studioProCopy[locale];
  const reviewCopy = storefrontReviewCopy[locale];
  const previous = sellerLanguagePath(shopHref(tenant) + '/appearance', locale);
  const toggle = locale === 'ru' ? 'en' : 'ru';
  const session = await studioOwner(tenant, 'appearance.read').catch(() => undefined);
  if (!session) notFound();

  const { access, token } = session;
  const onPrem = isOnPremInstallation();
  const [workspace, appearance, sampleProducts, policies, catalog] = await Promise.all([
    readStudioWorkspace(tenant, token),
    core<AppearanceEditor>(shopApi(tenant) + '/appearance', { token }).catch(() => undefined),
    studioRequest(tenant, token, '/products?limit=12').then(data => studioProducts(studioRecord(data)?.products))
      .catch(() => access.operations.includes('catalog.read') ?
        core<unknown>(shopApi(tenant) + '/catalog?limit=12&offset=0', { token }).then(data => studioProducts(data)).catch(() => null) : null),
    readStorefrontPolicies(shopApi(tenant), token),
    readStorefrontCatalog(shopApi(tenant), token, onPrem),
  ]);
  if (workspace.denied) notFound();
  const { state } = workspace;
  const names = catalog.state === 'ready' ? catalog.items : [];
  const selectedDesign = state?.draft ?? state?.published ?? null;
  const baseline = state && !selectedDesign ? await previewStudioBaseline(tenant, token) : undefined;
  const design = selectedDesign ?? baseline?.design ?? null;
  const products = selectedDesign ? await previewStudioDraft(tenant, token, selectedDesign) : baseline?.products ?? sampleProducts;
  const taskProducts = [...new Map([...(products ?? []), ...(sampleProducts ?? [])].map(item => [item.id, item])).values()];
  const settings = appearance?.published ?? appearance?.draft;
  const brand = { name: settings?.brand || access.name, headline: settings?.headline ?? null,
    description: settings?.description ?? null, cover: studioMediaUrl(appearance?.media_origin, settings?.cover_url),
    logo: studioMediaUrl(appearance?.media_origin, settings?.logo_url) };
  const publishedCopy = state?.published ?? (appearance?.published ? appearanceBackup(appearance.published) : undefined);
  const copiesHref = state?.draft || publishedCopy ? '#storefront-copies' : undefined;
  const draftVersion = state?.draft_version ?? '';
  const publishedVersion = state?.published_version ?? '';
  const canWrite = Boolean(state && access.operations.includes('appearance.write'));
  const publishPermission = access.operations.includes('appearance.publish');
  const revisionsMatch = !!state && !!appearance && state.published_version === appearance.published_version;
  const publishRelease = state && revisionsMatch && publishPermission ? studioPublishRelease(state) : null;
  const canRestoreStandard = revisionsMatch && state?.can_restore_standard === true && publishPermission;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

  const currentPublication = storefrontRef(appearance?.published);
  const publishedRelease = currentPublication.kind === 'versioned' && currentPublication.id === 'studio-pro' ? currentPublication.version : null;
  const publishedLicense = state?.release ? state.release.publishedLicense : state?.license;
  const license = publishedRelease
    ? (publishedLicense?.version === publishedRelease ? publishedLicense : null)
    : state?.license ?? null;
  const latestRelease = state?.release?.current ?? null;
  const latestLicense = state?.license?.version === latestRelease ? state.license : null;
  const studioRef = exactStorefront('studio-pro', publishRelease);
  const studioOverview = exactStorefront('studio-pro', publishedRelease ?? license?.version ?? latestRelease);
  const review = (operation: 'studio-publish' | 'studio-restore', target: string | null) => storefrontReview(
    tenant, operation, policies, publishedStorefront(appearance),
    operation === 'studio-publish' ? studioRef : previousStorefront(appearance, target),
    state?.draft_version ?? null, state?.published_version ?? null, target,
  );
  const restoreChoices = [
    ...(canRestoreStandard ? [{ value: 'default', label: reviewCopy.standard, review: review('studio-restore', null),
      operation: 'reset' as const }] : []),
    ...(revisionsMatch && publishPermission && state ? state.history.filter(item => item.version !== publishedVersion).map(item => {
      const target = previousStorefront(appearance, item.version);
      const disabled = !canRestoreStudioRevision(state, item.version, target);
      return {
        value: item.version,
        label: storefrontTitle(target, names, locale) + ' — ' + date.format(new Date(item.published_at)) +
          ' UTC · ' + item.version.slice(0, 8) + (disabled ? ' · ' + copy.restoreUnavailable : ''),
        review: review('studio-restore', item.version), operation: 'restore' as const, disabled,
      };
    }) : []),
  ];

  return <main className="appearance-page studio-pro" lang={locale}>
    <nav>
      <Link href={previous}>{copy.back}</Link>
      <Link href={shopHref(tenant) + '/appearance/studio-pro?lang=' + toggle} lang={toggle}>{toggle === 'en' ? 'English' : 'Русский'}</Link>
    </nav>
    <header className="studio-admin-header">
      <p>{access.name}</p>
      <h1>{copy.title}</h1>
      <p>{copy.intro}</p>
      <a className="studio-admin-button studio-admin-primary" href="#studio-shop-preview">{copy.preview}</a>
    </header>
    <section className="studio-admin-section" aria-labelledby="studio-shop-preview">
      <h2 id="studio-shop-preview">{copy.preview}</h2>
      <p>{copy.previewNote}</p>
      <StudioPreview locale={locale} brand={brand} mediaOrigin={appearance?.media_origin ?? null} design={products === null ? null : design} products={products} />
    </section>
    <StudioRights key={tenant + '/' + (license?.confirmation_expires_at ?? '')} locale={locale}
      license={license} publishedRelease={publishedRelease} latestRelease={latestRelease} latestLicense={latestLicense}
      observedAt={Date.now()} onPrem={onPrem} />
    <Terms locale={locale} purchase={state?.can_attach_license ? configuredStudioPurchaseUrl() : undefined} />
    <section className="studio-admin-section storefront-policy-overview">
      <h2>{reviewCopy.title}</h2>
      <p>{reviewCopy.studio}</p>
      <p>{reviewCopy.studioCopy}</p>
      <div id="storefront-copies" className="storefront-copy-actions" tabIndex={-1}>
        {publishedCopy && <AppearanceCopyButton settings={publishedCopy} label={reviewCopy.downloadPublished}
          name={state?.published ? 'studio-published.json' : 'appearance-published.json'} />}
        {state?.draft && <AppearanceCopyButton settings={state.draft} label={reviewCopy.downloadDraft} name="studio-draft.json" />}
      </div>
      <PolicyFacts locale={locale} policies={policies} storefront={studioOverview} names={names} />
    </section>
    {state?.can_attach_license && publishPermission && studioLinkingEnabled() && !state.can_publish &&
      state.license?.status !== 'display_grace' && state.license?.status !== 'cached_display' &&
      <StudioLink key={tenant + '/' + locale} tenant={tenant} locale={locale} onPrem={onPrem} />}
    {canWrite && <StudioSuggestion key={tenant + '/' + draftVersion + '/' + publishedVersion}
      tenant={tenant} locale={locale} brand={brand} mediaOrigin={appearance?.media_origin ?? null}
      revision={draftVersion} published={state?.published ?? null} />}
    <section className="studio-admin-section" aria-labelledby="studio-ai">
      <h2 id="studio-ai">{copy.agent}</h2>
      <p>{copy.agentHint}</p>
      <p>{copy.noAgentRun}</p>
      <StudioTask key={'task/' + tenant + '/' + draftVersion} locale={locale}
        revision={state?.draft_version ?? null} design={design} products={taskProducts} />
      {canWrite ? <StudioDraftForm key={'draft/' + tenant}
        tenant={tenant} locale={locale} revision={draftVersion} /> : <p>{copy.editingUnavailable}</p>}
    </section>
    <StudioComparison draft={state?.draft ?? null} published={state?.published ?? null} locale={locale} />
    {state?.draft && <section className="studio-admin-section studio-publishing" aria-label={copy.validate}>
      <ActionForm action={changeStudioDesign.bind(null, tenant, 'validate', locale)} submit={copy.validate}>
        <input type="hidden" name="draft_version" value={draftVersion} />
      </ActionForm>
      {publishRelease && <><p>{copy.publishVersion} <strong>{publishRelease}</strong>.</p>
        <PublicationReview locale={locale} policies={policies} names={names} copiesHref={copiesHref}
        choices={[{ value: 'publish', label: copy.publish, review: review('studio-publish', null), operation: 'publish' }]}
        action={changeStudioDesign.bind(null, tenant, 'publish', locale)} submit={copy.publish} confirm={copy.confirmPublish}
        draftVersion={state.draft_version} publishedVersion={state.published_version} /></>}
    </section>}
    {state && publishedVersion && restoreChoices.length > 0 &&
      <section className="studio-admin-section studio-publishing" aria-labelledby="studio-restore">
        <h2 id="studio-restore">{copy.restore}</h2>
        <PublicationReview locale={locale} policies={policies} names={names} copiesHref={copiesHref} choices={restoreChoices} chooseLabel={copy.target}
          placeholder={copy.chooseVersion} action={changeStudioDesign.bind(null, tenant, 'restore', locale)}
          submit={copy.restore} confirm={copy.confirmRestore} publishedVersion={state.published_version} />
      </section>}
  </main>;
}
