'use client';

import { useActionState, useState } from 'react';
import { requestAiPackInvoice } from './actions';
import { numberLabel, type AiPackOffer } from './hosting-data';
import { sellerText, type SellerLanguage } from './seller-language';

function InvoiceAttempt({ tenant, offer, requestId, onNewInvoice, language }: {
  tenant: string; offer: AiPackOffer; requestId: string; onNewInvoice: () => void; language: SellerLanguage;
}) {
  const [result, dispatch, pending] = useActionState(
    () => requestAiPackInvoice(tenant, offer, requestId, language), { message: '', issued: false },
  );
  const t = sellerText(language);
  const pack = `${numberLabel(BigInt(offer.tokens), language)} ${t('токенов', 'tokens')}`;
  return <form action={dispatch}>
    {result.issued
      ? <button type="button" className="hosting-secondary" onClick={onNewInvoice}
        aria-label={t(`Подготовить ещё один счёт на ${pack}`, `Prepare another invoice for ${pack}`)}>
        {t('Подготовить ещё один счёт', 'Prepare another invoice')}</button>
      : <button type="submit" className="hosting-primary" disabled={pending}
        aria-label={t(`Выставить счёт на ${pack}`, `Issue an invoice for ${pack}`)}>
        {pending ? t('Выставляем счёт…', 'Issuing invoice…') : t('Выставить счёт', 'Issue invoice')}</button>}
    <p className="hosting-invoice-feedback" role="status">{result.message}</p>
  </form>;
}

export function AiPackInvoiceForm({ tenant, offer, initialRequestId, language }: {
  tenant: string; offer: AiPackOffer; initialRequestId: string; language: SellerLanguage;
}) {
  const [requestId, setRequestId] = useState(initialRequestId);
  return <InvoiceAttempt key={requestId} tenant={tenant} offer={offer} requestId={requestId} language={language}
    onNewInvoice={() => setRequestId(crypto.randomUUID())} />;
}
