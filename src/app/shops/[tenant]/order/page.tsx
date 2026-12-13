import Link from 'next/link';
import { ActionForm } from '../../../action-form';
import { changeShop } from '../../../actions';
import { marketplaceChannels, syncDetailOperations, validSyncId } from '../../../sync-detail-data';
import {
  checkAccess, core, CoreError, failure, nextFulfillment, orderChannel, orderChannels,
  orderStatusLabel, sellerToken, shopApi, shopHref, shopPageFilters, type ShopPageQuery,
} from '../../../core';

type SellerOrderDetail = {
  id: string;
  status: string;
  channel: string | null;
  total: string | null;
  currency: string | null;
  created_at: string | null;
  payment_status: string | null;
  refund_summary?: { currency: string; refunded_amount: string; pending_amount: string } | null;
  guest_email: string | null;
  guest_phone: string | null;
  shipping: { method: 'delivery' | 'pickup' | null; address: string | null; fee: string | null } | null;
  items: { offer_id: string; sku: string | null; title: string | null; qty: string; price: string | null }[];
};

const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const paymentLabels: Record<string, string> = {
  pending: 'Ожидает оплаты', requires_action: 'Нужно подтверждение', succeeded: 'Оплачен',
  cancelled: 'Отменён', failed: 'Не прошёл', refunded: 'Возвращён',
};

function refundAmount(amount: string, money: Intl.NumberFormat) {
  const parts = /^(\d+)\.(\d{2})$/.exec(amount);
  if (!parts || !/[1-9]/.test(amount)) return null;
  const [, rubles, kopecks] = parts;
  return money.formatToParts(BigInt(rubles))
    .map(({ type, value }) => type === 'fraction' ? kopecks : value).join('');
}

function RefundRows({ summary }: { summary: SellerOrderDetail['refund_summary'] }) {
  if (!summary || !/^[A-Z]{3}$/.test(summary.currency)) return null;
  const money = new Intl.NumberFormat('ru-RU', {
    style: 'currency', currency: summary.currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const refunded = refundAmount(summary.refunded_amount, money);
  const pending = refundAmount(summary.pending_amount, money);
  return <>
    {refunded && <><dt>Возвращено</dt><dd>{refunded}</dd></>}
    {pending && <><dt>Возврат в обработке</dt><dd>{pending}</dd></>}
  </>;
}

export default async function OrderPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<ShopPageQuery & { id?: string | string[] }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const filters = new URLSearchParams(shopPageFilters(query));
  const back = <Link href={`${shopHref(tenant)}?${filters}#orders`}>К заказам</Link>;

  async function loadOrder() {
    if (typeof query.id !== 'string' || !query.id || query.id.length > 64) throw new CoreError(400);
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'orders.read');
    const order = await core<SellerOrderDetail>(`${shopApi(tenant)}/orders/detail?${new URLSearchParams({ order_id: query.id })}`, { token });
    return { shop, order };
  }

  const result = await loadOrder().catch((error: unknown) => ({ error: failure(error) }));
  if ('error' in result) return <main><nav>{back}</nav><p role="alert">{result.error}</p></main>;
  const { shop, order } = result;
  const currency = order.currency && /^[A-Z]{3}$/.test(order.currency) ? order.currency : null;
  const money = new Intl.NumberFormat('ru-RU', currency
    ? { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const price = (amount: string | null) => amount === null ? '—' : money.format(Number(amount));
  const next = nextFulfillment(order.status, order.channel);
  const canFulfill = next && shop.operations.includes('orders.write') &&
    order.id !== '.' && order.id !== '..' && !/[/\\]/.test(order.id);
  const syncLink = order.channel && marketplaceChannels.includes(order.channel) &&
    validSyncId('order_id', order.id) && syncDetailOperations.every(operation => shop.operations.includes(operation))
    ? `${shopHref(tenant)}?${new URLSearchParams({ ...shopPageFilters(query), order_id: order.id,
      sync_channel: order.channel })}#marketplace-imports` : null;

  return <main className="order-detail">
    <nav>{back}</nav>
    <h1>Заказ {order.id}</h1>
    <p>{shop.name} · {order.channel ? (orderChannels[orderChannel(order.channel)] ?? order.channel) : 'Канал неизвестен'}</p>
    {syncLink && <p><Link href={syncLink} prefetch={false}>Детали сверки заказа</Link></p>}
    <section>
      <h2>Состояние заказа</h2>
      <dl>
        <dt>Статус</dt><dd>{orderStatusLabel(order.status)}</dd>
        {order.created_at && <>
          <dt>Создан</dt><dd><time dateTime={order.created_at}>{dates.format(new Date(order.created_at))} UTC</time></dd>
        </>}
        {order.payment_status && <>
          <dt>Оплата</dt><dd>{paymentLabels[order.payment_status] ?? order.payment_status}</dd>
        </>}
        <RefundRows summary={order.refund_summary} />
        <dt>Итого</dt><dd>{price(order.total)}</dd>
      </dl>
      {canFulfill && <ActionForm
        action={changeShop.bind(null, tenant, 'fulfillment')}
        submit={`Отметить «${orderStatusLabel(next)}»`}
      >
        <input type="hidden" name="order" value={order.id} />
        <input type="hidden" name="status" value={next} />
      </ActionForm>}
    </section>
    <section>
      <h2 id="order-items">Состав заказа</h2>
      {order.items.length === 0 ? <p>Позиции заказа отсутствуют.</p> : (
        <div className="table-scroll" role="region" aria-labelledby="order-items" tabIndex={0}>
          <table aria-labelledby="order-items">
            <thead><tr><th scope="col">Товар</th><th scope="col">SKU</th>
              <th scope="col">Количество</th><th scope="col">Цена за единицу</th></tr></thead>
            <tbody>{order.items.map((item, index) => (
              <tr key={index}><th scope="row">{item.title ?? item.offer_id}</th>
                <td>{item.sku ?? item.offer_id}</td><td>{quantity.format(Number(item.qty))}</td>
                <td>{price(item.price)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
    {(order.shipping || order.guest_email || order.guest_phone) && <section>
      <h2>Получение заказа</h2>
      <dl>
        {order.shipping?.method && <><dt>Способ</dt><dd>{order.shipping.method === 'pickup' ? 'Самовывоз' : 'Доставка'}</dd></>}
        {order.shipping?.address && <><dt>Адрес</dt><dd>{order.shipping.address}</dd></>}
        {order.shipping?.fee != null && <><dt>Стоимость доставки</dt><dd>{price(order.shipping.fee)}</dd></>}
        {order.guest_email && <><dt>Почта</dt><dd>{order.guest_email}</dd></>}
        {order.guest_phone && <><dt>Телефон</dt><dd>{order.guest_phone}</dd></>}
      </dl>
    </section>}
  </main>;
}
