'use client';

import { useActionState } from 'react';
import { orderChannels } from './order-channels';
import { marketplaceChannels } from './sync-detail-data';
import { manageSyncRetry } from './sync-retry-actions';
import type { SyncRetryResult } from './sync-retry-core';

const states = {
  pending: 'Ожидает подтверждения', expired: 'Срок истёк', stale: 'Устарело', queued: 'В очереди',
};
const sources = { cabinet: 'Кабинет продавца', mcp: 'MCP' };
const utcDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' });

function UtcTime({ value, label }: { value: string; label?: string }) {
  const clock = /T(\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:Z|\+00:00)$/.exec(value)?.[1];
  const day = clock && utcDate.format(new Date(value)).replace(/\sг\.$/u, '');
  return <time dateTime={value}>
    {label && `${label}\u00a0`}
    {clock ? <>{day}<span className="sync-retry-clock">{clock} UTC</span></> : value}
  </time>;
}

export function SyncRetryPanel({ tenant, initial }: { tenant: string; initial: SyncRetryResult }) {
  const [result, dispatch, pending] = useActionState(manageSyncRetry.bind(null, tenant), initial);
  return <section aria-labelledby="sync-retry-title">
    <h3 id="sync-retry-title">Повтор сверки статусов</h3>
    <p>Повторная сверка может обновить статусы заказов магазина по данным маркетплейса. Она не отправляет статусы на площадку.</p>
    <p>Предложение действует 10 минут. Подтвердить его может владелец в кабинете.</p>
    <p>Журнал показывает постановку в очередь. Результат выполнения смотрите в разделе «Синхронизации».</p>
    {!result.denied && <form action={dispatch}>
      <input type="hidden" name="operation" value="preview" />
      <fieldset disabled={pending}>
        <label>Маркетплейс <select name="channel" required defaultValue="">
          <option value="" disabled>Выберите канал</option>
          {marketplaceChannels.map(channel => <option key={channel} value={channel}>{orderChannels[channel]}</option>)}
        </select></label>
        <button type="submit">Подготовить предложение</button>
      </fieldset>
    </form>}
    <form action={dispatch}>
      <input type="hidden" name="operation" value="list" />
      <button type="submit" disabled={pending}>Обновить журнал</button>
    </form>
    <div className="sync-retry-feedback" role="status">{pending ? 'Обновляем журнал…' : result.message}</div>
    {!pending && result.error && <p role="alert">{result.error}</p>}
    {!pending && result.records && <>
      <h4 id="sync-retry-journal">Журнал предложений</h4>
      {result.records.length === 0 ? <p>Предложений повтора пока нет.</p> :
        <div className="table-scroll" role="region" aria-labelledby="sync-retry-journal" tabIndex={0}>
          <table className="sync-retry-journal" aria-labelledby="sync-retry-journal">
            <thead><tr>
              <th scope="col">Канал</th><th scope="col">Окно сверки</th><th scope="col">Создано</th>
              <th scope="col">Действует до</th><th scope="col">Источник предложения</th>
              <th scope="col">Состояние и подтверждение</th>
            </tr></thead>
            <tbody>{result.records.map(row => <tr key={row.id}>
              <th scope="row" className="sync-retry-channel">{Object.hasOwn(orderChannels, row.channel) ? orderChannels[row.channel] : row.channel}</th>
              <td className="sync-retry-window">
                <UtcTime label="С" value={row.since} /><UtcTime label="До" value={row.until} />
              </td>
              <td><UtcTime value={row.created_at} /></td>
              <td><UtcTime value={row.expires_at} /></td>
              <td>{sources[row.source]}</td>
              <td>{states[row.state]}
                {row.confirmed_at && <div>Подтверждено <UtcTime value={row.confirmed_at} /></div>}
                {row.state === 'pending' && <form action={dispatch}>
                  <input type="hidden" name="operation" value="confirm" />
                  <input type="hidden" name="proposal" value={row.id} />
                  <button type="submit">Подтвердить повтор</button>
                </form>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
    </>}
  </section>;
}
