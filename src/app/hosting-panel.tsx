import { randomUUID } from 'node:crypto';
import { ActionForm } from './action-form';
import { paidInvoicesUnavailable } from './seller-onboarding-legal-data';
import { requestProInvoice } from './actions';
import { AiUsagePanel } from './ai-usage-panel';
import { AiPackInvoiceForm } from './ai-pack-invoice-form';
import { HostingLegalPanel } from './hosting-legal-panel';
import {
  annualSavings, assistantBalance, invoiceAmount, isAiPackOffer, nextUtcMonth, numberLabel, periodLabels, planLabels,
  quotaWarning, usableProQuote, type AiPackInvoice, type Hosting, type HostingInvoice, type ProQuote,
} from './hosting-data';

const utcDateTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const utcMonthDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' });

function UtcTime({ value }: { value: string }) {
  return <time dateTime={value} className="hosting-time">{utcDateTime.format(new Date(value))}</time>;
}

function Amount({ value }: { value: string }) {
  return <span className="hosting-amount">{invoiceAmount(value, true)}</span>;
}

function Quota({ label, used, limit }: { label: string; used: number; limit?: number | null }) {
  const known = typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 0;
  const usedKnown = Number.isSafeInteger(used) && used >= 0;
  const warning = known && usedKnown ? quotaWarning(BigInt(used), BigInt(limit)) : null;
  return <div className="hosting-metric">
    <dt>{label}</dt>
    <dd><strong>{usedKnown ? numberLabel(used) : '—'}</strong>{' '}
      {limit === null ? '· без лимита' : known ? `из ${numberLabel(limit)}` : '· лимит неизвестен'}</dd>
    {warning !== null && <dd className="hosting-warning" data-severity={warning === 100 ? 'limit' : 'near'}>
      {warning === 100 ? 'Лимит достигнут' : `Достигнуто ${warning}% лимита`}
    </dd>}
  </div>;
}

function IncludedAi({ budget, details }: {
  budget: NonNullable<Hosting['assistant_budget']>; details: Hosting['assistant_details'];
}) {
  const { included, includedRemaining, packRemaining, remaining, reservation, average, used, reserved, requests } =
    assistantBalance(budget, details);
  const warning = quotaWarning(included - includedRemaining, included);
  const packRestricted = packRemaining !== undefined && remaining < includedRemaining + packRemaining;
  const month = nextUtcMonth();
  return <section className="hosting-block" aria-labelledby="assistant-tokens">
    <h3 id="assistant-tokens">Токены встроенного помощника</h3>
    <dl className="hosting-metrics">
      <div className="hosting-metric hosting-balance"><dt>Доступно сейчас</dt><dd><strong>{numberLabel(remaining)}</strong> токенов</dd></div>
      <div className="hosting-metric hosting-balance"><dt>Оценка числа обращений</dt>
        <dd><strong>{requests > 0n ? '≈ ' : ''}{numberLabel(requests)}</strong></dd></div>
    </dl>
    <dl className="hosting-breakdown">
      <dt>{details ? 'Включено по тарифу за месяц' : 'Месячный лимит UTC'}</dt><dd>{numberLabel(included)}</dd>
      {packRemaining !== undefined && <>
        <dt>Осталось из включённых</dt><dd>{numberLabel(includedRemaining)}</dd>
        <dt>Осталось в пакетах</dt><dd>{numberLabel(packRemaining)}</dd>
      </>}
      <dt>Израсходовано за месяц</dt><dd>{numberLabel(used)}</dd>
      <dt>В резерве</dt><dd>{numberLabel(reserved)}</dd>
    </dl>
    {packRestricted && <p className="hosting-warning" data-severity="near">
      {included === 0n ? 'Оплаченные токены сохранены. При нулевом лимите ИИ пакеты недоступны.'
        : 'Оплаченные токены сохранены, но сейчас не входят в доступный остаток. Это возможно при сверке резервов по прежнему лимиту или в деморежиме.'}
    </p>}
    {warning !== null && <p className="hosting-warning" data-severity={warning === 100 ? 'limit' : 'near'}>
      {warning === 100 ? 'Включённые токены полностью потрачены или в резерве.'
        : `С учётом резервов задействовано ${warning}% включённых токенов.`}
    </p>}
    {requests === 0n && reservation > 0n && remaining < reservation && <p className="hosting-warning" data-severity="limit">
      {remaining > 0n ? 'Остатка не хватает для нового обращения.' : 'Сейчас нет доступных токенов для нового обращения.'}
    </p>}
    <p className="hosting-note">Остаток показан после резервов. Для короткого текстового обращения резервируется {numberLabel(reservation)} токенов.
      Оценка исходит из расхода {numberLabel(average)} токенов на такое обращение. Для фото и других медиа действуют отдельные резервы.
      Фактический расход отображается после вызова.</p>
    <p className="hosting-note">Витрина и кабинет используют общий лимит магазина. Включённый остаток обновится{' '}
      <time dateTime={month.toISOString()}>{utcMonthDay.format(month)} в 00:00 UTC</time>, в том числе при годовой подписке.</p>
  </section>;
}

