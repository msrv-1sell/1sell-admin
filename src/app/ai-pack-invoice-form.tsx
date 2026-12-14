'use client';

import { useActionState, useState } from 'react';
import { requestAiPackInvoice } from './actions';
import { numberLabel, type AiPackOffer } from './hosting-data';

function InvoiceAttempt({ tenant, offer, requestId, onNewInvoice }: {
  tenant: string; offer: AiPackOffer; requestId: string; onNewInvoice: () => void;
}) {
  const [result, dispatch, pending] = useActionState(
    () => requestAiPackInvoice(tenant, offer, requestId), { message: '', issued: false },
  );
  const pack = `${numberLabel(BigInt(offer.tokens))} токенов`;
  return <form action={dispatch}>
    {result.issued
      ? <button type="button" className="hosting-secondary" onClick={onNewInvoice}
        aria-label={`Подготовить ещё один счёт на ${pack}`}>Подготовить ещё один счёт</button>
      : <button type="submit" className="hosting-primary" disabled={pending}
        aria-label={`Выставить счёт на ${pack}`}>{pending ? 'Выставляем счёт…' : 'Выставить счёт'}</button>}
    <p className="hosting-invoice-feedback" role="status">{result.message}</p>
  </form>;
}

export function AiPackInvoiceForm({ tenant, offer, initialRequestId }: { tenant: string; offer: AiPackOffer; initialRequestId: string }) {
  const [requestId, setRequestId] = useState(initialRequestId);
  return <InvoiceAttempt key={requestId} tenant={tenant} offer={offer} requestId={requestId}
    onNewInvoice={() => setRequestId(crypto.randomUUID())} />;
}
