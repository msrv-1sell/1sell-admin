import { sellerLegalContact } from './seller-onboarding-legal';
import type { SellerRestriction } from './seller-onboarding-legal-data';
import { sellerText, type SellerLanguage } from './seller-language';

const utcDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' });

function UtcDate({ value }: { value: string }) {
  return <time dateTime={value}>{utcDate.format(new Date(value))} UTC</time>;
}

export function SellerServiceRights({ restriction, exportHref, language = 'ru' }: {
  restriction?: SellerRestriction; exportHref?: string; language?: SellerLanguage;
}) {
  const t = sellerText(language);
  const contact = sellerLegalContact();
  return <section id="seller-service-rights" aria-labelledby="seller-service-rights-title">
    <h2 id="seller-service-rights-title">{t('Обращение к оператору и выход из сервиса', 'Contact the operator or leave the service')}</h2>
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
    {contact ? <p>{t('Чтобы подать жалобу, возразить против решения или предложить другие условия,',
      'To make a complaint, challenge a decision, or propose different terms,')}{' '}
      <a href={contact} target="_blank" rel="noopener noreferrer">{t('свяжитесь с оператором по закрытому каналу', 'contact the operator through the private channel')}</a>.
      {' '}{t('Укажите, какое решение хотите пересмотреть. Не прикладывайте паспортные данные.',
        'Identify the decision you want reviewed. Leave out passport details.')}</p> :
      <p>{t('Канал обращения пока не настроен. Кабинет не принимает жалобы и документы.',
        'A contact channel has yet to be set up. The dashboard cannot receive complaints or documents.')}</p>}
    <p>{exportHref ? <a href={exportHref}>{t('Открыть доступную выгрузку заказов', 'Open the available order export')}</a> :
      t('За доступной выгрузкой заказов обратитесь к владельцу магазина или сотруднику с правом выгрузки.',
        'Ask the shop owner or a staff member with export permission for a copy of the available orders.')}
      {' '}{t('Выгрузка охватывает доступные заказы.', 'The export includes the orders you have access to.')}</p>
    <p>{t('Перед прекращением работы сохраните доступную выгрузку и завершите обслуживание уже принятых заказов. Порядок прекращения договора и закрытия магазина согласуйте с оператором. Кнопка «Выйти» завершает текущий сеанс.',
      'Before leaving the service, save the available export and finish handling orders you have accepted. Agree the steps for ending the agreement and closing the shop with the operator. Sign out ends the current session.')}</p>
  </section>;
}
