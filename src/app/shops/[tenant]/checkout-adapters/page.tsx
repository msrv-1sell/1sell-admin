import Link from 'next/link';
import { CoreError, shopHref } from '../../../core';
import { AdapterProfilesEditor, PackagingEditor } from '../../../integrations/checkout-adapter-form';
import { adapterAccess, readAdapters, readPackaging } from '../../../integrations/checkout-adapter-server';
import { sellerLanguage, sellerLanguagePath, sellerText } from '../../../seller-language';

export default async function CheckoutAdaptersPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { tenant } = await params;
  const lang = sellerLanguage((await searchParams).lang);
  const t = sellerText(lang);
  const href = shopHref(tenant);
  const settings = href + '/checkout-adapters/settings?target=';
  const state = await adapterAccess(tenant, 'integrations.manage').then(async ({ token, shop }) => {
    const adapters = await readAdapters(tenant, token);
    const packaging = await readPackaging(tenant, token).catch(() => undefined);
    return { adapters, packaging, shop };
  }).catch((error: unknown) => ({ status: error instanceof CoreError ? error.status : 502 }));

  return <main className="provider-profile-page" lang={lang}>
    <nav><Link href={sellerLanguagePath(href + '/integrations?view=connected', lang)}>{t('К интеграциям', 'Back to integrations')}</Link></nav>
    <h1>{t('Оплата, доставка и упаковка', 'Payments, shipping and packaging')}</h1>
    {'status' in state ? <p role="alert">{state.status === 401 || state.status === 403
      ? t('Доступ к настройкам закрыт.', 'Access to these settings is restricted.')
      : t('Настройки адаптеров недоступны.', 'Adapter settings are unavailable.')}</p> : <>
      <p>{state.shop.name}</p>
      <AdapterProfilesEditor initial={state.adapters} endpoint={settings + 'profiles'} lang={lang} />
      {state.packaging ? <PackagingEditor initial={state.packaging} endpoint={settings + 'packaging'} lang={lang} />
        : <p role="status">{t('Настройки упаковки недоступны.', 'Packaging settings are unavailable.')}</p>}
    </>}
  </main>;
}
