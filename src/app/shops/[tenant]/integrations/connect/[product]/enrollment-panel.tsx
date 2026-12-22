'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { extensionEnrollmentCopy } from '../../../../../integrations/extension-enrollment-copy';
import { gitSellSubscriptions, projectEnrollmentState, readEnrollmentStart,
  type EnrollmentState } from '../../../../../integrations/extension-enrollment';
import type { IntegrationLocale } from '../../../../../integrations/registry';

type Attempt = EnrollmentState & { code?: string; codeDeadline?: string; awaitingConfirmation?: boolean };
type Operation = 'start' | 'status' | 'confirm';
type ErrorKind = 'unavailable' | 'signedOut' | 'denied' | 'rejected' | 'slow' | 'disabled';

export function EnrollmentPanel({ endpoint, locale, storefront }: { endpoint: string; locale: IntegrationLocale; storefront: boolean }) {
  const copy = extensionEnrollmentCopy[locale];
  const current = useRef<Attempt | undefined>(undefined);
  const active = useRef<AbortController | undefined>(undefined);
  const codeField = useRef<HTMLTextAreaElement>(null);
  const [attempt, setAttempt] = useState<Attempt>();
  const [pending, setPending] = useState<Operation | undefined>('status');
  const [error, setError] = useState<ErrorKind>();
  const [copyState, setCopyState] = useState<'copied' | 'copyFailure'>();

  const update = useCallback((value?: Attempt) => {
    current.current = value;
    setAttempt(value);
    setCopyState(undefined);
  }, []);

  const run = useCallback(async (operation: Operation) => {
    if (active.current) return;
    const previous = current.current;
    if (operation === 'confirm' && !previous) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(operation);
    setError(undefined);
    if (operation === 'start') update();
    try {
      const byId = previous && (operation === 'confirm' || (operation === 'status' && previous.status === 'pending'));
      const body = byId ? { operation, assignment_id: previous.assignment_id } : { operation };
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' },
        signal: controller.signal, body: JSON.stringify(body) });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 404) {
          const error = await response.json().catch(() => undefined) as { reason?: unknown } | undefined;
          if (controller.signal.aborted) return;
          if (error?.reason === 'disabled') {
            update();
            setError('disabled');
            return;
          }
        }
        if (response.status === 404 && operation === 'status' && !previous) return;
        if (previous && response.status === 410) {
          update({ assignment_id: previous.assignment_id, expires_at: previous.expires_at, status: 'expired', issuance_ready: false });
        } else {
          const invalidated = response.status === 401 || response.status === 403 || response.status === 404;
          update(previous && !invalidated && operation !== 'start' ? { ...previous, status: 'unavailable', code: undefined } : undefined);
          setError(response.status === 401 ? 'signedOut' : response.status === 403 ? 'denied' :
            response.status === 409 ? 'rejected' : response.status === 429 ? 'slow' : 'unavailable');
        }
        return;
      }
      const payload: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (operation === 'start') {
        const started = readEnrollmentStart(payload);
        if (!started) throw new Error('Invalid enrollment response');
        update({ ...started, status: 'pending', issuance_ready: false, codeDeadline: started.expires_at, awaitingConfirmation: true });
      } else {
        const status = projectEnrollmentState(payload, byId ? previous.assignment_id : undefined);
        if (!status) throw new Error('Invalid enrollment status');
        const latest = current.current;
        const sameAttempt = latest?.assignment_id === status.assignment_id ? latest : undefined;
        const priorDeadline = sameAttempt?.codeDeadline;
        if (status.status === 'pending' && status.expires_at) {
          const expires_at = priorDeadline && priorDeadline < status.expires_at ? priorDeadline : status.expires_at;
          const expired = Date.parse(expires_at) <= Date.now();
          update({ ...status, expires_at, status: expired ? 'expired' : 'pending',
            codeDeadline: expires_at, code: expired ? undefined : sameAttempt?.code, awaitingConfirmation: !expired });
        } else {
          const expires_at = status.status === 'confirmed' && status.expires_at &&
            (status.expires_at === priorDeadline || Date.parse(status.expires_at) <= Date.now()) ? null : status.expires_at;
          update({ ...status, expires_at, codeDeadline: priorDeadline,
            awaitingConfirmation: status.status === 'unavailable' && sameAttempt?.awaitingConfirmation });
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        update(previous && operation !== 'start' ? { ...previous, status: 'unavailable', code: undefined } : undefined);
        setError('unavailable');
      }
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setPending(undefined);
      }
    }
  }, [endpoint, update]);

  useEffect(() => {
    function invalidateCode() {
      active.current?.abort();
      active.current = undefined;
      setPending(undefined);
      const previous = current.current;
      if (previous?.code) update({ ...previous, code: undefined });
    }
    function recheck() {
      if (document.visibilityState === 'visible' && current.current) void run('status');
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        invalidateCode();
        void run('status');
      }
    }
    void run('status');
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pagehide', invalidateCode);
    window.addEventListener('pageshow', restore);
    return () => {
      active.current?.abort();
      active.current = undefined;
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pagehide', invalidateCode);
      window.removeEventListener('pageshow', restore);
    };
  }, [run, update]);

  useEffect(() => {
    if (!attempt || attempt.status !== 'pending' || !attempt.expires_at) return;
    const timer = window.setTimeout(() => {
      if (current.current === attempt) update({ ...attempt, status: 'expired', code: undefined });
    }, Math.max(0, Math.min(2_147_483_647, Date.parse(attempt.expires_at) - Date.now())));
    return () => window.clearTimeout(timer);
  }, [attempt, update]);

  async function copyCode() {
    const snapshot = current.current;
    const code = snapshot?.code;
    if (!code || !snapshot?.expires_at || Date.parse(snapshot.expires_at) <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(code);
      if (current.current?.code === code) setCopyState('copied');
    } catch {
      if (current.current?.code === code) {
        codeField.current?.select();
        setCopyState('copyFailure');
      }
    }
  }

  const deadlineFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
  const code = attempt?.status === 'pending' ? attempt.code : undefined;
  const canStart = error !== 'denied' && error !== 'signedOut' && error !== 'disabled' && (!attempt ||
    attempt.status === 'expired' || attempt.status === 'revoked' || (!code && attempt.status === 'pending'));
  const showIntro = attempt?.status === 'pending' || (canStart && !attempt && !pending && !error);
  return <section className="extension-enrollment">
    {showIntro && <p>{copy.intro}</p>}
    {error && <p role="alert">{copy[error]}</p>}
    {pending && <p role="status">{pending === 'start' ? copy.creating : copy.checking}</p>}
    {!pending && !error && attempt && <p role="status" className={attempt.status === 'confirmed' ? 'extension-enrollment-confirmed' : undefined}>
      {copy[attempt.status]}</p>}
    {code && attempt?.expires_at && <div className="extension-enrollment-code">
      <label>{copy.code}<textarea ref={codeField} readOnly rows={3} value={code} translate="no" spellCheck={false} autoComplete="off" /></label>
      <p>{copy.deadline} <time dateTime={attempt.expires_at}>{deadlineFormat.format(new Date(attempt.expires_at))} UTC</time></p>
      <button className="shop-secondary" type="button" disabled={!!pending} onClick={() => void copyCode()}>{copy.copy}</button>
      {copyState && <p role="status">{copy[copyState]}</p>}
    </div>}
    {attempt?.status === 'confirmed' && !pending && <>
      {attempt.expires_at && <p>{copy.subscriptionDeadline} <time dateTime={attempt.expires_at}>
        {deadlineFormat.format(new Date(attempt.expires_at))} UTC</time></p>}
      <p>{storefront ? copy.awaitingIssuance : copy.marketplaceSetup}</p>
    </>}
    <div className="center-card-actions">
      {canStart && <button className="shop-primary" type="button" disabled={!!pending} onClick={() => void run('start')}>
        {attempt ? copy.restart : copy.create}</button>}
      {attempt?.status === 'pending' && <a className="shop-secondary" href={gitSellSubscriptions} target="_blank" rel="noopener noreferrer">{copy.subscriptions}</a>}
      {attempt?.awaitingConfirmation && (attempt.status === 'pending' || attempt.status === 'unavailable') && <button className="shop-primary" type="button" disabled={!!pending}
        onClick={() => void run('confirm')}>{copy.check}</button>}
      {(error === 'disabled' || attempt && attempt.status !== 'pending') && <button className="shop-secondary" type="button" disabled={!!pending}
        onClick={() => void run('status')}>{copy.refresh}</button>}
    </div>
  </section>;
}
