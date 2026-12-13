import { orderChannels } from './order-channels';
import { orderStatusLabel } from './order-status';
import type { SyncDetail } from './sync-detail-data';

type OneCExchange = {
  source: '1c';
  operation: string;
  last_attempt_at: string;
  last_success_at: string | null;
  last_http_status: number;
};

type MarketplaceExchange = {
  source: 'marketplace';
  channel: string;
  marketplace_operation: 'import' | 'sync_statuses' | 'push_statuses';
  status: 'pending' | 'running' | 'retry_scheduled' | 'succeeded' | 'failed';
  created_at: string;
  last_success_at: string | null;
  retry_at: string | null;
  reason: string | null;
  error_http_status: number | null;
  attempt: number;
  max_attempts: number;
  queued: number;
  running: number;
  retrying: number;
  last_success_counts: Record<string, number>;
};

export type SyncData = { block: 'sync'; detail?: false | null; records: (OneCExchange | MarketplaceExchange)[]; one_c_configured: boolean | null };

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const oneCOperations: Record<string, string> = {
  products: 'Товары', offers: 'Варианты', prices: 'Цены', stocks: 'Остатки', orders: 'Заказы',
  orders_export: 'Выгрузка заказов', order_statuses: 'Статусы заказов',
};
const marketplaceOperations = {
  import: 'Импорт заказов', sync_statuses: 'Сверка статусов', push_statuses: 'Отправка статусов',
};
const jobStates = {
  pending: 'В очереди', running: 'Выполняется', retry_scheduled: 'Назначен повтор',
  succeeded: 'Завершено', failed: 'Ошибка',
};
const reasons: Record<string, string> = {
  seller_binding_mismatch: 'Выбран другой кабинет продавца.',
  provider_or_core_unavailable: 'API площадки или 1sell временно недоступен.',
  provider_or_core_http_error: 'API площадки или 1sell вернул ошибку.',
  invalid_posting_or_mapping: 'Проверьте карту артикулов и данные отправления.',
  invalid_assembly_task_or_mapping: 'Проверьте карту вариантов и данные сборочного задания.',
  invalid_market_order_or_mapping: 'Проверьте карту предложений и данные заказа.',
  unsupported_marketplace_operation: 'Воркер не поддерживает эту операцию.',
  provider_action_unconfirmed: 'Площадка не подтвердила действие. Проверьте его в кабинете площадки.',
  lease_expired: 'Воркер не завершил задачу вовремя.',
};
const countNames: Record<string, string> = {
  orders: 'Получено заказов', present_after_conflict: 'Уже были в 1sell',
  updated: 'Обновлено', unchanged: 'Без изменений', stale: 'Пропущено устаревших', missing: 'Нет в 1sell',
};

function Time({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{date.format(new Date(value))} UTC</time> : <>—</>;
}

const outcomes = {
  updated: 'Статус обновлён',
  unchanged: 'Статус не изменился',
  stale: 'Устаревший статус пропущен',
};

export function SyncDetailReport({ report }: { report: SyncDetail }) {
  return <div aria-live="polite">
    {report.records.length === 0 ? <p>По этому фильтру заказы не найдены.</p> : <div className="table-scroll" tabIndex={0}>
      <table aria-label="Детали сверки заказов">
        <thead><tr>
          <th scope="col">Заказ</th><th scope="col">Канал</th><th scope="col">SKU</th>
          <th scope="col">Текущий статус в 1sell</th><th scope="col">Полученный статус</th>
          <th scope="col">Время обработки (UTC)</th><th scope="col">Исход сверки</th>
        </tr></thead>
        <tbody>{report.records.map(row => <tr key={JSON.stringify([row.order_id, row.sku])}>
          <th scope="row">{row.order_id}</th>
          <td>{Object.hasOwn(orderChannels, row.channel) ? orderChannels[row.channel] : row.channel}</td>
          <td>{row.sku ?? '—'}</td>
          <td>{orderStatusLabel(row.status)}</td>
          <td>{row.observed_status === null ? '—' : orderStatusLabel(row.observed_status)}</td>
          <td><Time value={row.observed_at} /></td>
          <td>{row.outcome === null ? 'Данных о сверке пока нет' : outcomes[row.outcome]}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {report.has_more && <p>Показана часть результатов. Уточните фильтр, чтобы сузить выборку.</p>}
  </div>;
}

export function SyncReport({ report }: { report: SyncData }) {
  const exchanges = report.records.filter(row => row.source === '1c');
  const jobs = report.records.filter(row => row.source === 'marketplace');
  return <>
    {report.one_c_configured !== null && <section aria-label="Обмен с 1С">
      <h3>Обмен с 1С</h3>
      {report.one_c_configured === false && <p>Для нового обмена с 1С нужен ключ с источником 1С.</p>}
      {exchanges.length === 0 ? <p>Запросов от 1С пока нет.</p> : <div className="table-scroll" tabIndex={0}>
        <table aria-label="Запросы 1С">
          <thead><tr>
            <th scope="col">Операция</th><th scope="col">Последний запрос</th>
            <th scope="col">Ответ Core</th><th scope="col">Последний ответ 2xx</th>
          </tr></thead>
          <tbody>{exchanges.map(row => <tr key={row.operation}>
            <th scope="row">{oneCOperations[row.operation] ?? row.operation}</th>
            <td><Time value={row.last_attempt_at} /></td>
            <td>HTTP {row.last_http_status}</td>
            <td><Time value={row.last_success_at} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>}
    <section aria-label="Обмен с маркетплейсами">
      <h3>Обмен с маркетплейсами</h3>
      {jobs.length === 0 ? <p>Заданий на обмен пока нет.</p> : <div className="table-scroll" tabIndex={0}>
        <table aria-label="Очередь маркетплейсов">
          <thead><tr>
            <th scope="col">Канал и операция</th><th scope="col">Очередь</th><th scope="col">Последнее задание</th>
            <th scope="col">Последний успешный проход</th>
          </tr></thead>
          <tbody>{jobs.map(job => <tr key={`${job.channel}:${job.marketplace_operation}`}>
            <th scope="row">{orderChannels[job.channel] ?? job.channel}<div>{marketplaceOperations[job.marketplace_operation]}</div></th>
            <td>
              <div>В очереди {job.queued}</div><div>В работе {job.running}</div><div>На повторе {job.retrying}</div>
            </td>
            <td>
              <strong>{jobStates[job.status]}</strong>
              <div><Time value={job.created_at} /></div>
              <div>Попыток {job.attempt} из {job.max_attempts}</div>
              {job.reason && reasons[job.reason] && <div>{reasons[job.reason]}</div>}
              {job.error_http_status !== null && <div>HTTP {job.error_http_status}</div>}
              {job.retry_at && <div>Повтор доступен с <Time value={job.retry_at} /></div>}
            </td>
            <td>
              <Time value={job.last_success_at} />
              {Object.entries(job.last_success_counts).map(([field, count]) =>
                countNames[field] && <div key={field}>{countNames[field]} {count}</div>)}
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
  </>;
}
