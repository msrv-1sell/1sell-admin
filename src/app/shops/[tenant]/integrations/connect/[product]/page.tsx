import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CoreError, shopHref } from '../../../../../core';
import { extensionEnrollmentCopy } from '../../../../../integrations/extension-enrollment-copy';
import { extensionEnrollmentProducts, isExtensionEnrollmentProduct } from '../../../../../integrations/extension-enrollment';
import { enrollmentProductEnabled, enrollmentSession } from '../../../../../integrations/extension-enrollment-server';
import { EnrollmentPanel } from './enrollment-panel';

export default async function ExtensionEnrollmentPage({ params, searchParams }: {
  params: Promise<{ tenant: string; product: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const [{ tenant, product }, query] = await Promise.all([params, searchParams]);
  if (!isExtensionEnrollmentProduct(product) || !enrollmentProductEnabled(product)) notFound();
  const locale = query.lang === 'en' ? 'en' : 'ru';
  const copy = extensionEnrollmentCopy[locale];
  const info = extensionEnrollmentProducts[product];
  const result = await enrollmentSession(tenant, product).catch((error: unknown) => ({
    error: error instanceof CoreError && error.status === 401 ? copy.signedOut :
      error instanceof CoreError && error.status === 403 ? copy.denied : copy.unavailable,
  }));
  const base = shopHref(tenant) + '/integrations';
  return <main className="extension-enrollment-page" lang={locale}>
    <nav><Link className="shop-secondary" href={`${base}?center=1&lang=${locale}`} prefetch={false}>{copy.back}</Link></nav>
    <h1>{copy.pageTitle}</h1>
    {'error' in result ? <p role="alert">{result.error}</p> : <>
      <h2>{info[locale]}</h2>
      <p>{result.shop.name}</p>
      {product === 'storefront.studio-pro' && <p>{copy.studio}</p>}
      <EnrollmentPanel key={`${tenant}/${product}/${locale}`} locale={locale}
        storefront={product === 'storefront.studio-pro'}
        endpoint={`${base}/connect/${encodeURIComponent(product)}/request`} />
    </>}
  </main>;
}
