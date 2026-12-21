import { connection } from 'next/server';
import { sellerLegalPolicy } from './seller-onboarding-legal';
import { isOnPremInstallation } from './installation-mode';
import { sellerLegalDocumentLinks } from './seller-legal-config';
import { sellerText, type SellerLanguage } from './seller-language';

export async function SellerLegalLinks({ footer = false, language = 'ru' }: { footer?: boolean; language?: SellerLanguage }) {
  await connection();
  if (isOnPremInstallation()) return null;
  const { notices } = sellerLegalPolicy();
  if (!notices) return null;
  const t = sellerText(language);
  const title = t('Документы сервиса 1sell', '1sell service documents');

  const navigation = <nav className="seller-legal" aria-label={title} lang={language}>
    <div className="seller-legal-heading">
      <p>{title}</p>
      <p className="seller-legal-version">{t('Редакция', 'Revision')} {notices.version}</p>
    </div>
    <ul>
      {sellerLegalDocumentLinks(notices.documents, language).map(({ id, label, href }) =>
        <li key={id}><a href={href} rel="noreferrer">{label}</a></li>)}
    </ul>
  </nav>;
  return footer ? <footer className="seller-legal-footer">{navigation}</footer> : navigation;
}
