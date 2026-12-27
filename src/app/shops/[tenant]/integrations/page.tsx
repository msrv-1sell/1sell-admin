import { checkoutAdaptersEnabled } from '../../../integrations/checkout-adapter-server';
import Link from 'next/link';
import { checkAccess, core, CoreError, sellerToken, shopApi, shopHref } from '../../../core';
import { appearanceCopy } from '../../../appearance-copy';
import type { AppearanceEditor } from '../../../appearance-data';
import { connectorCompatibility, extensionPlatform, type Compatibility } from '../../../extension-compatibility';
import { ExtensionCatalogLinks } from '../../../extension-catalog-links';
import { isOnPremInstallation } from '../../../installation-mode';
import { checkoutProviderIds, checkoutProviderStatuses } from '../../../integrations/checkout-providers';
import { capabilityLabels, integrationCopy, isKnownPermission } from '../../../integrations/copy';
import { extensionCenterCopy } from '../../../integrations/center-copy';
import { extensionEnrollmentCopy } from '../../../integrations/extension-enrollment-copy';
import { isExtensionEnrollmentProduct } from '../../../integrations/extension-enrollment';
import { canEnrollExtension } from '../../../integrations/extension-enrollment-server';
import { readLocalDelivery, readLocalRegistry } from '../../../integrations/local-registry';
import { integrationSession, readProviderProfile } from '../../../integrations/provider-profile-server';
import {
  connectorDelivery, connectorName, countryOptions, integrationCategories, integrationFilters,
  matchingConnectors, storefrontDelivery, type Connector, type DeliverySnapshot, type IntegrationLocale, type IntegrationQuery,
} from '../../../integrations/registry';
import { requestedSetupStep } from '../../../shop-workspace-data';
import { sellerLanguagePath } from '../../../seller-language';
import { canSelectStorefront, isEnrollmentStudio, selectedStorefront, storefrontAvailability, storefrontCompatibility, type Storefront } from '../../../storefront-catalog';
import { storefrontReviewCopy } from '../../../storefront-review-copy';
import { studioProEnabled } from '../../../studio-pro-server';
import { readStorefrontCatalog } from '../../../storefront-catalog-server';
import { StorefrontThumbnail } from '../appearance/storefront-gallery';

function ListingLinks({ links, locale }: { links?: { ru?: string; tech?: string }; locale: IntegrationLocale }) {
  if (!links) return null;
  const regions = locale === 'ru' ? ['ru', 'tech'] as const : ['tech', 'ru'] as const;
  return <div className="center-card-actions">
    {regions.map(region => links[region] && <a key={region} href={links[region]} rel="noreferrer">{extensionCenterCopy[locale].listing[region]}</a>)}
  </div>;
}

