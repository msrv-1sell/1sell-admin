'use client';

import { useState } from 'react';
import { orderChannels } from './order-channels';
import { marketplaceChannels, syncIdLengths, type SyncCriterion, type SyncFilters } from './sync-detail-data';
import { SyncDetailReport } from './sync-report';
import type { SyncDetail } from './sync-detail-data';

export function SyncLookupFields({ filters }: { filters?: SyncFilters | null }) {
  const [criterion, setCriterion] = useState<SyncCriterion>(filters?.sku ? 'sku' : 'order_id');
  const [value, setValue] = useState(filters?.order_id ?? filters?.sku ?? '');
  const [channel, setChannel] = useState(filters?.channel ?? '');
  const [limit, setLimit] = useState(String(filters?.limit ?? 10));
  return <>
    <label>Искать по <select value={criterion} onChange={event => {
      setCriterion(event.target.value === 'sku' ? 'sku' : 'order_id');
      setValue('');
    }}>
      <option value="order_id">Номер заказа</option>
      <option value="sku">SKU</option>
    </select></label>
    <label>{criterion === 'order_id' ? 'Номер заказа' : 'SKU'} <input name={criterion} required
      pattern={String.raw`(?=.*\S).{1,${syncIdLengths[criterion]}}`}
      title={`До ${syncIdLengths[criterion]} символов. Введите значение для поиска.`}
      value={value} onChange={event => setValue(event.target.value)} /></label>
    <label>Канал <select name="sync_channel" value={channel} onChange={event => setChannel(event.target.value)}>
      <option value="">Все маркетплейсы</option>
      {marketplaceChannels.map(channel => <option key={channel} value={channel}>{orderChannels[channel]}</option>)}
    </select></label>
    <label>Строк в выборке <input type="number" name="sync_limit" min={1} max={20} value={limit}
      onChange={event => setLimit(event.target.value)} /></label>
  </>;
}

export function SyncDetailSearch({ href, shopFilters, filters, report, error }: {
  href: string; shopFilters: Record<string, string>; filters?: SyncFilters | null; report?: SyncDetail; error?: string;
}) {
  const [edited, setEdited] = useState(false);
  return <>
    <h3>Детали сверки заказов</h3>
    <form action={`${href}#marketplace-imports`} method="get" onChange={() => setEdited(true)} onSubmit={() => setEdited(true)}>
      {Object.entries(shopFilters).map(([name, value]) => value && <input key={name} type="hidden" name={name} value={value} />)}
      <fieldset>
        <SyncLookupFields filters={filters} />
        <button type="submit">Найти детали сверки</button>
      </fieldset>
    </form>
    {!edited && <>
      {error && <p role="alert">{error}</p>}
      {report && <SyncDetailReport report={report} />}
    </>}
  </>;
}