function PlanComparison({ current }: { current: string }) {
  const plans = [
    { code: 'free', sku: '1 000', orders: '100', tokens: '50 000', terms: '0 ₽' },
    { code: 'pro', sku: '100 000', orders: '5 000', tokens: '1 000 000', terms: 'Подписка по счёту' },
    { code: 'enterprise', sku: 'По договору', orders: 'По договору', tokens: 'По договору', terms: 'Индивидуально' },
  ];
  return <section className="hosting-block" aria-labelledby="hosting-plans">
    <h3 id="hosting-plans">Сравнение тарифов</h3>
    <div className="hosting-cards">
      {plans.map(plan => <article className="hosting-card" key={plan.code} data-current={plan.code === current}>
        <h4>{planLabels[plan.code]}</h4>
        <p className="hosting-plan-terms">{plan.terms}{plan.code === current && <> · Ваш тариф</>}</p>
        <dl>
          <div><dt>SKU</dt><dd>{plan.sku}</dd></div>
          <div><dt>Заказов в месяц</dt><dd>{plan.orders}</dd></div>
          <div><dt>Токенов в месяц</dt><dd>{plan.tokens}</dd></div>
        </dl>
        {plan.code === 'free' && <p className="hosting-note">
          Создание иллюстраций по тексту недоступно даже с пакетами ИИ. Описание и характеристики, анализ фото и обработка
          копии фото доступны, если действия включены, у вас есть доступ и хватает токенов.
        </p>}
      </article>)}
    </div>
    <p className="hosting-note">Показаны базовые квоты. Действующие лимиты вашего магазина указаны выше.</p>
  </section>;
}

function SubscriptionOffers({ tenant, monthly, annual, invoices, canIssue, billingBlocked }: {
  tenant: string; monthly: ProQuote | null; annual: ProQuote | null; invoices?: HostingInvoice[]; canIssue: boolean; billingBlocked: boolean;
}) {
  const saving = annualSavings(monthly, annual);
  const offers = [
    { term: 'На месяц', quote: monthly, submit: 'Выставить счёт за SaaS Pro', saving: 0n },
    { term: 'На год', quote: annual, submit: 'Выставить счёт за Pro на год', saving },
  ];
  const pending = invoices?.find(invoice => invoice.plan === 'pro' && invoice.period_status === 'unpaid' &&
    Date.parse(invoice.period_end) > Date.now());
  const scheduled = invoices?.find(invoice => invoice.plan === 'pro' && invoice.period_status === 'scheduled');
  const haveOffers = offers.some(({ quote }) => quote !== null);
  return <section className="hosting-block" aria-labelledby="hosting-pro-offers">
    <h3 id="hosting-pro-offers">Счёт за Pro</h3>
    <p className="hosting-invoice-feedback" role="status">{pending
      ? <>Счёт <a href="#hosting-invoices">{pending.external_number}</a> на <Amount value={pending.amount_kopecks} />{' '}
          {billingBlocked ? 'числится неоплаченным.' : 'ожидает оплаты.'}</>
      : !haveOffers && scheduled
        ? <>Оплаченный период Pro начнётся <UtcTime value={scheduled.period_start} /> UTC.</>
        : !haveOffers && !billingBlocked ? 'Пока нет доступного предложения Pro.' : null}</p>
    {haveOffers && <>
      <div className="hosting-cards">
        {offers.map(({ term, quote, submit, saving }) => quote && <article className="hosting-card hosting-offer" key={term}>
          <h4>{term}</h4>
          <p className="hosting-price"><span className="hosting-amount">{invoiceAmount(quote.amount_kopecks)}</span></p>
          {saving > 0n && <p className="hosting-saving">Экономия <span className="hosting-amount">{invoiceAmount(saving)}</span>{' '}
            по сравнению с 12 месячными платежами.</p>}
          <p className="hosting-note"><UtcTime value={quote.period_start} /> — <UtcTime value={quote.period_end} /> UTC</p>
          {canIssue && <ActionForm action={requestProInvoice.bind(null, tenant)} submit={submit}>
            <input type="hidden" name="amount_kopecks" value={quote.amount_kopecks} />
            <input type="hidden" name="period_start" value={quote.period_start} />
            <input type="hidden" name="period_end" value={quote.period_end} />
          </ActionForm>}
        </article>)}
      </div>
      <p className="hosting-note">Тариф меняется после подтверждения оплаты оператором.</p>
    </>}
  </section>;
}

