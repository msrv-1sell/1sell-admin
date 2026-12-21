import Link from 'next/link';
import { manualPaymentLabels, type ManualPaymentMethods } from './manual-payment-data';
import { setupSteps, nextSetupStep, type SetupStep, type ShopFacts, type ShopSignal } from './shop-workspace-data';

type Props = { href: string; onPrem: boolean; owner: boolean; facts: ShopFacts; operations: string[] };

const names: Record<SetupStep, string> = {
  sale: 'Реквизиты', catalog: 'Товары', appearance: 'Витрина', checkout: 'Оплата и доставка',
  trial: 'Проверка заказа', review: 'Проверка перед запуском',
};
const stepLabels: Partial<Record<SetupStep, string>> = { trial: 'Заказ', review: 'Готовность' };
const appearances = { published: 'Оформление опубликовано', draft: 'Есть черновик', default: 'Оформление по умолчанию', unknown: 'Статус не подтверждён' };
const profiles = { test: 'Тестовый профиль настроен', misconfigured: 'Требуется настройка', disabled: 'Выключен', unknown: 'Статус не подтверждён' };
const signal = (state: ShopSignal, positive: string, empty: string) => state === 'present' ? positive
  : state === 'empty' ? empty : 'Статус не подтверждён';

export function ShopOverview({ href, onPrem, owner, facts, operations }: Props) {
  const has = (operation: string) => operations.includes(operation);
  const step = nextSetupStep(facts, onPrem);
  const fresh = facts.products === 'empty';
  const action = owner && fresh && step === 'sale' && has('sale.manage') ? [href + '?step=sale#sale', 'Проверить реквизиты'] :
    fresh && has('catalog.write') ? ['#new-product', 'Добавить первый товар'] :
    has('orders.read') ? ['#orders', 'Открыть заказы'] : has('catalog.read') ? ['#catalog', 'Открыть каталог'] : null;
  const metrics = [
    has('catalog.read') && { label: 'Каталог', value: signal(facts.products, 'Товары добавлены', 'Каталог пуст'), href: '#catalog' },
    has('orders.read') && { label: 'Заказы с витрины', value: signal(facts.storefrontOrders, 'Есть заказы', 'Заказов ещё нет'), href: '#orders' },
    has('appearance.read') && { label: 'Витрина', value: appearances[facts.appearance], href: href + '/appearance' },
    !onPrem && has('sale.manage') && { label: 'Условия продажи', value: signal(facts.saleState, 'Опубликованы', 'Ожидают публикации'), href: '#sale' },
  ].filter(item => item !== false);
  return <section id="overview" className="shop-overview" aria-labelledby="shop-overview-title">
    <header className="shop-overview-header">
      <div>
        <h2 id="shop-overview-title">Обзор магазина</h2>
      </div>
      {action && !(owner && fresh) && <a className="shop-primary" href={action[0]}>{action[1]}</a>}
    </header>
    {owner && fresh && <aside className="shop-launch-callout shop-launch-first">
      <div><h3>Первый запуск</h3><p>Проверьте настройки и пройдите путь покупателя перед запуском.</p></div>
      <a className="shop-primary" href={href + '?step=' + step + '#first-steps'}>Начать настройку</a>
      {action && <a href={action[0]}>{action[1]}</a>}
    </aside>}
    {(metrics.length > 0 || has('integrations.manage')) && <ul className="shop-metrics">
      {metrics.map(item => <li key={item.label}>
        <a href={item.href} aria-label={item.label}><span>{item.label}</span><strong>{item.value}</strong></a>
      </li>)}
      {has('integrations.manage') && <li className="shop-provider-metric"><a href={href + '/integrations'} aria-label="Интеграции">
        <span>Интеграции</span>
        <strong>ЮKassa · {profiles[facts.payment]}</strong>
        <strong>СДЭК · {profiles[facts.carrier]}</strong>
      </a></li>}
    </ul>}
    {owner && !fresh && <aside className="shop-launch-callout">
      <div><h3>Первый запуск</h3><p>Проверьте настройки и пройдите путь покупателя перед запуском.</p></div>
      <a href={href + '?step=' + step + '#first-steps'}>Открыть мастер запуска</a>
    </aside>}
    {facts.storefront && <p><a href={facts.storefront} rel="noreferrer">Открыть витрину</a></p>}
  </section>;
}

