'use client';

import { useActionState, useState } from 'react';
import { createShop, requestShopCode } from './actions';
import { sellerLegalDocumentLinks } from './seller-legal-config';
import { legalChanged, legalUnavailable, sameLegalSnapshot, type LegalManifest } from './seller-onboarding-legal-data';

export function RequiredShopForm({ manifest }: { manifest?: LegalManifest }) {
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
      <p role="alert">{refusal ?? legalChanged}</p>
      <a href="/">Загрузить актуальные условия</a>
    </>;
  }
  if (!manifest || !presented) return <p role="status">{legalUnavailable}</p>;

  const snapshot = <>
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
      <dt>Продавец</dt><dd>{manifest.party}</dd>
      <dt>Адрес магазина</dt><dd><code>{manifest.hostname}</code></dd>
      <dt>Тариф</dt><dd>Free · 0 ₽</dd>
      <dt>Редакция документов</dt><dd>{manifest.version}</dd>
      <dt>Отпечаток SHA-256</dt><dd><code>{manifest.sha256}</code></dd>
    </dl>
    <ul className="seller-onboarding-document-links" aria-label="Документы для подключения">
      {sellerLegalDocumentLinks(manifest.documents).map(({ id, label, href }) =>
        <li key={id}><a href={href} target="_blank" rel="noopener noreferrer">{id === 'tariffs' ? 'Квоты по предложению Free' : label}</a></li>)}
    </ul>
    <p>Порядок ограничения ответственности описан в <a href={manifest.documents.offer} target="_blank"
      rel="noopener noreferrer">оферте SaaS</a>. До подтверждения вы можете <a href="#seller-service-rights">предложить оператору другие условия</a>.</p>
    <p>Код подтверждает действие для этой редакции. При смене условий понадобится новый код.</p>
    <fieldset className="seller-onboarding-confirmations" disabled={busy}>
      <legend>Два подтверждения подключения</legend>
      <label><input type="checkbox" checked={offer} onChange={event => setOffer(event.target.checked)} />
        Принимаю договор и тариф выбранного магазина от имени продавца</label>
      <label><input type="checkbox" checked={processing} onChange={event => setProcessing(event.target.checked)} />
        Даю поручение на обработку персональных данных в указанном объёме от имени продавца</label>
    </fieldset>
    <form action={sendCode}>
      {snapshot}
      <button type="submit" disabled={busy || !confirmed}>Получить код для создания магазина</button>
      <p role="status">{codeResult.message}</p>
    </form>
    <form action={create} aria-label="Подключение магазина">
      {snapshot}
      <fieldset disabled={busy}>
        <label>Название магазина <input name="name" required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Шестизначный код для создания магазина <input name="code" required inputMode="numeric"
          pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" /></label>
        <button type="submit" disabled={!confirmed}>Создать магазин</button>
      </fieldset>
      <p role="status">{createResult.message}</p>
    </form>
  </div>;
}
