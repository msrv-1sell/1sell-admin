'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { gitSellSubscriptions } from '../../../../integrations/extension-enrollment';
import type { SellerLanguage } from '../../../../seller-language';
import { studioProCopy } from '../../../../studio-pro-copy';
import { readStudioAssignment, type StudioAssignment } from '../../../../studio-pro-data';

export function StudioLink({ tenant, locale, onPrem }: { tenant: string; locale: SellerLanguage; onPrem: boolean }) {
  const copy = studioProCopy[locale];
  const router = useRouter();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [assignment, setAssignment] = useState<StudioAssignment>();
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const expires = assignment?.expires_at;

  useEffect(() => {
    if (!expires) return;
    const timer = window.setTimeout(() => {
      setAssignment(undefined);
      setConfirmed(false);
    }, Math.max(0, Date.parse(expires) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expires]);

  async function link(operation: 'start' | 'confirm') {
    if (pending || (operation === 'confirm' && (!assignment || !confirmed))) return;
    setPending(true);
    setMessage('');
    setConfirmed(false);
    try {
      const body = operation === 'start' ? { operation } :
        { operation, assignment_id: assignment?.assignment_id, confirmed: true };
      const response = await fetch('/shops/' + encodeURIComponent(tenant) + '/appearance/studio-pro/license', {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' },
        body: JSON.stringify(body),
      });
      if (operation === 'confirm' && response.status === 409) {
        setMessage(copy.linkPending);
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (operation === 'start') {
        const issued = readStudioAssignment(result, onPrem, Date.now());
        if (!issued) throw new Error();
        setAssignment(issued);
        setCopied(false);
      } else {
        if (result.confirmed !== true) throw new Error();
        setAssignment(undefined);
        setMessage(copy.linkConfirmed);
        router.refresh();
      }
    } catch {
      setAssignment(undefined);
      setMessage(copy.linkUnavailable);
    } finally {
      setPending(false);
    }
  }

  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return <section className="studio-admin-section" aria-labelledby="studio-link">
    <h2 id="studio-link">{copy.connect}</h2>
    <p>{copy.linkHelp}</p>
    {!assignment ? <button className="studio-admin-button" type="button" disabled={!ready || pending} onClick={() => link('start')}>
      {copy.linkStart}
    </button> : <>
      <label htmlFor="studio-link-code">{copy.linkCode}</label>
      <textarea id="studio-link-code" rows={2} value={assignment.code} readOnly spellCheck={false} autoComplete="off" />
      <p>{copy.linkDeadline} <time dateTime={assignment.expires_at}>{date.format(new Date(assignment.expires_at))} UTC</time></p>
      <div className="studio-link-actions">
        <button type="button" className="studio-admin-button" onClick={async () => {
          try {
            await navigator.clipboard.writeText(assignment.code);
            setCopied(true);
          } catch {
            document.querySelector<HTMLTextAreaElement>('#studio-link-code')?.select();
          }
        }}>{copied ? copy.copied : copy.linkCopy}</button>
        <a className="studio-admin-button" href={gitSellSubscriptions} target="_blank" rel="noopener noreferrer">{copy.subscriptions}</a>
      </div>
      <label className="studio-check">
        <input type="checkbox" checked={confirmed} disabled={pending} onChange={event => setConfirmed(event.target.checked)} />
        {copy.linkConfirm}
      </label>
      <button className="studio-admin-button" type="button" disabled={!confirmed || pending} onClick={() => link('confirm')}>{copy.linkCheck}</button>
    </>}
    <p role="status">{message}</p>
  </section>;
}
