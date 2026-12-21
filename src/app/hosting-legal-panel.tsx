'use client';

import { useEffect, useState } from 'react';
import { invoiceAmount, planLabels } from './hosting-data';
import { expireHostingLegal, hostingLegalPlans, type HostingLegal, type HostingLegalCheck } from './hosting-legal-data';
import { sellerText, type SellerLanguage } from './seller-language';

const checkInterval = 60_000;

const errors: Record<number, [string, string]> = {
  401: ['Сессия истекла. Войдите снова, чтобы проверить предложение.', 'Your session expired. Sign in again to check the offer.'],
  403: ['Проверка предложения недоступна с текущими правами.', 'Your current permissions do not allow you to check this offer.'],
  404: ['Статус подписанного предложения недоступен.', 'The signed offer status is unavailable.'],
};
const checkFailed = ['Не удалось получить статус проверки. Попробуйте обновить его позже.',
  'Could not load the verification status. Try refreshing it later.'] as const;

type State = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: HostingLegal };

function OfferCheck({ check, language }: { check: HostingLegalCheck; language: SellerLanguage }) {
  if (check.status !== 'verified') return <p>{check.message}</p>;
  const t = sellerText(language);
  const locale = language === 'en' ? 'en-GB' : 'ru-RU';
  const utc = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const utcDeadline = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
  return <>
    <p>{t('Подписанное предложение сверено оператором.', 'The operator has verified the signed offer.')}</p>
    <dl>
      <div><dt>{t('Редакция', 'Revision')}</dt><dd>{check.version}</dd></div>
      <div><dt>{t('Сумма', 'Amount')}</dt><dd><span className="hosting-amount">{invoiceAmount(check.amountKopecks, true, language)}</span></dd></div>
      <div><dt>{t('Период (UTC)', 'Period (UTC)')}</dt><dd>
        <time dateTime={check.periodStart}>{utc.format(new Date(check.periodStart))}</time>
        {' — '}
        <time dateTime={check.periodEnd}>{utc.format(new Date(check.periodEnd))}</time>
      </dd></div>
      <div><dt>{t('Проверка действует до (UTC)', 'Verification valid until (UTC)')}</dt><dd>
        <time dateTime={check.validUntil}>{utcDeadline.format(new Date(check.validUntil))}</time>
      </dd></div>
    </dl>
  </>;
}

export function HostingLegalPanel({ tenant, language }: { tenant: string; language: SellerLanguage }) {
  const t = sellerText(language);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const text = sellerText(language);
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
        const response = await fetch(`/shops/${encodeURIComponent(tenant)}/hosting/legal${language === 'en' ? '?lang=en' : ''}`, {
          cache: 'no-store', redirect: 'error', signal: request.signal,
        });
        if (!response.ok) {
          if (!request.signal.aborted) setState({ kind: 'error', message: text(...(errors[response.status] ?? checkFailed)) });
          return;
        }
        const received: HostingLegal = await response.json();
        if (request.signal.aborted) return;
        const now = Date.now();
        const data = expireHostingLegal(received, now, language);
        setState({ kind: 'ready', data });
        const deadlines = Object.values(data).flatMap(check => check.status === 'verified' ? [Date.parse(check.validUntil)] : []);
        if (deadlines.length) {
          timer = window.setTimeout(() => void read(), Math.min(checkInterval, Math.min(...deadlines) - now));
        }
      } catch {
        if (!request.signal.aborted) setState({ kind: 'error', message: text(...checkFailed) });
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
  }, [tenant, refresh, language]);

  return <section className="hosting-block hosting-legal" aria-labelledby="hosting-legal-title">
    <h3 id="hosting-legal-title">{t('Проверка условий Pro и Enterprise', 'Pro and Enterprise offer verification')}</h3>
    <p>{t('Оператор сверяет подписанные условия, поручение и полномочия. Для Enterprise также нужно подписанное индивидуальное приложение.',
      'The operator checks the signed terms, the data-processing instruction, and the seller’s authority. Enterprise also requires a signed individual addendum.')}</p>
    <button type="button" className="hosting-secondary" onClick={() => setRefresh(count => count + 1)}>{t('Обновить статус', 'Refresh status')}</button>
    {state.kind === 'loading' && <p role="status">{t('Проверяем статус предложения…', 'Checking the offer status…')}</p>}
    {state.kind === 'error' && <p role="alert">{state.message}</p>}
    {state.kind === 'ready' && <div className="hosting-cards" aria-live="polite">
      {hostingLegalPlans.map(plan => <article className="hosting-card" key={plan} aria-labelledby={`hosting-legal-${plan}`}>
        <h4 id={`hosting-legal-${plan}`}>{planLabels[plan]}</h4>
        <OfferCheck check={state.data[plan]} language={language} />
      </article>)}
    </div>}
  </section>;
}