function AiPackInvoices({ invoices }: { invoices: AiPackInvoice[] }) {
  const statuses = { issued: 'Ожидает оплаты', paid: 'Оплачен' };
  return <>
    <h4 id="hosting-pack-invoices">Счета за пакеты ИИ</h4>
    {invoices.length === 0 ? <p>Счетов за пакеты пока нет.</p> : <>
    <div className="table-scroll hosting-pack-table" role="region" aria-labelledby="hosting-pack-invoices" tabIndex={0}>
      <table aria-labelledby="hosting-pack-invoices">
        <thead><tr>
          <th scope="col">Номер</th><th scope="col">Токены</th><th scope="col">Сумма</th><th scope="col">Статус</th><th scope="col">Оплачен (UTC)</th>
        </tr></thead>
        <tbody>{invoices.map(invoice => <tr key={invoice.id}>
          <th scope="row">{invoice.external_number}</th>
          <td>{numberLabel(BigInt(invoice.tokens))}</td>
          <td><Amount value={invoice.amount_kopecks} /></td>
          <td>{statuses[invoice.status]}</td>
          <td>{invoice.paid_at ? <UtcTime value={invoice.paid_at} /> : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <ul className="hosting-pack-list" role="list" aria-labelledby="hosting-pack-invoices">
      {invoices.map(invoice => <li key={invoice.id} className="hosting-card">
        <p className="hosting-pack-number"><strong>{invoice.external_number}</strong></p>
        <dl>
          <div><dt>Статус</dt><dd>{statuses[invoice.status]}</dd></div>
          <div><dt>Токены</dt><dd>{numberLabel(BigInt(invoice.tokens))}</dd></div>
          <div><dt>Сумма</dt><dd><Amount value={invoice.amount_kopecks} /></dd></div>
          {invoice.paid_at && <div><dt>Оплачен (UTC)</dt><dd><UtcTime value={invoice.paid_at} /></dd></div>}
        </dl>
      </li>)}
    </ul>
    </>}
  </>;
}

function AiPacks({ tenant, data, canIssue, billingBlocked }: { tenant: string; data: Hosting; canIssue: boolean; billingBlocked: boolean }) {
  const offers = billingBlocked ? [] : data.ai_pack_offers?.filter(isAiPackOffer) ?? [];
  return <section className="hosting-block" aria-labelledby="hosting-ai-packs">
    <h3 id="hosting-ai-packs">Пакеты ИИ</h3>
    {offers.length ? <>
      <div className="hosting-cards">
        {offers.map(offer => {
          const offerKey = JSON.stringify([tenant, offer.code, offer.tokens, offer.amount_kopecks]);
          return <article className="hosting-card hosting-offer" key={offerKey}>
            <h4>{numberLabel(BigInt(offer.tokens))} токенов</h4>
            <p className="hosting-price"><span className="hosting-amount">{invoiceAmount(offer.amount_kopecks)}</span></p>
            {canIssue && <AiPackInvoiceForm tenant={tenant} offer={offer} initialRequestId={randomUUID()} />}
          </article>;
        })}
      </div>
      <p className="hosting-note">Токены зачисляются после подтверждения оплаты. Неиспользованные оплаченные токены переносятся на следующий месяц.</p>
    </> : <p>Новые пакеты сейчас недоступны.</p>}
    {data.ai_pack_invoices && <AiPackInvoices invoices={data.ai_pack_invoices} />}
  </section>;
}

function HostingInvoices({ invoices }: { invoices: HostingInvoice[] }) {
  return <section className="hosting-block" aria-labelledby="hosting-invoices">
    <h3 id="hosting-invoices">Счета за SaaS</h3>
    {invoices.length === 0 ? <p>Счетов пока нет.</p> : <div className="table-scroll" role="region" aria-label="История счетов за SaaS" tabIndex={0}>
      <table aria-labelledby="hosting-invoices">
        <thead><tr>
          <th scope="col">Номер</th><th scope="col">План</th><th scope="col">Сумма</th>
          <th scope="col">Период (UTC)</th><th scope="col">Статус</th>
        </tr></thead>
        <tbody>{invoices.map(invoice => <tr key={invoice.external_number}>
          <th scope="row">{invoice.external_number}</th>
          <td>{planLabels[invoice.plan] ?? invoice.plan}</td>
          <td><Amount value={invoice.amount_kopecks} /></td>
          <td><UtcTime value={invoice.period_start} /> — <UtcTime value={invoice.period_end} /></td>
          <td>{periodLabels[invoice.period_status]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

export function HostingPanel({ tenant, hosting, canIssue, billingBlocked, showLegalCheck }: {
  tenant: string; hosting: { data?: Hosting; error?: string }; canIssue: boolean; billingBlocked: boolean; showLegalCheck: boolean;
}) {
  const { data } = hosting;
  return <section id="hosting" className="hosting-panel" aria-labelledby="hosting-title">
    <h2 id="hosting-title">Тариф SaaS</h2>
    {billingBlocked && <div>
      <p role="status">{paidInvoicesUnavailable} Ранее выставленные счета остаются в истории.</p>
      {canIssue && <p>Если платёж по старому счёту уже отправлен, сообщите оператору номер счёта для ручной сверки.</p>}
    </div>}
    {showLegalCheck && <HostingLegalPanel key={tenant} tenant={tenant} />}
    {hosting.error && <p role="alert">{hosting.error}</p>}
    {data && <>
      <div className="hosting-current">
        <h3>Текущий тариф · {planLabels[data.plan] ?? data.plan}</h3>
        {data.period_end && <p>Оплачен до <UtcTime value={data.period_end} /> UTC</p>}
      </div>
      <dl className="hosting-metrics">
        <Quota label="SKU" used={data.sku_count} limit={data.sku_limit} />
        <Quota label="Заказы за месяц" used={data.orders_count} limit={data.orders_limit} />
        <div className="hosting-metric"><dt>Из них через агента</dt><dd><strong>{numberLabel(data.agent_orders_count)}</strong></dd></div>
      </dl>
      {data.assistant_budget && <IncludedAi budget={data.assistant_budget} details={data.assistant_details} />}
      <PlanComparison current={data.plan} />
      <SubscriptionOffers tenant={tenant} monthly={billingBlocked ? null : usableProQuote(data.pro_quote)}
        annual={billingBlocked ? null : usableProQuote(data.pro_annual_quote)}
        invoices={data.invoices} canIssue={canIssue} billingBlocked={billingBlocked} />
      {data.invoices && <HostingInvoices invoices={data.invoices} />}
      {(data.ai_pack_offers || data.ai_pack_invoices || data.assistant_details) &&
        <AiPacks tenant={tenant} data={data} canIssue={canIssue} billingBlocked={billingBlocked} />}
      {data.ai_usage && <AiUsagePanel usage={data.ai_usage} />}
    </>}
  </section>;
}
