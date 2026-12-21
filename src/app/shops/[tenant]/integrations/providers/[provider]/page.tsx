import Link from 'next/link';
import { CoreError, shopHref } from '../../../../../core';
import { isCheckoutProvider } from '../../../../../integrations/checkout-providers';
import { integrationCopy } from '../../../../../integrations/copy';
import { profileCopy } from '../../../../../integrations/provider-profile-copy';
import { ProviderProfileEditor } from '../../../../../integrations/provider-profile-editor';
import { integrationSession, readProviderProfile } from '../../../../../integrations/provider-profile-server';
import { requestedSetupStep } from '../../../../../shop-workspace-data';

export default async function CheckoutProviderPage({ params, searchParams }: {
  params: Promise<{ tenant: string; provider: string }>;
  searchParams: Promise<{ lang?: string; setup?: string; view?: string }>;
}) {
  const [{ tenant, provider }, query] = await Promise.all([params, searchParams]);
  const locale = query.lang === 'en' ? 'en' : 'ru';
  const common = integrationCopy[locale];
  const copy = profileCopy[locale];
  const setup = requestedSetupStep(query.setup);
  const back = shopHref(tenant) + '/integrations?lang=' + locale +
    (query.view === 'connected' ? '&view=connected' : '') + (setup ? `&setup=${setup}` : '');
  if (!isCheckoutProvider(provider)) return <main lang={locale}>
    <nav><Link href={back}>{copy.back}</Link></nav><h1>{common.title}</h1><p role="alert">{copy.unavailable}</p>
  </main>;
  const result = await integrationSession(tenant).then(async ({ shop, token }) => ({
    shop, profile: await readProviderProfile(tenant, provider, token),
  })).catch((error: unknown) => {
    const status = error instanceof CoreError ? error.status : 503;
    return { error: status === 401 ? common.signedOut : status === 403 ? common.denied
      : status === 404 ? copy.unsupported : common.serviceError };
  });
  return <main className="provider-profile-page" lang={locale}>
    <nav><Link href={back}>{copy.back}</Link>
      {setup && !('error' in result) && result.shop.role === 'owner' &&
        <a href={`${shopHref(tenant)}?step=${setup}#first-steps`}>{locale === 'en' ? 'Back to setup' : 'Вернуться в мастер'}</a>}
    </nav>
    <h1>{common.checkoutProviders[provider]}</h1>
    {'error' in result ? <p role="alert">{result.error}</p> : <>
      <p>{result.shop.name}</p>
      <ProviderProfileEditor key={tenant + '/' + provider} initial={result.profile}
        endpoint={shopHref(tenant) + '/integrations/providers/' + provider + '/profile'} locale={locale}
        canReadCatalog={result.shop.operations.includes('catalog.read')} />
    </>}
  </main>;
}