export function ShopSetup({ href, onPrem, facts, operations, step, manualPaymentMethods, manualPaymentSettingsError }: Props & {
  step: SetupStep; manualPaymentMethods?: ManualPaymentMethods; manualPaymentSettingsError?: boolean;
}) {
  const has = (permission: string) => operations.includes(permission);
  const target = (to: SetupStep) => `${href}?step=${to}#first-steps`;
  const action = (anchor: string) => `${href}?step=${step}#${anchor}`;
  const index = setupSteps.indexOf(step);
  const statuses: Record<SetupStep, string> = {
    sale: onPrem ? 'Настраивается при установке' : signal(facts.saleState, 'Опубликованы', 'Ожидают публикации'),
    catalog: signal(facts.products, 'Товары добавлены', 'Каталог пуст'),
    appearance: appearances[facts.appearance],
    checkout: manualPaymentMethods ? 'Способы оплаты получены из настроек магазина' :
      manualPaymentSettingsError ? 'Настройки оплаты недоступны' : onPrem ? 'Проверить при необходимости' :
        facts.localShipping ? 'Указан способ получения' : 'Проверить способы получения',
    trial: 'Ручная проверка',
    review: 'Ручная проверка',
  };
  const verified = [
    !onPrem ? signal(facts.saleState, 'Реквизиты и условия опубликованы', 'Условия ещё не опубликованы') : null,
    signal(facts.products, 'В каталоге есть товары', 'Каталог пуст'),
    appearances[facts.appearance],
    facts.storefront ? 'Есть проверенная привязка домена' : facts.domainsKnown ? 'Проверенных привязок домена нет' : 'Привязка домена не подтверждена',
  ].filter(Boolean);

  return <section id="first-steps" className="shop-setup" aria-labelledby="shop-setup-title">
    <header><h2 id="shop-setup-title">Мастер запуска</h2><p>Шаг {index + 1} из {setupSteps.length}</p></header>
    <nav aria-label="Шаги настройки"><ol>
      {setupSteps.map(id => <li key={id}><a href={target(id)} aria-label={names[id]} aria-current={id === step ? 'step' : undefined}>
        {stepLabels[id] ?? names[id]}
      </a></li>)}
    </ol></nav>
    <div className="shop-setup-body">
      <h3>{names[step]}</h3>
      <p className="shop-step-status">{statuses[step]}</p>
      {step === 'sale' && (onPrem
        ? <p>Проверьте свои реквизиты и документы по инструкции установки. Кабинет не может подтвердить их состояние.</p>
        : <><p>Проверьте данные продавца, документы и способы получения в условиях продажи.</p>
          {has('sale.manage') && <a href={action('sale')} className="shop-primary">Открыть условия продажи</a>}</>)}
      {step === 'catalog' && <>
        <p>Товар в каталоге ещё не подтверждает доступную цену и остаток на витрине. Проверьте вариант товара.</p>
        <div className="shop-actions">
          {has('catalog.write') && <a href={action('new-product')} className="shop-primary">Добавить товар</a>}
          {has('catalog.read') && <a href={action('catalog')}>Открыть каталог</a>}
          {has('integrations.manage') && <Link href={href + '/integrations?center=1&setup=catalog'}>Способы импорта и обмена</Link>}
        </div>
      </>}
      {step === 'appearance' && <>
        <p>Проверьте предпросмотр. Если нужно изменить оформление, подготовьте черновик и опубликуйте его отдельным действием.</p>
        {has('appearance.read') && <Link className="shop-primary" href={href + '/appearance?setup=appearance'}>Открыть редактор витрины</Link>}
      </>}
      {step === 'checkout' && <>
        {manualPaymentMethods ? <>
          <p>Срок резерва отсчитывается от создания заказа. Сохранённые условия применяются к новым заказам.</p>
          <ul>{(Object.keys(manualPaymentLabels) as (keyof ManualPaymentMethods)[]).map(method => {
            const settings = manualPaymentMethods[method];
            return settings.enabled && <li key={method}>{manualPaymentLabels[method]} · резерв {settings.reserve_hours} ч</li>;
          })}</ul>
        </> : onPrem ? <p>Для локального пробного заказа платёжный провайдер не обязателен. Проверьте доступные способы получения на своей витрине.</p> :
          <p>Способы получения задаются в условиях продажи. Настроенный тестовый профиль не подтверждает доступность внешнего сервиса.</p>}
        {has('integrations.manage') && <dl className="shop-provider-summary">
          <div><dt>ЮKassa</dt><dd>{profiles[facts.payment]}</dd></div><div><dt>СДЭК</dt><dd>{profiles[facts.carrier]}</dd></div>
        </dl>}
        <div className="shop-actions">
          {manualPaymentMethods && <a className="shop-primary" href={action('manual-payment-settings')}>Настроить оплату и резерв</a>}
          {manualPaymentSettingsError && <a href={action('manual-payment-settings')}>Проверить состояние настроек оплаты</a>}
          {!onPrem && has('sale.manage') && <a href={action('sale')}>Открыть условия доставки</a>}
          {has('integrations.manage') && <Link href={href + '/integrations?view=connected&setup=checkout'}>Открыть настройки провайдеров</Link>}
        </div>
      </>}
      {step === 'trial' && <>
        <p>Откройте товар, положите его в корзину и проверьте способы получения на форме оформления. На рабочей витрине остановитесь до отправки. Отправляйте пробный заказ только в изолированном магазине с синтетическими данными.</p>
        <p>{facts.storefrontOrders === 'present' ? 'Заказ с витрины есть. Core не сообщает, был ли он пробным.' :
          'Результат пробного заказа автоматически не подтверждается.'}</p>
        <div className="shop-actions">
          {facts.storefront && <a href={facts.storefront} rel="noreferrer">Открыть витрину</a>}
          {has('orders.read') && <a href={action('orders')}>Проверить список заказов</a>}
        </div>
        {!facts.storefront && <p>{onPrem ? 'Адрес витрины указан в настройках вашей установки. Уточните его у оператора.'
          : 'Используйте проверенный домен текущего магазина. Если привязки нет, обратитесь к оператору.'}</p>}
      </>}
      {step === 'review' && <>
        <ul>{verified.map(item => <li key={item}>{item}</li>)}</ul>
        {!onPrem && has('integrations.manage') && <p>Профили оплаты и доставки: ЮKassa — {profiles[facts.payment]}, СДЭК — {profiles[facts.carrier]}.</p>}
        <p>Перед публикацией вручную проверьте доступность адреса, товар в наличии и путь оформления. Кабинет не публикует магазин из мастера.</p>
        {has('appearance.read') && <Link href={href + '/appearance?setup=review'}>Открыть предпросмотр и публикацию оформления</Link>}
      </>}
    </div>
    <footer>
      {index > 0 && <a href={target(setupSteps[index - 1])}>Назад</a>}
      <a href="#overview">Закрыть мастер</a>
      {index < setupSteps.length - 1 && <a className="shop-primary" href={target(setupSteps[index + 1])}>Дальше</a>}
    </footer>
  </section>;
}