function ConnectorCard({ connector, locale, compatibility, manageHref, connectHref, onPrem, delivery, compact }: {
  connector: Connector; locale: IntegrationLocale; compatibility: Compatibility; manageHref?: string; onPrem: boolean;
  connectHref?: string; delivery?: DeliverySnapshot; compact: boolean;
}) {
  const copy = integrationCopy[locale];
  const center = extensionCenterCopy[locale];
  const release = connectorDelivery(delivery, connector);
  const purchaseUrl = release?.state === 'paid_listing' ? release.listings?.ru : undefined;
  const countryNames = new Intl.DisplayNames(locale, { type: 'region' });
  const languageNames = new Intl.DisplayNames(locale, { type: 'language' });
  const nameLocale = connector.name[locale] ? locale : 'en';
  const hasSetupGuide = onPrem && compatibility === 'compatible' && connector.license.type === 'open-source' &&
    connector.repository && connector.permissions.every(isKnownPermission);
  const purpose = connector.capabilities.flatMap(capability => capabilityLabels.get(capability)?.[locale] || []).slice(0, 2);
  return <article className="integration-card" aria-labelledby={connector.id}>
    <h2 id={connector.id} lang={nameLocale}>{connectorName(connector, locale)}</h2>
    <p>{copy.categories[connector.category]} · {release && (compact || purchaseUrl) ? center.states[release.state] : copy.statuses[connector.status]}</p>
    {compact && purpose.length > 0 && <p className="center-card-purpose">{purpose.join(' · ')}</p>}
    <dl className="center-card-summary">
      <dt>{copy.publisher}</dt><dd>{connector.publisher}</dd>
      {!compact && <><dt>{copy.version}</dt><dd>{connector.version}</dd></>}
      {release && <><dt>{center.packageVersion}</dt><dd>{release.package_version}</dd>
        {!compact && !purchaseUrl && <><dt>{center.delivery}</dt><dd>{center.states[release.state]}</dd></>}</>}
      <dt>{copy.license}</dt><dd>{copy.licenses[connector.license.type]}</dd>
      <dt>{copy.compatibility}</dt><dd>{copy.compatibilityResult[compatibility]}</dd>
    </dl>
    {purchaseUrl && <>
      <div className="center-card-actions">
        {connectHref && <Link href={connectHref} prefetch={false}>{extensionEnrollmentCopy[locale].title}</Link>}
        <a href={purchaseUrl} rel="noreferrer">{center.purchase}</a>
      </div>
      <p>{connectHref ? extensionEnrollmentCopy[locale].catalogHelp : center.paidListingHelp}</p>
    </>}
    <details className="center-card-details" open={!compact || undefined}>
      <summary>{locale === 'ru' ? 'Требования и возможности' : 'Requirements and capabilities'}</summary>
    <dl>
      {compact && <><dt>{copy.version}</dt><dd>{connector.version}</dd></>}
      <dt>{copy.countries}</dt><dd>{connector.countries.map(country => countryNames.of(country)).join(', ') || copy.global}</dd>
      <dt>{copy.languages}</dt><dd>{connector.languages.map(language => languageNames.of(language)).join(', ') || '—'}</dd>
      <dt>{copy.compatibility}</dt>
      <dd>Core HTTP API {connector.compatibility.core} · Connector API {connector.compatibility.connector_api}
        <br />{copy.compatibilityResult[compatibility]}</dd>
      <dt>{copy.runtime}</dt><dd>{copy.runtimes[connector.runtime]}</dd>
      <dt>{copy.scope}</dt><dd>{copy.scopes[connector.scope]}</dd>
      {connector.license.provider === 'gitsell' && <><dt>{copy.provider}</dt><dd>GitSell</dd></>}
      <dt>{copy.capabilities}</dt>
      <dd>{connector.capabilities.length === 0 ? copy.none : <ul>
        {connector.capabilities.map(capability => <li key={capability}>
          {capabilityLabels.get(capability)?.[locale] ?? <code>{capability}</code>}
        </li>)}
      </ul>}</dd>
      <dt className="integration-permissions-label">{copy.permissions}</dt>
      <dd>{connector.permissions.length === 0 ? copy.none : <ul>
        {connector.permissions.map(permission => <li key={permission}>
          <code>{permission}</code>{!isKnownPermission(permission) && <> · {copy.unknownPermission}</>}
        </li>)}
      </ul>}</dd>
      {!manageHref && <><dt>{copy.connection}</dt><dd>{copy.connectionWays[connector.runtime]}</dd></>}
    </dl>
    </details>
    {connector.id === 'connector.1c' && release?.state === 'unpublished' && <p>{center.oneCHelp}</p>}
    {hasSetupGuide && <p>{connector.status === 'preview' ? copy.previewSetup : copy.manualSetup}</p>}
    <div className="center-card-actions">
      {manageHref && <Link href={manageHref} prefetch={false}>{copy.manageProfile}</Link>}
      {connector.repository && <a href={connector.repository} rel="noreferrer">{copy.repository}</a>}
    </div>
    {!purchaseUrl && <ListingLinks links={release?.listings} locale={locale} />}
  </article>;
}

function StorefrontExtension({ item, locale, installed, href, studioHref, delivery, connectHref }: {
  item: Storefront; locale: IntegrationLocale; installed?: string; href: string; studioHref?: string; delivery?: DeliverySnapshot; connectHref?: string;
}) {
  const center = extensionCenterCopy[locale];
  const copy = appearanceCopy[locale];
  const availability = storefrontAvailability(item, installed);
  const release = storefrontDelivery(delivery, item);
  return <article className="integration-card center-storefront" aria-labelledby={'center-' + item.id}>
    <StorefrontThumbnail item={item} locale={locale} />
    <h2 id={'center-' + item.id}>{item.name[locale]}</h2>
    <p>{item.publisher} · {copy.kinds[item.kind]}</p>
    <dl className="center-card-summary">
      <dt>{copy.version}</dt><dd>{item.version}</dd>
      <dt>{center.licenseModel}</dt><dd>{center[item.kind === 'standalone' ? 'standalone' : item.distribution]}</dd>
      <dt>{copy.compatibility}</dt><dd>{copy.compatibilityResult[storefrontCompatibility(item, installed)]}</dd>
    </dl>
    <p>{studioHref ? storefrontReviewCopy[locale].studioCatalog : copy.availability[availability]}</p>
    <div className="center-card-actions">
      <Link href={studioHref ?? href + '#storefront-' + item.id} prefetch={false}>
        {studioHref ? storefrontReviewCopy[locale].studioEditor :
          canSelectStorefront(item, installed) ? center.viewStorefront : center.previewStorefront}
      </Link>
      {connectHref && <Link href={connectHref} prefetch={false}>{extensionEnrollmentCopy[locale].title}</Link>}
    </div>
    {connectHref && <p>{extensionEnrollmentCopy[locale].studio}</p>}
    <ListingLinks links={release?.listings} locale={locale} />
  </article>;
}

