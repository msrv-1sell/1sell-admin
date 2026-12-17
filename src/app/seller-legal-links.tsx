import { connection } from 'next/server';
import { sellerLegalPolicy } from './seller-onboarding-legal';
import { isOnPremInstallation } from './installation-mode';

export async function SellerLegalLinks({ footer = false }: { footer?: boolean }) {
  await connection();
  if (isOnPremInstallation()) return null;
  const { notices } = sellerLegalPolicy();
  if (!notices) return null;

  const navigation = <nav className="seller-legal" aria-label="Документы сервиса 1sell">
    <div className="seller-legal-heading">
      <p>Документы сервиса 1sell</p>
      <p className="seller-legal-version">Редакция {notices.version}</p>
    </div>
    <ul>
      {notices.links.map(({ id, label, href }) => <li key={id}><a href={href} rel="noreferrer">{label}</a></li>)}
    </ul>
  </nav>;
  return footer ? <footer className="seller-legal-footer">{navigation}</footer> : navigation;
}
