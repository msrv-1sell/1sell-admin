import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm } from '../../../../action-form';
import type { AppearanceEditor } from '../../../../appearance-data';
import { core, shopApi, shopHref } from '../../../../core';
import { isOnPremInstallation } from '../../../../installation-mode';
import { sellerLanguage, sellerLanguagePath, type SellerLanguage } from '../../../../seller-language';
import { studioProducts } from '../../../../studio-design';
import { changeStudioDesign } from '../../../../studio-pro-actions';
import { studioProCopy } from '../../../../studio-pro-copy';
import { studioRecord, studioMediaUrl } from '../../../../studio-pro-data';
import { configuredStudioPurchaseUrl, studioLinkingEnabled, previewStudioBaseline, previewStudioDraft, readStudioWorkspace, studioOwner, studioProEnabled, studioRequest } from '../../../../studio-pro-server';
import { StudioPreview } from './studio-preview';
import { StudioTask } from './studio-task';
import { StudioComparison } from './studio-comparison';
import { StudioSuggestion } from './studio-suggestion';
import { StudioRights } from './studio-rights';
import { StudioLink } from './studio-link';
import { StudioDraftForm } from './studio-draft-form';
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
  const previous = sellerLanguagePath(shopHref(tenant) + '/appearance', locale);
  const toggle = locale === 'ru' ? 'en' : 'ru';
  const session = await studioOwner(tenant, 'appearance.read').catch(() => undefined);
  if (!session) notFound();

  const { access, token } = session;
  const [workspace, appearance, sampleProducts] = await Promise.all([
    readStudioWorkspace(tenant, token),
    core<AppearanceEditor>(shopApi(tenant) + '/appearance', { token }).catch(() => undefined),
    studioRequest(tenant, token, '/products?limit=12').then(data => studioProducts(studioRecord(data)?.products))
      .catch(() => access.operations.includes('catalog.read') ?
        core<unknown>(shopApi(tenant) + '/catalog?limit=12&offset=0', { token }).then(data => studioProducts(data)).catch(() => null) : null),
  ]);
  if (workspace.denied) notFound();
  const { state } = workspace;
  const selectedDesign = state?.draft ?? state?.published ?? null;
  const baseline = state && !selectedDesign ? await previewStudioBaseline(tenant, token) : undefined;
  const design = selectedDesign ?? baseline?.design ?? null;
  const products = selectedDesign ? await previewStudioDraft(tenant, token, selectedDesign) : baseline?.products ?? sampleProducts;
  const taskProducts = [...new Map([...(products ?? []), ...(sampleProducts ?? [])].map(item => [item.id, item])).values()];
  const settings = appearance?.published ?? appearance?.draft;
  const brand = { name: settings?.brand || access.name, headline: settings?.headline ?? null,
    description: settings?.description ?? null, cover: studioMediaUrl(appearance?.media_origin, settings?.cover_url),
    logo: studioMediaUrl(appearance?.media_origin, settings?.logo_url) };
  const draftVersion = state?.draft_version ?? '';
  const publishedVersion = state?.published_version ?? '';
  const canWrite = Boolean(state && access.operations.includes('appearance.write'));
  const publishPermission = access.operations.includes('appearance.publish');
  const canPublish = state?.can_publish === true && publishPermission;
  const canRestoreStandard = state?.can_restore_standard === true && publishPermission;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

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
    <StudioRights key={tenant + '/' + (state?.license?.confirmation_expires_at ?? '')} locale={locale}
      license={state?.license ?? null} observedAt={Date.now()} onPrem={isOnPremInstallation()} />
    <Terms locale={locale} purchase={state?.can_attach_license ? configuredStudioPurchaseUrl() : undefined} />
    {state?.can_attach_license && publishPermission && studioLinkingEnabled() && !state.can_publish &&
      state.license?.status !== 'display_grace' && state.license?.status !== 'cached_display' &&
      <StudioLink key={tenant + '/' + locale} tenant={tenant} locale={locale} onPrem={isOnPremInstallation()} />}
    {canWrite && <StudioSuggestion key={tenant + '/' + draftVersion + '/' + publishedVersion + '/' + locale}
      tenant={tenant} locale={locale} brand={brand} mediaOrigin={appearance?.media_origin ?? null}
      revision={draftVersion} published={state?.published ?? null} />}
    <section className="studio-admin-section" aria-labelledby="studio-ai">
      <h2 id="studio-ai">{copy.agent}</h2>
      <p>{copy.agentHint}</p>
      <p>{copy.noAgentRun}</p>
      <StudioTask key={'task/' + tenant + '/' + draftVersion + '/' + locale} locale={locale}
        revision={state?.draft_version ?? null} design={design} products={taskProducts} />
      {canWrite ? <StudioDraftForm key={'draft/' + tenant + '/' + locale}
        tenant={tenant} locale={locale} revision={draftVersion} /> : <p>{copy.editingUnavailable}</p>}
    </section>
    <StudioComparison draft={state?.draft ?? null} published={state?.published ?? null} locale={locale} />
    {state?.draft && <section className="studio-admin-section studio-publishing" aria-label={copy.validate}>
      <ActionForm action={changeStudioDesign.bind(null, tenant, 'validate', locale)} submit={copy.validate}>
        <input type="hidden" name="draft_version" value={draftVersion} />
      </ActionForm>
      {canPublish && <ActionForm action={changeStudioDesign.bind(null, tenant, 'publish', locale)} submit={copy.publish}>
        <input type="hidden" name="draft_version" value={draftVersion} />
        <input type="hidden" name="published_version" value={publishedVersion} />
        <label className="studio-check" key={draftVersion + ':' + publishedVersion}>
          <input type="checkbox" name="confirmed" required />{copy.confirmPublish}
        </label>
      </ActionForm>}
    </section>}
    {state && (canPublish || canRestoreStandard) && publishedVersion && <section className="studio-admin-section studio-publishing" aria-labelledby="studio-restore">
      <h2 id="studio-restore">{copy.restore}</h2>
      <ActionForm action={changeStudioDesign.bind(null, tenant, 'restore', locale)} submit={copy.restore}>
        <input type="hidden" name="published_version" value={publishedVersion} />
        <label htmlFor="studio-target">{copy.target}</label>
        <select id="studio-target" name="target_version" defaultValue="" required key={'target/' + publishedVersion}>
          <option value="" disabled>{copy.chooseVersion}</option>
          {canRestoreStandard && <option value="default">{locale === 'en' ? 'Standard storefront' : 'Базовая витрина'}</option>}
          {canPublish && state.history.filter(item => item.version !== publishedVersion).map(item =>
            <option key={item.version} value={item.version}>{date.format(new Date(item.published_at))} UTC · {item.version.slice(0, 8)}</option>)}
        </select>
        <label className="studio-check" key={'confirm/' + publishedVersion}><input type="checkbox" name="confirmed" required />{copy.confirmRestore}</label>
      </ActionForm>
    </section>}
  </main>;
}
