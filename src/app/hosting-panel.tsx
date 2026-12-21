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
import { sellerText, type SellerLanguage } from './seller-language';

type Display = { language: SellerLanguage };

function UtcTime({ value, language }: { value: string } & Display) {
  const utcDateTime = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ru-RU',
    { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  return <time dateTime={value} className="hosting-time">{utcDateTime.format(new Date(value))}</time>;
}

function Amount({ value, language }: { value: string } & Display) {
  return <span className="hosting-amount">{invoiceAmount(value, true, language)}</span>;
}

function Quota({ label, used, limit, language }: { label: string; used: number; limit?: number | null } & Display) {
  const t = sellerText(language);
  const known = typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 0;
  const usedKnown = Number.isSafeInteger(used) && used >= 0;
  const warning = known && usedKnown ? quotaWarning(BigInt(used), BigInt(limit)) : null;
  return <div className="hosting-metric">
    <dt>{label}</dt>
    <dd><strong>{usedKnown ? numberLabel(used, language) : '—'}</strong>{' '}
      {limit === null ? t('· без лимита', '· unlimited') : known ? `${t('из', 'of')} ${numberLabel(limit, language)}` : t('· лимит неизвестен', '· limit unknown')}</dd>
    {warning !== null && <dd className="hosting-warning" data-severity={warning === 100 ? 'limit' : 'near'}>
      {warning === 100 ? t('Лимит достигнут', 'Limit reached') : t(`Достигнуто ${warning}% лимита`, `${warning}% of the limit reached`)}
    </dd>}
  </div>;
}

function IncludedAi({ budget, details, language }: {
  budget: NonNullable<Hosting['assistant_budget']>; details: Hosting['assistant_details'];
} & Display) {
  const t = sellerText(language);
  const utcMonthDay = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'ru-RU', { dateStyle: 'long', timeZone: 'UTC' });
  const { included, includedRemaining, packRemaining, remaining, reservation, average, used, reserved, requests } =
    assistantBalance(budget, details);
  const warning = quotaWarning(included - includedRemaining, included);
  const packRestricted = packRemaining !== undefined && remaining < includedRemaining + packRemaining;
  const month = nextUtcMonth();
  return <section className="hosting-block" aria-labelledby="assistant-tokens">
    <h3 id="assistant-tokens">{t('Токены встроенного помощника', 'Assistant tokens')}</h3>
    <dl className="hosting-metrics">
      <div className="hosting-metric hosting-balance"><dt>{t('Доступно сейчас', 'Available now')}</dt><dd><strong>{numberLabel(remaining, language)}</strong> {t('токенов', 'tokens')}</dd></div>
      <div className="hosting-metric hosting-balance"><dt>{t('Оценка числа обращений', 'Estimated requests')}</dt>
        <dd><strong>{requests > 0n ? '≈ ' : ''}{numberLabel(requests, language)}</strong></dd></div>
    </dl>
    <dl className="hosting-breakdown">
      <dt>{details ? t('Включено по тарифу за месяц', 'Included in the plan each month') : t('Месячный лимит UTC', 'Monthly limit (UTC)')}</dt><dd>{numberLabel(included, language)}</dd>
      {packRemaining !== undefined && <>
        <dt>{t('Осталось из включённых', 'Included tokens left')}</dt><dd>{numberLabel(includedRemaining, language)}</dd>
        <dt>{t('Осталось в пакетах', 'Tokens left in packs')}</dt><dd>{numberLabel(packRemaining, language)}</dd>
      </>}
      <dt>{t('Израсходовано за месяц', 'Used this month')}</dt><dd>{numberLabel(used, language)}</dd>
      <dt>{t('В резерве', 'Reserved')}</dt><dd>{numberLabel(reserved, language)}</dd>
    </dl>
    {packRestricted && <p className="hosting-warning" data-severity="near">
      {included === 0n ? t('Оплаченные токены сохранены. При нулевом лимите ИИ пакеты недоступны.', 'Paid tokens are retained. Packs are unavailable while the AI limit is zero.')
        : t('Оплаченные токены сохранены, но сейчас не входят в доступный остаток. Это возможно при сверке резервов по прежнему лимиту или в деморежиме.', 'Paid tokens are retained. The available balance can exclude them while reserves under a previous limit are reconciled or while demo mode is active.')}
    </p>}
    {warning !== null && <p className="hosting-warning" data-severity={warning === 100 ? 'limit' : 'near'}>
      {warning === 100 ? t('Включённые токены полностью потрачены или в резерве.', 'All included tokens are used or reserved.')
        : t(`С учётом резервов задействовано ${warning}% включённых токенов.`, `${warning}% of included tokens are used or reserved.`)}
    </p>}
    {requests === 0n && reservation > 0n && remaining < reservation && <p className="hosting-warning" data-severity="limit">
      {remaining > 0n ? t('Остатка не хватает для нового обращения.', 'The balance is too low for a new request.') : t('Сейчас нет доступных токенов для нового обращения.', 'No tokens are available for a new request.')}
    </p>}
    <p className="hosting-note"> {t(
      `Остаток показан после резервов. Для короткого текстового обращения резервируется ${numberLabel(reservation, language)} токенов. Оценка исходит из расхода ${numberLabel(average, language)} токенов на такое обращение. Для фото и других медиа действуют отдельные резервы. Фактический расход отображается после вызова.`,
      `The balance excludes reserved tokens. A short text request reserves ${numberLabel(reservation, language)} tokens. The estimate assumes ${numberLabel(average, language)} tokens per short request. Photos and other media have separate reserves. Actual usage appears after the request.`)}</p>
    <p className="hosting-note"> {t('Витрина и кабинет используют общий лимит магазина. Включённый остаток обновится',
      'The storefront and dashboard share the shop limit. Included tokens reset on')}{' '}
      <time dateTime={month.toISOString()}>{utcMonthDay.format(month)} {t('в', 'at')} 00:00 UTC</time>
      {t(', в том числе при годовой подписке.', ', including on annual subscriptions.')}</p>
  </section>;
}

