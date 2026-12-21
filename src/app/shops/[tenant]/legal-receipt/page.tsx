import Link from 'next/link';
import { notFound } from 'next/navigation';
import { checkAccess, sellerToken, shopHref } from '../../../core';
import { sellerLegalDocumentLinks } from '../../../seller-legal-config';
import { readSellerOnboardingLegal } from '../../../seller-onboarding-legal';
import { PrintReceiptButton } from './print-button';
import { sellerLanguage, sellerLanguagePath, sellerText } from '../../../seller-language';

const utcDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'UTC' });

async function loadReceipt(tenant: string) {
  const token = await sellerToken();
  const access = await checkAccess(tenant, token);
  if (access.role !== 'owner' || access.tenant_id !== tenant) return;
  const legal = await readSellerOnboardingLegal(token);
  if (legal?.receipt?.tenant_id === tenant) return legal.receipt;
}

export default async function LegalReceiptPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>; searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { tenant } = await params;
  const language = sellerLanguage((await searchParams).lang);
  const t = sellerText(language);
  const receipt = await loadReceipt(tenant).catch(() => undefined);
  if (!receipt) notFound();

  return <main className="seller-legal-receipt seller-onboarding-legal" lang="ru">
    <nav className="receipt-controls" lang={language}><Link href={sellerLanguagePath(shopHref(tenant), language)}>
      {t('К магазину', 'Back to shop')}</Link></nav>
    <h1>Квитанция подключения магазина</h1>
    <dl>
      <dt>Продавец</dt><dd>{receipt.party}</dd>
      <dt>Адрес магазина при подключении</dt><dd><code>{receipt.hostname}</code></dd>
      <dt>Идентификатор магазина</dt><dd><code>{receipt.tenant_id}</code></dd>
      <dt>Редакция документов</dt><dd>{receipt.version}</dd>
      <dt>Отпечаток SHA-256</dt><dd><code>{receipt.sha256}</code></dd>
      <dt>Время подтверждения</dt><dd><time dateTime={receipt.accepted_at}>{utcDate.format(new Date(receipt.accepted_at))} UTC</time></dd>
    </dl>
    <p>От имени продавца приняты договор и тариф магазина и отдельно дано поручение на обработку персональных данных в указанном объёме.</p>
    <h2>Документы этой редакции</h2>
    <ul className="seller-onboarding-document-links">
      {sellerLegalDocumentLinks(receipt.documents).map(({ id, label, href }) =>
        <li key={id}><a href={href} rel="noreferrer">{label}</a></li>)}
    </ul>
    <PrintReceiptButton />
  </main>;
}
