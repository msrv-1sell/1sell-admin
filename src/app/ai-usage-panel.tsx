import { sellerText, type SellerLanguage } from './seller-language';

export type AiUsage = {
  tokens: string;
  cost_microrubles: string;
  gitsell_credits?: string;
  unpriced_events?: string;
};

function usageCost(amount: bigint, locale: string, language: SellerLanguage) {
  const fractional = (amount % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  const rubles = (amount / 1_000_000n).toLocaleString(locale);
  const separator = language === 'en' ? '.' : ',';
  return `${rubles}${fractional ? separator + fractional : ''} ${language === 'en' ? 'RUB' : '₽'}`;
}

export function AiUsagePanel({ usage, language }: { usage: AiUsage; language: SellerLanguage }) {
  const t = sellerText(language);
  const locale = language === 'en' ? 'en-GB' : 'ru-RU';
  const legacy = usage.gitsell_credits === undefined && usage.unpriced_events === undefined;
  const cost = BigInt(usage.cost_microrubles);
  const unpriced = usage.unpriced_events === undefined ? undefined : BigInt(usage.unpriced_events);
  const complete = unpriced === 0n;

  return <section className="hosting-block hosting-model-usage" aria-labelledby="ai-usage-title">
    <h3 id="ai-usage-title">{t('Использование ИИ за месяц (UTC)', 'Monthly AI usage (UTC)')}</h3>
    <p className="hosting-note">{t('Расчёт расхода модели. Суммы счетов за подписку и пакеты указаны в их историях.',
      'Estimated model usage costs. See the separate invoice histories for subscription and pack amounts.')}</p>
    <dl>
      <dt>{t('Учтено ИИ-токенов за месяц', 'AI tokens recorded this month')}</dt><dd>{BigInt(usage.tokens).toLocaleString(locale)}</dd>
      {usage.gitsell_credits !== undefined && <>
        <dt>{t('Учтено кредитов GitSell', 'GitSell credits recorded')}</dt><dd>{BigInt(usage.gitsell_credits).toLocaleString(locale)}</dd>
      </>}
      <dt>{legacy ? t('Расходы на ИИ за месяц', 'Monthly AI costs') : t('Расчётная стоимость использования', 'Estimated usage cost')}</dt>
      <dd>{legacy || complete ? usageCost(cost, locale, language) : t('Полная оценка недоступна', 'Full estimate unavailable')}</dd>
      {!legacy && !complete && cost > 0n && <>
        <dt>{t('Известная часть стоимости', 'Known portion of the cost')}</dt><dd>{usageCost(cost, locale, language)}</dd>
      </>}
      {unpriced !== undefined && unpriced > 0n && <>
        <dt>{t('События без оценки стоимости', 'Events without a cost estimate')}</dt><dd>{unpriced.toLocaleString(locale)}</dd>
      </>}
    </dl>
  </section>;
}
