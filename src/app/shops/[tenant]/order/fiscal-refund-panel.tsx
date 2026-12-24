'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fiscalRefundCopy, fiscalRefundReasonCopy } from '../../../fiscal-refund-copy';
import { fiscalRefundErrorCode, formatRefundAmount, maxRefundQuantityLength, projectFiscalRefund, projectFiscalRefundState, refundDraft,
  refundQuantityUnits, type FiscalRefundErrorCode, type FiscalRefundState, type RefundLine, type RefundSelection } from '../../../fiscal-refund-data';
import type { SellerLanguage } from '../../../seller-language';

type Intent = { key: string; fingerprint: string; selection: RefundSelection; amount: string; refundId?: string };
const definitiveDenial = [401, 403, 404];

function displayQuantity(quantity: string, locale: SellerLanguage) {
  const cleaned = quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
  return locale === 'ru' ? cleaned.replace('.', ',') : cleaned;
}

export function FiscalRefundPanel({ endpoint, initial, locale, canWrite }: {
  endpoint: string;
  initial: FiscalRefundState;
  locale: SellerLanguage;
  canWrite: boolean;
}) {
  const copy = fiscalRefundCopy[locale];
  const reasons: Partial<Record<FiscalRefundErrorCode, string>> = fiscalRefundReasonCopy[locale];
  const router = useRouter();
  const [state, setState] = useState<FiscalRefundState | null>(initial);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Intent | null>(null);
  const [uncertain, setUncertain] = useState<Intent | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const requestInFlight = useRef(false);
  const unresolved = useRef(new Map<string, Intent>());
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const editFocus = useRef(false);
  const draft = state ? refundDraft(state.payment_id, state.lines, selection) : null;

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
    else if (editFocus.current) {
      reviewButton.current?.focus();
      editFocus.current = false;
    }
  }, [review]);

  function updateSelection(line: RefundLine, next: string | null) {
    setReview(null);
    setSelection(previous => {
      const updated = { ...previous };
      if (next === null) delete updated[line.line_id];
      else updated[line.line_id] = next;
      return updated;
    });
  }

  function beginReview() {
    if (!canWrite || !draft || !state?.can_create || requestInFlight.current) return;
    const fingerprint = JSON.stringify(draft.selection);
    setReview(unresolved.current.get(fingerprint) ?? { ...draft, fingerprint, key: crypto.randomUUID() });
    setMessage('');
  }

  function clearPrivateState(message: string) {
    setState(null);
    setReview(null);
    setSelection({});
    setUncertain(null);
    unresolved.current.clear();
    setMessage(message);
  }

  async function loadStatus() {
    try {
      const response = await fetch(endpoint, { cache: 'no-store', redirect: 'error' });
      if (definitiveDenial.includes(response.status)) {
        clearPrivateState(copy.denied);
        return;
      }
      if (!response.ok) throw new Error();
      const next = projectFiscalRefundState(await response.json(), canWrite);
      if (!next) throw new Error();
      if (next.payment_id !== initial.payment_id) {
        clearPrivateState(copy.changed);
        return;
      }
      setState(next);
      for (const [fingerprint, pending] of unresolved.current) {
        if (pending.refundId && next.refunds.some(refund => refund.id === pending.refundId &&
            (refund.status === 'succeeded' || refund.status === 'failed'))) unresolved.current.delete(fingerprint);
      }
      setUncertain(previous => previous && unresolved.current.has(previous.fingerprint) ? previous : null);
    } catch {
      setState(previous => previous && { ...previous, can_create: false });
      setMessage(copy.refreshFailed);
    }
  }

  async function refresh() {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setReview(null);
    setMessage('');
    try {
      await loadStatus();
      router.refresh();
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  async function submit(intent: Intent) {
    if (!canWrite || requestInFlight.current || !state || intent.selection.payment_id !== state.payment_id) return;
    requestInFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet', 'Idempotency-Key': intent.key },
        body: JSON.stringify(intent.selection),
      });
      if (definitiveDenial.includes(response.status)) {
        clearPrivateState(copy.denied);
        return;
      }
      const body = await response.json().catch(() => undefined);
      const code = fiscalRefundErrorCode(body?.code);
      if (response.status === 503 && code === 'fiscal_refund_provider_unavailable') {
        setReview(null);
        setMessage(reasons[code] ?? '');
        await loadStatus();
        return;
      }
      if (response.status >= 500 || response.status === 408 || response.status === 429) throw new Error();
      if (!response.ok) {
        unresolved.current.delete(intent.fingerprint);
        setUncertain(previous => previous?.key === intent.key ? null : previous);
        setReview(null);
        setMessage((code && reasons[code]) || copy.conflict);
        await loadStatus();
        return;
      }
      const result = projectFiscalRefund(body);
      if (!result || result.payment_id !== state.payment_id || result.currency !== state.currency ||
          (response.status !== 201 && response.status !== 202)) throw new Error();
      setState({ ...state, can_create: false, refunds: [result, ...state.refunds.filter(item => item.id !== result.id)] });
      if (response.status === 202) {
        const pending = { ...intent, refundId: result.id };
        unresolved.current.set(intent.fingerprint, pending);
        setUncertain(pending);
      } else {
        unresolved.current.delete(intent.fingerprint);
        setUncertain(previous => previous?.key === intent.key ? null : previous);
        setMessage(copy.saved);
      }
      setReview(null);
      setSelection({});
      await loadStatus();
      router.refresh();
    } catch {
      unresolved.current.set(intent.fingerprint, intent);
      setUncertain(intent);
      setReview(null);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  const money = (value: string, currency: string) => formatRefundAmount(value, currency, locale === 'ru' ? 'ru-RU' : 'en-GB');
  const label = (line: RefundLine) => line.kind === 'delivery' ? copy.delivery : line.description;
  const invalid = Object.keys(selection).length > 0 && !draft;
  const currency = state?.currency;
  return <section className="fiscal-refunds" aria-labelledby="fiscal-refunds-title" lang={locale}>
    <h2 id="fiscal-refunds-title">{copy.title}</h2>
    {state && <>
      {canWrite && state.can_create && currency ? <>
        <fieldset className="fiscal-refund-lines" disabled={busy}>
          <legend>{copy.select}</legend>
          {state.lines.map((line, index) => {
            const checked = Object.hasOwn(selection, line.line_id);
            const available = refundQuantityUnits(line.available_quantity) ?? 0n;
            const quantityId = 'fiscal-refund-quantity-' + index;
            return <div key={line.line_id} className="fiscal-refund-line">
              <label className="fiscal-refund-choice">
                <input type="checkbox" checked={checked} disabled={available === 0n && !checked}
                  onChange={event => updateSelection(line, event.currentTarget.checked ? (available < 1000n ? line.available_quantity : '1') : null)} />
                <span><strong>{label(line)}</strong>
                  <span>{copy.available} {displayQuantity(line.available_quantity, locale)} · {money(line.unit_amount, currency)} {copy.unit}</span>
                </span>
              </label>
              {checked && line.kind !== 'delivery' && <label className="fiscal-refund-quantity" htmlFor={quantityId}>
                <span>{copy.quantity}<span className="visually-hidden"> — {label(line)}</span></span>
                <input id={quantityId} inputMode="decimal" maxLength={maxRefundQuantityLength}
                  value={selection[line.line_id]} onChange={event => updateSelection(line, event.currentTarget.value)} />
              </label>}
            </div>;
          })}
        </fieldset>
        {invalid && <p role="status">{copy.invalid}</p>}
        {draft && !review && <p className="fiscal-refund-total">{copy.total} <strong>{money(draft.amount, currency)}</strong></p>}
        {!review && <button type="button" className="shop-secondary" ref={reviewButton} disabled={!draft || busy}
          onClick={beginReview}>{copy.review}</button>}
        {review && <div className="fiscal-refund-review" aria-labelledby="fiscal-refund-review">
          <h3 id="fiscal-refund-review" ref={reviewHeading} tabIndex={-1}>{copy.reviewTitle}</h3>
          <ul>{review.selection.lines.map(selected => {
            const line = state.lines.find(item => item.line_id === selected.line_id);
            return <li key={selected.line_id}>{line ? label(line) : selected.line_id} · {displayQuantity(selected.quantity, locale)}</li>;
          })}</ul>
          <p>{copy.total} <strong>{money(review.amount, currency)}</strong></p>
          <p>{copy.reviewNote}</p>
          <div className="shop-actions">
            <button type="button" className="fiscal-refund-submit" disabled={busy} onClick={() => void submit(review)}>{copy.confirm}</button>
            <button type="button" className="shop-secondary" disabled={busy}
              onClick={() => { editFocus.current = true; setReview(null); }}>{copy.edit}</button>
          </div>
        </div>}
      </> : <p>{canWrite ? (state.block_reason && reasons[state.block_reason]) || copy.blocked : copy.readOnly}</p>}
      {canWrite && uncertain && <p role="status">{copy.uncertain}</p>}
      <p className="shop-actions">
        <button type="button" className="shop-secondary" disabled={busy} onClick={() => void refresh()}>{copy.refresh}</button>
        {canWrite && uncertain && <button type="button" className="shop-secondary" disabled={busy} onClick={() => void submit(uncertain)}>{copy.retry}</button>}
      </p>
      {state.refunds.length > 0 && <>
        <h3>{copy.history}</h3>
        <ul className="fiscal-refund-history">{state.refunds.map(refund => <li key={refund.id}>
          <strong>{money(refund.amount, refund.currency)}</strong>
          <dl>
            <div><dt>{copy.money}</dt><dd>{copy.funds[refund.status]}</dd></div>
            <div><dt>{copy.receipt}</dt><dd>{copy.registration[refund.receipt_registration ?? 'unknown']}</dd></div>
          </dl>
        </li>)}</ul>
      </>}
    </>}
    <p role="status" className="fiscal-refund-message">{message}</p>
  </section>;
}
