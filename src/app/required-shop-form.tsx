'use client';

import { useActionState, useState } from 'react';
import { createShop, requestShopCode } from './actions';
import { sellerLegalDocumentLinks } from './seller-legal-config';
import { legalChanged, legalUnavailable, sameLegalSnapshot, type LegalManifest } from './seller-onboarding-legal-data';
import { sellerLanguagePath, sellerText, type SellerLanguage } from './seller-language';

export function RequiredShopForm({ manifest, language }: { manifest?: LegalManifest; language: SellerLanguage }) {
  const t = sellerText(language);
  const [codeResult, sendCode, sending] = useActionState(requestShopCode, { message: '' });
  const [createResult, create, creating] = useActionState(createShop, { message: '' });
  const [offer, setOffer] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [name, setName] = useState('');
  const [resetRequired, setResetRequired] = useState(false);
  const [presented] = useState(() => manifest && {
    version: manifest.version, sha256: manifest.sha256, slug: manifest.slug, hostname: manifest.hostname,
  });
  const changed = presented && (!manifest || !sameLegalSnapshot(presented, manifest));
  const refusal = createResult.legalReload ? createResult.message : codeResult.legalReload ? codeResult.message : undefined;
  if ((changed || refusal) && !resetRequired) {
    setResetRequired(true);
    setOffer(false);
    setProcessing(false);
  }
  if (changed || refusal || resetRequired) {
    return <>
      <p role="alert">{refusal ?? t(legalChanged, 'The onboarding terms have changed. Reload the current terms to continue.')}</p>
      <a href={sellerLanguagePath('/', language)}>{t('Загрузить актуальные условия', 'Reload the current terms')}</a>
    </>;
  }
  if (!manifest || !presented) return <p role="status">{t(legalUnavailable, 'Shop onboarding is currently unavailable. Contact the operator.')}</p>;

  const snapshot = <>
    <input type="hidden" name="display_language" value={language} />
    <input type="hidden" name="legal_version" value={manifest.version} />
    <input type="hidden" name="legal_sha256" value={manifest.sha256} />
    <input type="hidden" name="legal_hostname" value={manifest.hostname} />
    <input type="hidden" name="slug" value={manifest.slug} />
    <input type="hidden" name="accept_offer" value={String(offer)} />
    <input type="hidden" name="accept_processing" value={String(processing)} />
  </>;
  const busy = sending || creating;
  const confirmed = offer && processing;
  return <div className="seller-onboarding-legal">
    <dl>
      <dt>{t('Продавец', 'Seller')}</dt><dd>{manifest.party}</dd>
      <dt>{t('Адрес магазина', 'Shop address')}</dt><dd><code>{manifest.hostname}</code></dd>
      <dt>{t('Тариф', 'Plan')}</dt><dd>{t('Free · 0 ₽', 'Free · 0 RUB')}</dd>
      <dt>{t('Редакция документов', 'Document revision')}</dt><dd>{manifest.version}</dd>
      <dt>{t('Отпечаток SHA-256', 'SHA-256 fingerprint')}</dt><dd><code>{manifest.sha256}</code></dd>
    </dl>
    <ul className="seller-onboarding-document-links" aria-label={t('Документы для подключения', 'Onboarding documents')}>
      {sellerLegalDocumentLinks(manifest.documents, language).map(({ id, label, href }) =>
        <li key={id}><a href={href} target="_blank" rel="noopener noreferrer">{id === 'tariffs' ? t('Квоты по предложению Free', 'Free plan quotas') : label}</a></li>)}
    </ul>
    <p>{t('Порядок ограничения ответственности описан в', 'The liability limits are described in the')}{' '}
      <a href={manifest.documents.offer} target="_blank" rel="noopener noreferrer">{t('оферте SaaS', 'SaaS offer')}</a>.
      {' '}{t('До подтверждения вы можете', 'Before confirming, you can')}{' '}
      <a href="#seller-service-rights">{t('предложить оператору другие условия', 'propose different terms to the operator')}</a>.</p>
    <p>{t('Код подтверждает действие для этой редакции. При смене условий понадобится новый код.',
      'The code confirms the action for this document revision. If the terms change, request a new code.')}</p>
    <fieldset className="seller-onboarding-confirmations" disabled={busy}>
      <legend>{t('Два подтверждения подключения', 'Two confirmations for onboarding')}</legend>
      <label><input type="checkbox" checked={offer} onChange={event => setOffer(event.target.checked)} />
        <span>{language === 'en' && <>I accept the agreement and plan for the selected shop on behalf of the seller.<br /></>}
          <span lang="ru">Принимаю договор и тариф выбранного магазина от имени продавца</span></span></label>
      <label><input type="checkbox" checked={processing} onChange={event => setProcessing(event.target.checked)} />
        <span>{language === 'en' && <>On behalf of the seller, I give instructions to process personal data within the stated scope.<br /></>}
          <span lang="ru">Даю поручение на обработку персональных данных в указанном объёме от имени продавца</span></span></label>
    </fieldset>
    <form action={sendCode}>
      {snapshot}
      <button type="submit" disabled={busy || !confirmed}>{t('Получить код для создания магазина', 'Request a shop creation code')}</button>
      <p role="status">{codeResult.message}</p>
    </form>
    <form action={create} aria-label={t('Подключение магазина', 'Shop onboarding')}>
      {snapshot}
      <fieldset disabled={busy}>
        <label>{t('Название магазина', 'Shop name')} <input name="name" required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>{t('Шестизначный код для создания магазина', 'Six-digit shop creation code')} <input name="code" required inputMode="numeric"
          pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>
        <button type="submit" disabled={!confirmed}>{t('Создать магазин', 'Create shop')}</button>
      </fieldset>
      <p role="status">{createResult.message}</p>
    </form>
  </div>;
}
