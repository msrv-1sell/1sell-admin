'use client';

import { useEffect, useState } from 'react';
import { invoiceAmount, planLabels } from './hosting-data';
import { expireHostingLegal, hostingLegalPlans, type HostingLegal, type HostingLegalCheck } from './hosting-legal-data';

const utc = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const utcDeadline = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
const checkInterval = 60_000;

const errors: Record<number, string> = {
  401: 'Сессия истекла. Войдите снова, чтобы проверить предложение.',
  403: 'Проверка предложения недоступна с текущими правами.',
  404: 'Статус подписанного предложения недоступен.',
};
const checkFailed = 'Не удалось получить статус проверки. Попробуйте обновить его позже.';

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: HostingLegal };

function OfferCheck({ check }: { check: HostingLegalCheck }) {
  if (check.status !== 'verified') return <p>{check.message}</p>;
  return <>
    <p>Подписанное предложение сверено оператором.</p>
    <dl>
      <div><dt>Редакция</dt><dd>{check.version}</dd></div>
      <div><dt>Сумма</dt><dd><span className="hosting-amount">{invoiceAmount(check.amountKopecks, true)}</span></dd></div>
      <div><dt>Период (UTC)</dt><dd>
        <time dateTime={check.periodStart}>{utc.format(new Date(check.periodStart))}</time>
        {' — '}
        <time dateTime={check.periodEnd}>{utc.format(new Date(check.periodEnd))}</time>
      </dd></div>
      <div><dt>Проверка действует до (UTC)</dt><dd>
        <time dateTime={check.validUntil}>{utcDeadline.format(new Date(check.validUntil))}</time>
      </dd></div>
    </dl>
  </>;
}

export function HostingLegalPanel({ tenant }: { tenant: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active: AbortController | undefined;
    let timer: number | undefined;
    function cancel() {
      active?.abort();
      window.clearTimeout(timer);
    }

    async function read() {
      cancel();
      if (document.hidden) return;
      const request = new AbortController();
      active = request;
      setState({ kind: 'loading' });
      try {
        const response = await fetch(`/shops/${encodeURIComponent(tenant)}/hosting/legal`, {
          cache: 'no-store', redirect: 'error', signal: request.signal,
        });
        if (!response.ok) {
          if (!request.signal.aborted) setState({ kind: 'error', message: errors[response.status] ?? checkFailed });
          return;
        }
        const received: HostingLegal = await response.json();
        if (request.signal.aborted) return;
        const now = Date.now();
        const data = expireHostingLegal(received, now);
        setState({ kind: 'ready', data });
        const deadlines = Object.values(data).flatMap(check => check.status === 'verified' ? [Date.parse(check.validUntil)] : []);
        if (deadlines.length) {
          timer = window.setTimeout(() => void read(), Math.min(checkInterval, Math.min(...deadlines) - now));
        }
      } catch {
        if (!request.signal.aborted) setState({ kind: 'error', message: checkFailed });
      }
    }

    const visibilityChanged = () => {
      if (document.hidden) {
        cancel();
        setState({ kind: 'loading' });
      } else {
        void read();
      }
    };
    const pageShown = (event: PageTransitionEvent) => { if (event.persisted) void read(); };
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pageshow', pageShown);
    void read();
    return () => {
      cancel();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pageshow', pageShown);
    };
  }, [tenant, refresh]);

  return <section className="hosting-block hosting-legal" aria-labelledby="hosting-legal-title">
    <h3 id="hosting-legal-title">Проверка условий Pro и Enterprise</h3>
    <p>Оператор сверяет подписанные условия, поручение и полномочия. Для Enterprise также нужно подписанное индивидуальное приложение.</p>
    <button type="button" className="hosting-secondary" onClick={() => setRefresh(count => count + 1)}>Обновить статус</button>
    {state.kind === 'loading' && <p role="status">Проверяем статус предложения…</p>}
    {state.kind === 'error' && <p role="alert">{state.message}</p>}
    {state.kind === 'ready' && <div className="hosting-cards" aria-live="polite">
      {hostingLegalPlans.map(plan => <article className="hosting-card" key={plan} aria-labelledby={`hosting-legal-${plan}`}>
        <h4 id={`hosting-legal-${plan}`}>{planLabels[plan]}</h4>
        <OfferCheck check={state.data[plan]} />
      </article>)}
    </div>}
  </section>;
}
