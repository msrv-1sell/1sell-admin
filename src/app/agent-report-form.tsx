'use client';

import { startTransition, useActionState, useState } from 'react';
import { requestAgentReport } from './actions';
import type { FormResult } from './actions';
import { agentBlocks, isAgentReadBlock, type AgentSettings } from './agent-panel-data';
import { type AppearanceEditor } from './appearance-data';
import { SyncDetailReport, SyncReport } from './sync-report';
import { SyncLookupFields } from './sync-detail-search';
import { syncDetailBlocks } from './sync-detail-data';
import { externalOrderAmount, isExternalOrderSource, orderSourceLabel } from './order-channels';

const stateLabels: Record<string, string> = {
  pending: 'В очереди', running: 'Выполняется', retry_scheduled: 'Назначен повтор', succeeded: 'Завершён',
  failed: 'Ошибка', new: 'Новый', paid: 'Оплачен', packed: 'Упакован', shipped: 'Отправлен',
  delivered: 'Доставлен', cancelled: 'Отменён', returned: 'Возвращён', processing: 'На сборке',
};
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
function value(value: unknown) { return typeof value === 'string' || typeof value === 'number' ? String(value) : '—'; }
function time(value: unknown) { return typeof value === 'string' ? `${date.format(new Date(value))} UTC` : '—'; }

export function AgentReportForm({ tenant, settings, orderNames }: {
  tenant: string; settings: AgentSettings; orderNames: Record<string, string>;
}) {
  const [result, dispatch, pending] = useActionState(requestAgentReport.bind(null, tenant), { message: '' } as FormResult);
  const [block, setBlock] = useState(settings.can_ask ? 'question' : settings.available.find(isAgentReadBlock) ?? '');
  const [edited, setEdited] = useState(false);
  const canReadDetails = syncDetailBlocks.every(block => settings.available.includes(block));
  const report = !edited && !pending ? result.agentReport : undefined;
  const design = report?.block === 'appearance' ? report.records[0] as Partial<AppearanceEditor> : undefined;
  const columns = report?.block === 'catalog' ? ['Товар', 'Внешний ID', 'Категория', 'Мин. цена']
    : ['Заказ', 'Канал', 'Статус', 'Сумма', 'Создан'];

  return <>
    <form action={dispatch} onChange={() => setEdited(true)} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setEdited(false);
      startTransition(() => dispatch(data));
    }}>
      <fieldset disabled={pending}>
        <label>Что показать <select name="block" value={block} onChange={event => setBlock(event.target.value)}>
          {(settings.can_ask || canReadDetails) && <option value="question">
            {settings.can_ask ? 'Выбрать блок по вопросу' : 'Сверка по точному запросу'}
          </option>}
          {settings.available.filter(isAgentReadBlock)
            .map(block => <option key={block} value={block}>{agentBlocks[block]}</option>)}
          {canReadDetails && <option value="sync_details">Детали сверки заказов</option>}
        </select></label>
        {block === 'sync_details' ? <SyncLookupFields /> :
          <label>{settings.can_ask ? 'Вопрос или поиск' : block === 'question' ? 'Запрос сверки' : 'Поиск в каталоге'}
            <input key={block} name="query" maxLength={240} placeholder={block === 'question' && canReadDetails ? 'Сверка order_id=…'
              : settings.can_ask ? 'Что с обменом с 1С?' : 'Название, внешний ID или SKU'} />
          </label>}
        <button type="submit">{pending ? 'Получаем данные…' : 'Показать данные'}</button>
      </fieldset>
    </form>
    {!edited && !pending && result.message && <p role="alert">{result.message}</p>}
    {report && <section aria-label={`Отчёт · ${agentBlocks[report.block]}`} aria-live="polite">
      {report.block !== 'sync' && <h3>{agentBlocks[report.block]}</h3>}
      {report.block === 'sync' ? (report.detail === true ? <SyncDetailReport report={report} /> : <SyncReport report={report} />) : design ? <dl>
        <dt>Опубликовано</dt><dd>{design.published?.brand ?? design.published?.headline ?? 'Стандартное оформление'}</dd>
        <dt>Черновик</dt><dd>{design.draft ? design.draft.brand ?? design.draft.headline ?? 'Сохранён' : 'Пока нет'}</dd>
      </dl> : report.records.length === 0 ? <p>Записей пока нет.</p> : <div className="table-scroll" tabIndex={0}>
        <table>
          <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{report.records.map((row, index) => {
            const channel = typeof row.channel === 'string' ? row.channel : null;
            const external = isExternalOrderSource(channel);
            const cells = report.block === 'catalog' ? [value(row.title), value(row.external_id), value(row.category_title),
              row.min_price == null ? '—' : rubles.format(Number(row.min_price))]
              : [value(row.id), channel ? orderSourceLabel(channel, orderNames) : '—',
                stateLabels[value(row.status)] ?? value(row.status),
                external ? externalOrderAmount(row.total, row.currency) : value(row.total), time(row.created_at)];
            return <tr key={String(row.id ?? row.operation ?? row.channel ?? index)}>
              {cells.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}
            </tr>;
          })}</tbody>
        </table>
      </div>}
    </section>}
  </>;
}
