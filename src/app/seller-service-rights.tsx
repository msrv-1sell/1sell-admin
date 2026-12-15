import { sellerLegalContact } from './seller-onboarding-legal';
import type { SellerRestriction } from './seller-onboarding-legal-data';

const utcDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' });

function UtcDate({ value }: { value: string }) {
  return <time dateTime={value}>{utcDate.format(new Date(value))} UTC</time>;
}

export function SellerServiceRights({ restriction, exportHref }: { restriction?: SellerRestriction; exportHref?: string }) {
  const contact = sellerLegalContact();
  return <section id="seller-service-rights" aria-labelledby="seller-service-rights-title">
    <h2 id="seller-service-rights-title">Обращение к оператору и выход из сервиса</h2>
    {restriction?.kind === 'active' ? <div role="status" className="seller-onboarding-legal">
      <p><strong>Действует ограничение магазина</strong></p>
      <dl>
        <dt>Основание</dt><dd>{restriction.reason}</dd>
        <dt>Объём</dt><dd>Работа магазина</dd>
        <dt>Решение принято</dt><dd><UtcDate value={restriction.decidedAt} /></dd>
        <dt>Контрольный пересмотр</dt><dd><UtcDate value={restriction.reviewAt} /></dd>
      </dl>
    </div> : restriction?.kind === 'unknown' ?
      <p role="status">Не удалось загрузить сведения об ограничениях. Уточните статус у оператора.</p> :
      restriction?.kind === 'clear' && <p>По данным сервиса действующего ограничения нет.</p>}
    {contact ? <p>Чтобы подать жалобу, возразить против решения или предложить другие условия,
      <a href={contact} target="_blank" rel="noopener noreferrer"> свяжитесь с оператором по закрытому каналу</a>.
      Укажите, какое решение хотите пересмотреть. Не прикладывайте паспортные данные.</p> :
      <p>Канал обращения пока не настроен. Кабинет не принимает жалобы и документы.</p>}
    <p>{exportHref ? <a href={exportHref}>Открыть доступную выгрузку заказов</a> :
      'За доступной выгрузкой заказов обратитесь к владельцу магазина или сотруднику с правом выгрузки.'}
      {' '}Выгрузка охватывает доступные заказы.</p>
    <p>Перед прекращением работы сохраните доступную выгрузку и завершите обслуживание уже принятых заказов.
      Порядок прекращения договора и закрытия магазина согласуйте с оператором. Кнопка «Выйти» завершает текущий сеанс.</p>
  </section>;
}
