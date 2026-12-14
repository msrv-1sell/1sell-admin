import Link from 'next/link';
import { core, CoreError, shopApi, shopHref } from '../../../core';
import { checkoutProviderIds, checkoutProviderStatuses } from '../../../integrations/checkout-providers';
import { capabilityLabels, integrationCopy, isKnownPermission } from '../../../integrations/copy';
import { readLocalRegistry } from '../../../integrations/local-registry';
import { integrationSession, readProviderProfile } from '../../../integrations/provider-profile-server';
import {
  connectorName, integrationCategories, integrationFilters,
  matchingConnectors, type Connector, type IntegrationLocale, type IntegrationQuery,
} from '../../../integrations/registry';

function ConnectorCard({ connector, locale, manageHref }: { connector: Connector; locale: IntegrationLocale; manageHref?: string }) {
  const copy = integrationCopy[locale];
  const countryNames = new Intl.DisplayNames(locale, { type: 'region' });
  const languageNames = new Intl.DisplayNames(locale, { type: 'language' });
  const nameLocale = connector.name[locale] ? locale : 'en';
  return <article className="integration-card" aria-labelledby={connector.id}>
    <h2 id={connector.id} lang={nameLocale}>{connectorName(connector, locale)}</h2>
    <p>{copy.categories[connector.category]} · {copy.statuses[connector.status]}</p>
    <dl>
      <dt>{copy.publisher}</dt><dd>{connector.publisher}</dd>
      <dt>{copy.version}</dt><dd>{connector.version}</dd>
      <dt>{copy.countries}</dt><dd>{connector.countries.map(country => countryNames.of(country)).join(', ') || copy.global}</dd>
      <dt>{copy.languages}</dt><dd>{connector.languages.map(language => languageNames.of(language)).join(', ') || '—'}</dd>
      <dt>{copy.compatibility}</dt>
      <dd>Core HTTP API {connector.compatibility.core} · Connector API {connector.compatibility.connector_api}</dd>
      <dt>{copy.runtime}</dt><dd>{copy.runtimes[connector.runtime]}</dd>
      <dt>{copy.scope}</dt><dd>{copy.scopes[connector.scope]}</dd>
      <dt>{copy.license}</dt><dd>{copy.licenses[connector.license.type]}</dd>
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
    {manageHref && <p><Link href={manageHref} prefetch={false}>{copy.manageProfile}</Link></p>}
    {connector.repository && <a href={connector.repository} rel="noreferrer">{copy.repository}</a>}
  </article>;
}

export default async function IntegrationsPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<IntegrationQuery>;
}) {
  const [{ tenant }, query] = await Promise.all([params, searchParams]);
  const filters = integrationFilters(query);
  const { locale } = filters;
  const copy = integrationCopy[locale];
  const session = await integrationSession(tenant).catch((error: unknown) => {
    const status = error instanceof CoreError ? error.status : 503;
    const message = status === 401 ? copy.signedOut : status === 403 ? copy.denied
      : status === 404 ? copy.notFound : copy.serviceError;
    return { error: message };
  });
  if ('error' in session) return <main lang={locale}>
    <nav><Link href="/">{copy.shops}</Link></nav>
    <h1>{copy.title}</h1>
    <p role="alert">{session.error}</p>
  </main>;

  const { shop, token } = session;
  const [registry, statuses, configuration] = await Promise.all([
    readLocalRegistry(),
    core<unknown>(shopApi(tenant) + '/checkout-providers', { token })
      .then(checkoutProviderStatuses, () => checkoutProviderStatuses(undefined)),
    Promise.all(checkoutProviderIds.map(id => readProviderProfile(tenant, id, token).catch(() => undefined))),
  ]);
  const manageable = configuration.flatMap(profile => profile?.can_manage ? [profile.provider] : []);
  const href = shopHref(tenant);
  const route = href + '/integrations';
  const profiles = <section className="integration-profiles" aria-labelledby="checkout-profile-title">
    <h2 id="checkout-profile-title">{copy.checkoutProfiles}</h2>
    <dl>{checkoutProviderIds.map(id => <div key={id}>
      <dt>{copy.checkoutProviders[id]}</dt><dd>{copy.checkoutStatuses[statuses[id]]}</dd>
    </div>)}</dl>
    <p>{manageable.length > 0 ? copy.checkoutManageInstructions : copy.checkoutInstructions}</p>
  </section>;
  if (registry.status !== 'ready') return <main lang={locale}>
    <nav><Link href={href}>{copy.back}</Link></nav>
    <h1>{copy.title}</h1>
    <p role="alert">{registry.status === 'unsupported' ? copy.unsupported : copy.unavailable}</p>
    {profiles}
  </main>;

  const { connectors } = registry;
  const matching = matchingConnectors(connectors, filters);
  const countryNames = new Intl.DisplayNames(locale, { type: 'region' });
  const choices = new Set(connectors.flatMap(connector => connector.countries));
  if (filters.country && filters.country !== 'global') choices.add(filters.country);
  const countries = [...choices].sort((a, b) => (countryNames.of(a) ?? a).localeCompare(countryNames.of(b) ?? b, locale));
  const hasGlobal = filters.country === 'global' || connectors.some(connector => connector.countries.length === 0);

  return <main lang={locale} className="integration-catalog">
    <nav><Link href={href}>{copy.back}</Link></nav>
    <h1>{copy.title}</h1>
    <p>{shop.name}</p>
    {profiles}
    <p>{copy.intro}</p>
    <form action={route} method="get" className="integration-filters">
      <label>{copy.search}<input name="q" type="search" defaultValue={filters.search} maxLength={120} /></label>
      <label>{copy.country}<select name="country" defaultValue={filters.country}>
        <option value="">{copy.allCountries}</option>
        {hasGlobal && <option value="global">{copy.global}</option>}
        {countries.map(country => <option value={country} key={country}>{countryNames.of(country)}</option>)}
      </select></label>
      <label>{copy.category}<select name="category" defaultValue={filters.category}>
        <option value="">{copy.allCategories}</option>
        {integrationCategories.map(category => <option value={category} key={category}>{copy.categories[category]}</option>)}
      </select></label>
      <label>{copy.language}<select name="lang" defaultValue={locale}>
        <option value="ru" lang="ru">Русский</option>
        <option value="en" lang="en">English</option>
      </select></label>
      <button type="submit">{copy.apply}</button>
      {(filters.search || filters.country || filters.category) &&
        <Link href={locale === 'en' ? route + '?lang=en' : route} prefetch={false}>{copy.reset}</Link>}
    </form>
    {matching.length > 0 ? <div className="integration-cards">
      {matching.map(connector => {
        const provider = manageable.find(id => connector.id === 'connector.' + id);
        const manageHref = provider ? `${route}/providers/${provider}?lang=${locale}` : undefined;
        return <ConnectorCard key={connector.id} connector={connector} locale={locale} manageHref={manageHref} />;
      })}
    </div> : <p>{connectors.length > 0 ? copy.noMatches : copy.empty}</p>}
  </main>;
}
