import Link from 'next/link';
import { checkAccess, core, CoreError, failure, sellerToken, shopApi, shopHref } from '../../../core';
import { PaymentDiscrepancyFilters } from './filters';

type Query = Partial<Record<'state' | 'order_id' | 'limit', string | string[]>>;
type DiscrepancyList = {
  records: {
    order_id: string;
    operation: 'payment' | 'refund';
    reason: 'invalid_response';
    first_seen_at: string;
    last_seen_at: string;
    resolved_at: string | null;
  }[];
  has_more: boolean;
};

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' });
const operationLabels = { payment: 'Оплата', refund: 'Возврат' };
const defaultFilters = { state: 'open', orderId: '', limit: 20 } as const;

function parseFilters({ state = defaultFilters.state, order_id = defaultFilters.orderId, limit = String(defaultFilters.limit) }: Query):
  { state: 'open' | 'resolved'; orderId: string; limit: number } | null {
  if ((state !== 'open' && state !== 'resolved') || typeof order_id !== 'string' ||
    (order_id !== '' && (!/\S/u.test(order_id) || Array.from(order_id).length > 64)) ||
    typeof limit !== 'string' || !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 50) {
    return null;
  }
  return { state, orderId: order_id, limit: Number(limit) };
}

function DateCell({ value }: { value: string | null }) {
  if (!value) return <>—</>;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? <>—</> : <time dateTime={value}>{date.format(timestamp)}</time>;
}

export default async function PaymentDiscrepanciesPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<Query>;
}) {
  const { tenant } = await params;
  const href = shopHref(tenant);
  const back = <nav><Link href={href}>К магазину</Link></nav>;
  const query = await searchParams;
  const filters = parseFilters(query);

  async function load() {
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'billing.manage');
    if (shop.role !== 'owner' || !shop.operations.includes('billing.manage') || shop.tenant_id !== tenant) {
      throw new CoreError(403);
    }
    if (!filters) return { shopName: shop.name, error: 'Проверьте фильтры журнала. Номер заказа — до 64 символов, лимит — от 1 до 50.' };
    const upstream = new URLSearchParams({ state: filters.state, limit: String(filters.limit) });
    if (filters.orderId) upstream.set('order_id', filters.orderId);
    try {
      return { shopName: shop.name, data: await core<DiscrepancyList>(`${shopApi(tenant)}/payment-discrepancies?${upstream}`, { token }) };
    } catch (error) {
      if (error instanceof CoreError && [401, 403, 404].includes(error.status)) throw error;
      return { shopName: shop.name, error: failure(error) };
    }
  }

  const result = await load().catch((error: unknown) => ({ accessError: failure(error) }));
  if ('accessError' in result) return <main>{back}<p role="alert">{result.accessError}</p></main>;
  const { state, orderId, limit } = filters ?? defaultFilters;
  const data = result.data;
  const open = state === 'open';

  return <main>
    {back}
    <h1>Журнал расхождений платежей и возвратов</h1>
    <p>{result.shopName}</p>
    <p>Журнал фиксирует расхождения, когда при повторной сверке ответ тестовой ЮKassa не удалось сопоставить с операцией.
      Статус оплаты и суммы возврата указаны в карточке заказа.</p>
    <PaymentDiscrepancyFilters key={JSON.stringify([tenant, query.state, query.order_id, query.limit])}
      href={`${href}/payment-discrepancies`} state={state} orderId={orderId} limit={limit}>
      {result.error && <p role="alert">{result.error}</p>}
      {data && <section aria-labelledby="payment-discrepancy-results">
        <h2 id="payment-discrepancy-results">{open ? 'Открытые расхождения' : 'Устранённые расхождения'}</h2>
        {!open && <p>Расхождение переходит в этот список после достоверного ответа по той же операции.</p>}
        {data.records.length === 0 ? <p>{orderId
          ? (open ? 'По этому заказу нет открытых расхождений.' : 'По этому заказу нет устранённых расхождений.')
          : (open ? 'Открытых расхождений нет.' : 'Устранённых расхождений пока нет.')}</p> :
          <div className="table-scroll" role="region" aria-labelledby="payment-discrepancy-results" tabIndex={0}>
            <table aria-labelledby="payment-discrepancy-results">
              <thead><tr>
                <th scope="col">Заказ</th><th scope="col">Операция</th><th scope="col">Расхождение</th>
                <th scope="col">Впервые обнаружено (UTC)</th><th scope="col">Последнее обнаружение (UTC)</th>
                <th scope="col">Устранено (UTC)</th>
              </tr></thead>
              <tbody>{data.records.map(row => <tr key={JSON.stringify([row.order_id, row.operation, row.first_seen_at])}>
                <th scope="row"><Link href={`${href}/order?${new URLSearchParams({ id: row.order_id })}`} prefetch={false}>
                  {row.order_id}
                </Link></th>
                <td>{operationLabels[row.operation]}</td>
                <td>{row.reason === 'invalid_response' ? 'Не удалось сопоставить ответ' : 'Причина недоступна'}</td>
                <td><DateCell value={row.first_seen_at} /></td><td><DateCell value={row.last_seen_at} /></td>
                <td><DateCell value={row.resolved_at} /></td>
              </tr>)}</tbody>
            </table>
          </div>}
        {data.has_more && <p>Достигнут лимит выборки ({limit}). Уточните номер заказа, чтобы сузить выборку.</p>}
      </section>}
    </PaymentDiscrepancyFilters>
  </main>;
}
