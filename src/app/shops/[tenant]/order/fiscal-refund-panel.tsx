'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fiscalRefundCopy, fiscalRefundReasonCopy } from '../../../fiscal-refund-copy';
import { fiscalRefundErrorCode, formatRefundAmount, maxRefundQuantityLength, projectFiscalRefund, projectFiscalRefundState, refundDraft,
  refundQuantityUnits, type FiscalRefundErrorCode, type FiscalRefundState, type RefundLine, type RefundSelection } from '../../../fiscal-refund-data';
import { fiscalRefundRetryWindow, readRefundRecovery, removeRefundRecovery, saveRefundRecovery,
  type RefundRecovery } from '../../../fiscal-refund-recovery';
import type { SellerLanguage } from '../../../seller-language';

type Review = { selection: RefundSelection; amount: string };
const definitiveDenial = [401, 403, 404];

function displayQuantity(quantity: string, locale: SellerLanguage) {
  const cleaned = quantity.includes('.') ? quantity.replace(/0+$/, '').replace(/\.$/, '') : quantity;
  return locale === 'ru' ? cleaned.replace('.', ',') : cleaned;
}

function resolved(intent: RefundRecovery, state: FiscalRefundState) {
  return !!intent.refundId && state.refunds.some(refund => refund.id === intent.refundId &&
    (refund.status === 'succeeded' || refund.status === 'failed'));
}

export function FiscalRefundPanel({ endpoint, initial, locale, recoveryScope }: {
  endpoint: string;
  initial: FiscalRefundState;
  locale: SellerLanguage;
  recoveryScope: string | null;
}) {
  const canWrite = recoveryScope !== null;
  const copy = fiscalRefundCopy[locale];
  const reasons: Partial<Record<FiscalRefundErrorCode, string>> = fiscalRefundReasonCopy[locale];
  const router = useRouter();
  const [state, setState] = useState<FiscalRefundState | null>(initial);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Review | null>(null);
  const [uncertain, setUncertain] = useState<RefundRecovery | null>(null);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [retryExpired, setRetryExpired] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const requestInFlight = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const editFocus = useRef(false);
  const draft = state ? refundDraft(state.payment_id, state.lines, selection) : null;

  useEffect(() => {
    const saved = readRefundRecovery(recoveryScope, initial.payment_id);
    if (saved && resolved(saved, initial)) {
      if (recoveryScope) removeRefundRecovery(recoveryScope, saved.key);
      setUncertain(null);
    } else {
      setUncertain(saved);
      setRetryExpired(saved ? saved.expiresAt <= Date.now() : false);
    }
    setRecoveryReady(true);
  }, [recoveryScope, initial]);

  useEffect(() => {
    if (!uncertain) return;
    const timeout = window.setTimeout(() => setRetryExpired(true), Math.max(0, uncertain.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [uncertain]);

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
    if (!canWrite || !recoveryReady || uncertain || !draft || !state?.can_create || requestInFlight.current) return;
    setReview(draft);
    setMessage('');
  }

  function clearPrivateState(message: string, key?: string) {
    setState(null);
    setReview(null);
    setSelection({});
    setUncertain(null);
    if (recoveryScope) removeRefundRecovery(recoveryScope, key);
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
      const saved = recoveryScope ? readRefundRecovery(recoveryScope, initial.payment_id, false) : null;
      if (saved && resolved(saved, next) && recoveryScope) {
        removeRefundRecovery(recoveryScope, saved.key);
        setUncertain(null);
      }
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

  function markUncertain(intent: RefundRecovery) {
    setUncertain(intent);
    setRetryExpired(intent.expiresAt <= Date.now());
    setReview(null);
  }

  async function submit(intent: RefundRecovery, retry: boolean) {
    if (!recoveryScope || !recoveryReady || requestInFlight.current || !state ||
        intent.selection.payment_id !== state.payment_id) return;
    if (intent.expiresAt <= Date.now()) {
      setRetryExpired(true);
      return;
    }
    const saved = readRefundRecovery(recoveryScope, state.payment_id, false);
    if (saved && saved.key !== intent.key) {
      markUncertain(saved);
      return;
    }
    if (!saveRefundRecovery(recoveryScope, intent)) {
      setMessage(copy.storage);
      return;
    }
    requestInFlight.current = true;
    setBusy(true);
    setMessage('');
    setReview(null);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet', 'Idempotency-Key': intent.key },
        body: JSON.stringify(intent.selection),
      });
      if (definitiveDenial.includes(response.status)) {
        clearPrivateState(copy.denied, intent.key);
        return;
      }
      const body = await response.json().catch(() => undefined);
      const code = fiscalRefundErrorCode(body?.code);
      if (response.status === 503 && code === 'fiscal_refund_provider_unavailable') {
        if (!retry) removeRefundRecovery(recoveryScope, intent.key);
        setMessage(reasons[code] ?? '');
        await loadStatus();
        return;
      }
      if (response.status >= 500 || response.status === 408 || response.status === 429) throw new Error();
      if (!response.ok) {
        removeRefundRecovery(recoveryScope, intent.key);
        setUncertain(null);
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
        if (readRefundRecovery(recoveryScope, state.payment_id, false)?.key === intent.key) saveRefundRecovery(recoveryScope, pending);
        markUncertain(pending);
      } else {
        removeRefundRecovery(recoveryScope, intent.key);
        setUncertain(null);
        setMessage(copy.saved);
      }
      setSelection({});
      await loadStatus();
      router.refresh();
    } catch {
      markUncertain(intent);
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  function confirm() {
    if (!review || uncertain) return;
    void submit({ selection: review.selection, key: crypto.randomUUID(), expiresAt: Date.now() + fiscalRefundRetryWindow }, false);
  }

  const money = (value: string, currency: string) => formatRefundAmount(value, currency, locale === 'ru' ? 'ru-RU' : 'en-GB');
  const label = (line: RefundLine) => line.kind === 'delivery' ? copy.delivery : line.description;
  const invalid = Object.keys(selection).length > 0 && !draft;
  const currency = state?.currency;
  return <section className="fiscal-refunds" aria-labelledby="fiscal-refunds-title" lang={locale}>
    <h2 id="fiscal-refunds-title">{copy.title}</h2>
    {state && <>
      {canWrite && state.can_create && currency && !uncertain ? <>
        <fieldset className="fiscal-refund-lines" disabled={busy || !recoveryReady}>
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
        {!review && <button type="button" className="shop-secondary" ref={reviewButton} disabled={!draft || busy || !recoveryReady}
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
            <button type="button" className="fiscal-refund-submit" disabled={busy} onClick={confirm}>{copy.confirm}</button>
            <button type="button" className="shop-secondary" disabled={busy}
              onClick={() => { editFocus.current = true; setReview(null); }}>{copy.edit}</button>
          </div>
        </div>}
      </> : !uncertain && <p>{canWrite ? (state.block_reason && reasons[state.block_reason]) || copy.blocked : copy.readOnly}</p>}
      {canWrite && uncertain && <p role="status">{retryExpired ? copy.expired : copy.uncertain}</p>}
      <p className="shop-actions">
        <button type="button" className="shop-secondary" disabled={busy} onClick={() => void refresh()}>{copy.refresh}</button>
        {canWrite && uncertain && !retryExpired && <button type="button" className="shop-secondary" disabled={busy} onClick={() => void submit(uncertain, true)}>{copy.retry}</button>}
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