function PlanComparison({ current, language }: { current: string } & Display) {
  const t = sellerText(language);
  const plans = [
    { code: 'free', sku: numberLabel(1000, language), orders: '100', tokens: numberLabel(50000, language), terms: invoiceAmount('0', false, language) },
    { code: 'pro', sku: numberLabel(100000, language), orders: numberLabel(5000, language), tokens: numberLabel(1000000, language), terms: t('Подписка по счёту', 'Invoiced subscription') },
    { code: 'enterprise', sku: t('По договору', 'By agreement'), orders: t('По договору', 'By agreement'), tokens: t('По договору', 'By agreement'), terms: t('Индивидуально', 'Custom terms') },
  ];
  return <section className="hosting-block" aria-labelledby="hosting-plans">
    <h3 id="hosting-plans">{t('Сравнение тарифов', 'Compare plans')}</h3>
    <div className="hosting-cards">
      {plans.map(plan => <article className="hosting-card" key={plan.code} data-current={plan.code === current}>
        <h4>{planLabels[plan.code]}</h4>
        <p className="hosting-plan-terms">{plan.terms}{plan.code === current && <>{t(' · Ваш тариф', ' · Your plan')}</>}</p>
        <dl>
          <div><dt>SKU</dt><dd>{plan.sku}</dd></div>
          <div><dt>{t('Заказов в месяц', 'Orders per month')}</dt><dd>{plan.orders}</dd></div>
          <div><dt>{t('Токенов в месяц', 'Tokens per month')}</dt><dd>{plan.tokens}</dd></div>
        </dl>
        {plan.code === 'free' && <p className="hosting-note">
           {t('Создание иллюстраций по тексту недоступно даже с пакетами ИИ. Описание и характеристики, анализ фото и обработка копии фото доступны, если действия включены, у вас есть доступ и хватает токенов.',
            'Generating illustrations from text is unavailable even with AI packs. Descriptions and specifications, photo analysis, and editing a copy of a photo are available when enabled, permitted, and within your token balance.')}
        </p>}
      </article>)}
    </div>
    <p className="hosting-note">{t('Показаны базовые квоты. Действующие лимиты вашего магазина указаны выше.', 'These are standard quotas. Your current shop limits are shown above.')}</p>
  </section>;
}