export default async function IntegrationsPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<IntegrationQuery & { view?: string | string[]; setup?: string | string[]; center?: string | string[] }>;
}) {
  const [{ tenant }, query] = await Promise.all([params, searchParams]);
  const filters = integrationFilters(query);
  const storefrontOnly = query.category === 'storefronts';
  const connected = query.view === 'connected';
  const unified = query.center === '1' || connected || storefrontOnly;
  const { locale } = filters;
  const copy = integrationCopy[locale];
  const center = extensionCenterCopy[locale];
  const session = await (unified ? sellerToken().then(async token => {
    const shop = await checkAccess(tenant, token);
    if (shop.tenant_id !== tenant ||
        (!shop.operations.includes('integrations.manage') && !shop.operations.includes('appearance.read'))) throw new CoreError(403);
    return { shop, token };
  }) : integrationSession(tenant)).catch((error: unknown) => {
    const status = error instanceof CoreError ? error.status : 503;
    const message = status === 401 ? copy.signedOut : status === 403 ? copy.denied
      : status === 404 ? copy.notFound : copy.serviceError;
    return { error: message };
  });
  if ('error' in session) return <main lang={locale}>
    <nav><Link href={sellerLanguagePath('/', locale)}>{copy.shops}</Link></nav>
    <h1>{unified ? center.title : copy.title}</h1>
    <p role="alert">{session.error}</p>
  </main>;

  const { shop, token } = session;
  const setup = shop.role === 'owner' ? requestedSetupStep(query.setup) : undefined;
  const canIntegrate = shop.operations.includes('integrations.manage');
  const canSeeStorefronts = shop.operations.includes('appearance.read');
  const onPrem = isOnPremInstallation();
  const platform = extensionPlatform(shop.extension_compatibility);
  const platformKnown = !!platform.coreApi && !!platform.connectorApi;
  const endpoint = shopApi(tenant);
  const [registry, delivery, statusResponse, configuration, storefronts, currentAppearance, sync] = await Promise.all([
    canIntegrate && !connected ? readLocalRegistry() : undefined,
    !connected ? readLocalDelivery() : undefined,
    canIntegrate ? core<unknown>(endpoint + '/checkout-providers', { token }).catch(() => undefined) : undefined,
    canIntegrate ? Promise.all(checkoutProviderIds.map(id => readProviderProfile(tenant, id, token).catch(() => undefined))) : [],
    canSeeStorefronts && unified ? readStorefrontCatalog(endpoint, token, onPrem) : undefined,
    canSeeStorefronts && connected ? core<AppearanceEditor>(endpoint + '/appearance', { token }).catch(() => undefined) : undefined,
    canIntegrate && connected ? core<{ one_c_configured?: unknown }>(endpoint + '/synchronizations', { token }).catch(() => undefined) : undefined,
  ]);
  const statuses = checkoutProviderStatuses(statusResponse);
  const manageable = configuration.flatMap(profile => profile?.can_manage ? [profile.provider] : []);
  const href = shopHref(tenant);
  const route = href + '/integrations';
  const paramsFor = `lang=${locale}${setup ? '&setup=' + setup : ''}`;
  const appearanceHref = `${href}/appearance?${paramsFor}`;
  const providerHref = (id: string) => `${route}/providers/${id}?${paramsFor}${connected ? '&view=connected' : ''}`;
  const connectHref = (product: string) => isExtensionEnrollmentProduct(product) && canEnrollExtension(shop, product)
    ? `${route}/connect/${encodeURIComponent(product)}?lang=${locale}` : undefined;
  const navigation = <nav>
    <Link href={sellerLanguagePath(href, locale)}>{copy.back}</Link>
    {setup && <a href={sellerLanguagePath(`${href}?step=${setup}#first-steps`, locale)}>{center.setupBack}</a>}
    {canSeeStorefronts && <Link href={appearanceHref} prefetch={false}>{copy.storefronts}</Link>}
    {!unified && <Link href={`${route}?${paramsFor}&center=1`}>{center.title}</Link>}
    {canIntegrate && checkoutAdaptersEnabled() && <Link href={sellerLanguagePath(href + '/checkout-adapters', locale)} prefetch={false}>
      {locale === 'ru' ? 'Оплата, доставка и упаковка' : 'Payments, shipping and packaging'}
    </Link>}
  </nav>;
  const catalogLinks = onPrem && <ExtensionCatalogLinks locale={locale} />;
  const profiles = canIntegrate && <section className="integration-profiles" aria-labelledby="checkout-profile-title">
    <h2 id="checkout-profile-title">{copy.checkoutProfiles}</h2>
    <dl>{checkoutProviderIds.map(id => <div key={id}>
      <dt>{copy.checkoutProviders[id]}</dt><dd>{copy.checkoutStatuses[statuses[id]]}
        {manageable.includes(id) && connected && <> · <Link href={providerHref(id)}>{copy.manageProfile}</Link></>}
      </dd>
    </div>)}</dl>
    <p>{manageable.length > 0 ? copy.checkoutManageInstructions : copy.checkoutInstructions}</p>
  </section>;
  const connectors = registry?.status === 'ready' && !storefrontOnly ? registry.connectors : [];
  const matching = matchingConnectors(connectors, filters)
    .map(connector => ({ connector, compatibility: connectorCompatibility(connector.compatibility, platform) }))
    .filter(({ compatibility }) => !filters.compatibleOnly || compatibility === 'compatible');
  const countries = countryOptions(locale);
  const templates = storefronts?.state === 'ready' ? storefronts.items : [];
  const search = filters.search.normalize('NFKC').toLowerCase();
  const matchingStorefronts = filters.category ? [] : templates.filter(card =>
    (!filters.country || !card.countries.length || card.countries.includes(filters.country)) &&
    (!filters.compatibleOnly || storefrontCompatibility(card, platform.appearance) === 'compatible') &&
    (!search || [card.id, card.publisher, card.name.ru, card.name.en].some(value => value.normalize('NFKC').toLowerCase().includes(search))));
  const hasGlobal = filters.country === 'global' || [...connectors, ...templates].some(card => card.countries.length === 0);
  const published = currentAppearance?.published_version && currentAppearance.published && selectedStorefront(templates, currentAppearance.published);
  const studioEditorHref = shop.role === 'owner' && studioProEnabled() && canSeeStorefronts
    ? sellerLanguagePath(href + '/appearance/studio-pro', locale) : undefined;
  const studioPublication = currentAppearance?.published?.storefront_id === 'studio-pro' && studioEditorHref;
  const active = !studioPublication && published && canSelectStorefront(published, platform.appearance) ? published : undefined;
  const hasConfigured = !!studioPublication || !!active || sync?.one_c_configured === true || checkoutProviderIds.some(id => statuses[id] === 'test');
  const unknown = canIntegrate && (checkoutProviderIds.some(id => statuses[id] === 'unknown') || typeof sync?.one_c_configured !== 'boolean') ||
    canSeeStorefronts && (!currentAppearance || storefronts?.state !== 'ready');

  return <main lang={locale} className="integration-catalog extension-center">
    {navigation}
    <header className="extension-center-title"><h1>{unified ? center.title : copy.title}</h1><p>{shop.name}</p></header>
    {unified && <nav className="extension-center-navigation" aria-label={center.title}>
      <Link href={`${route}?${paramsFor}&center=1`} aria-current={!connected ? 'page' : undefined}>{center.library}</Link>
      <Link href={`${route}?${paramsFor}&view=connected`} aria-current={connected ? 'page' : undefined}>{center.connected}</Link>
    </nav>}
    {(!unified || connected) && profiles}
    {connected ? <>
      <section aria-label={center.connected}>
        <p>{center.connectedIntro}</p>
        {!hasConfigured && !unknown && <p>{center.noConnected}</p>}
        {unknown && <p role="status">{center.unknownStatus}</p>}
        {sync?.one_c_configured === true && <p><strong>1С</strong> · {center.configuredOneC}</p>}
        {active && <p><strong>{active.name[locale]}</strong> · {active.version} · {center.selectedStorefront}</p>}
        {studioPublication && <p><Link href={studioPublication}>{storefrontReviewCopy[locale].studioEditor}</Link></p>}
        {onPrem && !studioPublication && storefronts?.state === 'ready' && currentAppearance?.published?.storefront_id && !active &&
          <p>{center.fallbackStorefront}</p>}
        {canIntegrate && <><p>{center.externalUnknown}</p><a href={href + '#marketplace-imports'}>{center.sync}</a></>}
      </section>
    </> : <>
    <p>{unified ? center.catalogIntro : copy.intro}</p>
    {canIntegrate && registry?.status !== 'ready' && <p role={unified ? 'status' : 'alert'}>
      {registry?.status === 'unsupported' ? copy.unsupported : copy.unavailable}
    </p>}
    {canSeeStorefronts && storefronts && storefronts.state !== 'ready' && <p role="status">{appearanceCopy[locale][storefronts.state]}</p>}
    {!delivery && <p role="status">{center.noSnapshot}</p>}
    {!unified && <>{catalogLinks}<p>{platformKnown ? <>Core HTTP API {platform.coreApi} · Connector API {platform.connectorApi}</> : copy.platformUnknown}</p></>}
    <form action={route} method="get" className="integration-filters">
      {setup && <input type="hidden" name="setup" value={setup} />}
      {unified && <input type="hidden" name="center" value="1" />}
      <label>{unified ? center.search : copy.search}<input name="q" type="search" defaultValue={filters.search} maxLength={120} /></label>
      <label>{copy.country}<select name="country" defaultValue={filters.country}>
        <option value="">{copy.allCountries}</option>
        {hasGlobal && <option value="global">{copy.global}</option>}
        {countries.map(({ code, name }) => <option value={code} key={code}>{name}</option>)}
      </select></label>
      <label>{copy.category}<select name="category" defaultValue={storefrontOnly ? 'storefronts' : filters.category}>
        <option value="">{copy.allCategories}</option>
        {canIntegrate && integrationCategories.map(category => <option value={category} key={category}>{copy.categories[category]}</option>)}
        {canSeeStorefronts && unified && <option value="storefronts">{center.storeCategory}</option>}
      </select></label>
      <label>{copy.language}<select name="lang" defaultValue={locale}>
        <option value="ru" lang="ru">Русский</option>
        <option value="en" lang="en">English</option>
      </select></label>
      <label className="extension-filter-check"><input name="compatible" type="checkbox" value="1"
        defaultChecked={filters.compatibleOnly} />{copy.compatibleOnly}</label>
      <button type="submit">{copy.apply}</button>
      {(filters.search || filters.country || filters.category || storefrontOnly || filters.compatibleOnly) &&
        <Link href={route + '?' + paramsFor + (unified ? '&center=1' : '')} prefetch={false}>{copy.reset}</Link>}
    </form>
    {unified && <details className="center-platform-details"><summary>
      {locale === 'ru' ? 'Версии платформы и каталоги GitSell' : 'Platform versions and GitSell catalogs'}
    </summary>
      <p>{platformKnown ? <>Core HTTP API {platform.coreApi} · Connector API {platform.connectorApi}</> : copy.platformUnknown}
        {platform.appearance && <> · {platform.appearance}</>}</p>
      {catalogLinks}
    </details>}
    {matching.length > 0 || matchingStorefronts.length > 0 ? <div className="integration-cards">
      {matching.map(({ connector, compatibility }) => {
        const provider = manageable.find(id => connector.id === 'connector.' + id);
        const manageHref = provider ? providerHref(provider) : undefined;
        return <ConnectorCard key={connector.id} connector={connector} locale={locale} compatibility={compatibility}
          manageHref={manageHref} connectHref={connectHref(connector.id)} onPrem={onPrem} delivery={delivery} compact={unified} />;
      })}
      {matchingStorefronts.map(item => <StorefrontExtension key={item.id} item={item} locale={locale}
        href={appearanceHref} installed={platform.appearance} delivery={delivery}
        studioHref={item.id === 'studio-pro' ? studioEditorHref : undefined}
        connectHref={isEnrollmentStudio(item) ? connectHref('storefront.studio-pro') : undefined} />)}
    </div> : (registry?.status === 'ready' || storefronts?.state === 'ready') &&
      <p>{!unified && registry?.status === 'ready' && !registry.connectors.length ? copy.empty : copy.noMatches}</p>}
    </>}
  </main>;
}
