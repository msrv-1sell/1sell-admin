export type AiUsage = {
  tokens: string;
  cost_microrubles: string;
  gitsell_credits?: string;
  unpriced_events?: string;
};

function usageCost(amount: bigint) {
  const fractional = (amount % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  const rubles = (amount / 1_000_000n).toLocaleString('ru-RU');
  return `${rubles}${fractional ? ',' + fractional : ''} ₽`;
}

export function AiUsagePanel({ usage }: { usage: AiUsage }) {
  const legacy = usage.gitsell_credits === undefined && usage.unpriced_events === undefined;
  const cost = BigInt(usage.cost_microrubles);
  const unpriced = usage.unpriced_events === undefined ? undefined : BigInt(usage.unpriced_events);
  const complete = unpriced === 0n;

  return <section className="hosting-block hosting-model-usage" aria-labelledby="ai-usage-title">
    <h3 id="ai-usage-title">Использование ИИ за месяц (UTC)</h3>
    <p className="hosting-note">Расчёт расхода модели. Суммы счетов за подписку и пакеты указаны в их историях.</p>
    <dl>
      <dt>Учтено ИИ-токенов за месяц</dt><dd>{BigInt(usage.tokens).toLocaleString('ru-RU')}</dd>
      {usage.gitsell_credits !== undefined && <>
        <dt>Учтено кредитов GitSell</dt><dd>{BigInt(usage.gitsell_credits).toLocaleString('ru-RU')}</dd>
      </>}
      <dt>{legacy ? 'Расходы на ИИ за месяц' : 'Расчётная стоимость использования'}</dt>
      <dd>{legacy || complete ? usageCost(cost) : 'Полная оценка недоступна'}</dd>
      {!legacy && !complete && cost > 0n && <>
        <dt>Известная часть стоимости</dt><dd>{usageCost(cost)}</dd>
      </>}
      {unpriced !== undefined && unpriced > 0n && <>
        <dt>События без оценки стоимости</dt><dd>{unpriced.toLocaleString('ru-RU')}</dd>
      </>}
    </dl>
  </section>;
}