function SubscriptionOffers({ tenant, monthly, annual, invoices, canIssue, billingBlocked, language }: {
  tenant: string; monthly: ProQuote | null; annual: ProQuote | null; invoices?: HostingInvoice[]; canIssue: boolean; billingBlocked: boolean;
} & Display) {
  const t = sellerText(language);
  const saving = annualSavings(monthly, annual);
  const offers = [
    { term: t('На месяц', 'Monthly'), quote: monthly, submit: t('Выставить счёт за SaaS Pro', 'Issue a monthly SaaS Pro invoice'), saving: 0n },
    { term: t('На год', 'Annual'), quote: annual, submit: t('Выставить счёт за Pro на год', 'Issue an annual Pro invoice'), saving },
  ];
  const pending = invoices?.find(invoice => invoice.plan === 'pro' && invoice.period_status === 'unpaid' &&
    Date.parse(invoice.period_end) > Date.now());
  const scheduled = invoices?.find(invoice => invoice.plan === 'pro' && invoice.period_status === 'scheduled');
  const haveOffers = offers.some(({ quote }) => quote !== null);
  return <section className="hosting-block" aria-labelledby="hosting-pro-offers">
    <h3 id="hosting-pro-offers">{t('Счёт за Pro', 'Pro invoice')}</h3>
    <p className="hosting-invoice-feedback" role="status">{pending
      ? <>{t('Счёт', 'Invoice')} <a href="#hosting-invoices">{pending.external_number}</a> {t('на', 'for')} <Amount language={language} value={pending.amount_kopecks} />{' '}
          {billingBlocked ? t('числится неоплаченным.', 'is marked unpaid.') : t('ожидает оплаты.', 'is awaiting payment.')}</>
      : !haveOffers && scheduled
        ? <>{t('Оплаченный период Pro начнётся', 'The paid Pro period starts on')} <UtcTime language={language} value={scheduled.period_start} /> UTC.</>
        : !haveOffers && !billingBlocked ? t('Пока нет доступного предложения Pro.', 'No Pro offer is currently available.') : null}</p>
    {haveOffers && <>
      <div className="hosting-cards">
        {offers.map(({ term, quote, submit, saving }) => quote && <article className="hosting-card hosting-offer" key={term}>
          <h4>{term}</h4>
          <p className="hosting-price"><span className="hosting-amount">{invoiceAmount(quote.amount_kopecks, false, language)}</span></p>
          {saving > 0n && <p className="hosting-saving">{t('Экономия', 'Save')} <span className="hosting-amount">{invoiceAmount(saving, false, language)}</span>{' '}
            {t('по сравнению с 12 месячными платежами.', 'compared with 12 monthly payments.')}</p>}
          <p className="hosting-note"><UtcTime language={language} value={quote.period_start} /> — <UtcTime language={language} value={quote.period_end} /> UTC</p>
          {canIssue && <ActionForm action={requestProInvoice.bind(null, tenant)} submit={submit}>
            <input type="hidden" name="display_language" value={language} />
            <input type="hidden" name="amount_kopecks" value={quote.amount_kopecks} />
            <input type="hidden" name="period_start" value={quote.period_start} />
            <input type="hidden" name="period_end" value={quote.period_end} />
          </ActionForm>}
        </article>)}
      </div>
      <p className="hosting-note">{t('Тариф меняется после подтверждения оплаты оператором.', 'The plan changes after the operator confirms payment.')}</p>
    </>}
  </section>;
}

function AiPackInvoices({ invoices, language }: { invoices: AiPackInvoice[] } & Display) {
  const t = sellerText(language);
  const statuses = { issued: t('Ожидает оплаты', 'Awaiting payment'), paid: t('Оплачен', 'Paid') };
  return <>
    <h4 id="hosting-pack-invoices">{t('Счета за пакеты ИИ', 'AI pack invoices')}</h4>
    {invoices.length === 0 ? <p>{t('Счетов за пакеты пока нет.', 'There are no pack invoices yet.')}</p> : <>
    <div className="table-scroll hosting-pack-table" role="region" aria-labelledby="hosting-pack-invoices" tabIndex={0}>
      <table aria-labelledby="hosting-pack-invoices">
        <thead><tr>
          <th scope="col">{t('Номер', 'Invoice no.')}</th><th scope="col">{t('Токены', 'Tokens')}</th><th scope="col">{t('Сумма', 'Amount')}</th><th scope="col">{t('Статус', 'Status')}</th><th scope="col">{t('Оплачен (UTC)', 'Paid at (UTC)')}</th>
        </tr></thead>
        <tbody>{invoices.map(invoice => <tr key={invoice.id}>
          <th scope="row">{invoice.external_number}</th>
          <td>{numberLabel(BigInt(invoice.tokens), language)}</td>
          <td><Amount language={language} value={invoice.amount_kopecks} /></td>
          <td>{statuses[invoice.status]}</td>
          <td>{invoice.paid_at ? <UtcTime language={language} value={invoice.paid_at} /> : '—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <ul className="hosting-pack-list" role="list" aria-labelledby="hosting-pack-invoices">
      {invoices.map(invoice => <li key={invoice.id} className="hosting-card">
        <p className="hosting-pack-number"><strong>{invoice.external_number}</strong></p>
        <dl>
          <div><dt>{t('Статус', 'Status')}</dt><dd>{statuses[invoice.status]}</dd></div>
          <div><dt>{t('Токены', 'Tokens')}</dt><dd>{numberLabel(BigInt(invoice.tokens), language)}</dd></div>
          <div><dt>{t('Сумма', 'Amount')}</dt><dd><Amount language={language} value={invoice.amount_kopecks} /></dd></div>
          {invoice.paid_at && <div><dt>{t('Оплачен (UTC)', 'Paid at (UTC)')}</dt><dd><UtcTime language={language} value={invoice.paid_at} /></dd></div>}
        </dl>
      </li>)}
    </ul>
    </>}
  </>;
}

function AiPacks({ tenant, data, canIssue, billingBlocked, language }: { tenant: string; data: Hosting; canIssue: boolean; billingBlocked: boolean } & Display) {
  const t = sellerText(language);
  const offers = billingBlocked ? [] : data.ai_pack_offers?.filter(isAiPackOffer) ?? [];
  return <section className="hosting-block" aria-labelledby="hosting-ai-packs">
    <h3 id="hosting-ai-packs">{t('Пакеты ИИ', 'AI token packs')}</h3>
    {offers.length ? <>
      <div className="hosting-cards">
        {offers.map(offer => {
          const offerKey = JSON.stringify([tenant, offer.code, offer.tokens, offer.amount_kopecks]);
          return <article className="hosting-card hosting-offer" key={offerKey}>
            <h4>{numberLabel(BigInt(offer.tokens), language)} {t('токенов', 'tokens')}</h4>
            <p className="hosting-price"><span className="hosting-amount">{invoiceAmount(offer.amount_kopecks, false, language)}</span></p>
            {canIssue && <AiPackInvoiceForm language={language} tenant={tenant} offer={offer} initialRequestId={randomUUID()} />}
          </article>;
        })}
      </div>
      <p className="hosting-note">{t('Токены зачисляются после подтверждения оплаты. Неиспользованные оплаченные токены переносятся на следующий месяц.', 'Tokens are added after payment is confirmed. Unused paid tokens carry over to the next month.')}</p>
    </> : <p>{t('Новые пакеты сейчас недоступны.', 'New packs are currently unavailable.')}</p>}
    {data.ai_pack_invoices && <AiPackInvoices language={language} invoices={data.ai_pack_invoices} />}
  </section>;
}

function HostingInvoices({ invoices, language }: { invoices: HostingInvoice[] } & Display) {
  const t = sellerText(language);
  return <section className="hosting-block" aria-labelledby="hosting-invoices">
    <h3 id="hosting-invoices">{t('Счета за SaaS', 'SaaS invoices')}</h3>
    {invoices.length === 0 ? <p>{t('Счетов пока нет.', 'There are no invoices yet.')}</p> : <div className="table-scroll" role="region" aria-label={t('История счетов за SaaS', 'SaaS invoice history')} tabIndex={0}>
      <table aria-labelledby="hosting-invoices">
        <thead><tr>
          <th scope="col">{t('Номер', 'Invoice no.')}</th><th scope="col">{t('План', 'Plan')}</th><th scope="col">{t('Сумма', 'Amount')}</th>
          <th scope="col">{t('Период (UTC)', 'Period (UTC)')}</th><th scope="col">{t('Статус', 'Status')}</th>
        </tr></thead>
        <tbody>{invoices.map(invoice => <tr key={invoice.external_number}>
          <th scope="row">{invoice.external_number}</th>
          <td>{planLabels[invoice.plan] ?? invoice.plan}</td>
          <td><Amount language={language} value={invoice.amount_kopecks} /></td>
          <td><UtcTime language={language} value={invoice.period_start} /> — <UtcTime language={language} value={invoice.period_end} /></td>
          <td>{periodLabels[language][invoice.period_status]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

export function HostingPanel({ tenant, hosting, canIssue, billingBlocked, showLegalCheck, language }: {
  tenant: string; hosting: { data?: Hosting; error?: string }; canIssue: boolean; billingBlocked: boolean; showLegalCheck: boolean;
} & Display) {
  const t = sellerText(language);
  const { data } = hosting;
  return <section id="hosting" className="hosting-panel" lang={language} aria-labelledby="hosting-title">
    <h2 id="hosting-title">{t('Тариф SaaS', 'SaaS plan')}</h2>
    {billingBlocked && <div>
      <p role="status">{t(paidInvoicesUnavailable, 'New invoices are disabled.')}{' '}
        {t('Ранее выставленные счета остаются в истории.', 'Earlier invoices remain in your history.')}</p>
      {canIssue && <p>{t('Если платёж по старому счёту уже отправлен, сообщите оператору номер счёта для ручной сверки.', 'If you already paid an earlier invoice, give the operator its number for manual reconciliation.')}</p>}
    </div>}
    {showLegalCheck && <HostingLegalPanel language={language} key={tenant} tenant={tenant} />}
    {hosting.error && <p role="alert">{hosting.error}</p>}
    {data && <>
      <div className="hosting-current">
        <h3>{t('Текущий тариф', 'Current plan')} · {planLabels[data.plan] ?? data.plan}</h3>
        {data.period_end && <p>{t('Оплачен до', 'Paid through')} <UtcTime language={language} value={data.period_end} /> UTC</p>}
      </div>
      <dl className="hosting-metrics">
        <Quota language={language} label="SKU" used={data.sku_count} limit={data.sku_limit} />
        <Quota language={language} label={t('Заказы за месяц', 'Orders this month')} used={data.orders_count} limit={data.orders_limit} />
        <div className="hosting-metric"><dt>{t('Из них через агента', 'Of which agent orders')}</dt><dd><strong>{numberLabel(data.agent_orders_count, language)}</strong></dd></div>
      </dl>
      {data.assistant_budget && <IncludedAi language={language} budget={data.assistant_budget} details={data.assistant_details} />}
      <PlanComparison language={language} current={data.plan} />
      <SubscriptionOffers language={language} tenant={tenant} monthly={billingBlocked ? null : usableProQuote(data.pro_quote)}
        annual={billingBlocked ? null : usableProQuote(data.pro_annual_quote)}
        invoices={data.invoices} canIssue={canIssue} billingBlocked={billingBlocked} />
      {data.invoices && <HostingInvoices language={language} invoices={data.invoices} />}
      {(data.ai_pack_offers || data.ai_pack_invoices || data.assistant_details) &&
        <AiPacks language={language} tenant={tenant} data={data} canIssue={canIssue} billingBlocked={billingBlocked} />}
      {data.ai_usage && <AiUsagePanel language={language} usage={data.ai_usage} />}
    </>}
  </section>;
}
