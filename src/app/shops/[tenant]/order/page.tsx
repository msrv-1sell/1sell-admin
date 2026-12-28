import { AdapterRefundPanel, CarrierShipmentPanel } from '../../../integrations/checkout-adapter-order';
import { formatAdapterMoney, projectCarrierOrder, sellerItemMoney, sellerOrderMoney } from '../../../integrations/checkout-adapter-order-data';
import { adapterRefundScope, readAdapterRefunds, readOrderFiscalState } from '../../../integrations/checkout-adapter-order-server';
import { checkoutAdaptersEnabled } from '../../../integrations/checkout-adapter-server';
import { OrderFiscalPanel } from '../../../integrations/order-fiscal-panel';
import Link from 'next/link';
import { ActionForm } from '../../../action-form';
import { changeShop } from '../../../actions';
import { isOnPremInstallation } from '../../../installation-mode';
import { fiscalRefundOrderId } from '../../../fiscal-refund-data';
import { FiscalRefundRecoveryCleanup } from '../../../fiscal-refund-recovery-cleanup';
import { canWriteFiscalRefund, fiscalRefundRecoveryScope, readFiscalRefunds } from '../../../fiscal-refund-server';
import { orderChannelNames } from '../../../integrations/local-registry';
import { readShipment } from '../../../integrations/cdek-shipment-server';
import { confirmOrderManualPayment } from '../../../manual-payment-actions';
import { formatManualPaymentAmount } from '../../../manual-payment-data';
import { isOrderOwner, hasManualCheckout, readOrderManualPayment } from '../../../manual-payment-server';
import { additionalOrderReadChannels, canReadOrderSource, orderReadFilter, orderSourceLabel } from '../../../order-channels';
import { marketplaceChannels, syncDetailOperations, validSyncId } from '../../../sync-detail-data';
import { sellerLanguage } from '../../../seller-language';
import { isUtcWireDate } from '../../../utc-wire-date';
import {
  checkAccess, core, CoreError, failure, nextFulfillment,
  orderStatusLabel, sellerToken, shopApi, shopHref, shopPageFilters, type ShopPageQuery,
} from '../../../core';
import { FiscalRefundPanel } from './fiscal-refund-panel';
import { ShipmentPanel } from './shipment-panel';
import { ReservedPackingForm } from './reserved-packing-form';
import { ManualPaymentConfirmation } from './manual-payment-confirmation';
import { ManualPaymentSummary } from './manual-payment-summary';

type SellerOrderDetail = {
  id: string;
  status: string;
  channel: string | null;
  total: string | null;
  money?: unknown;
  currency: string | null;
  created_at: string | null;
  payment_status: string | null;
  refund_summary?: { currency: string; refunded_amount: string; pending_amount: string } | null;
  guest_email: string | null;
  guest_phone: string | null;
  shipping: {
    method: 'delivery' | 'pickup' | 'carrier' | null;
    address: string | { display: string } | null;
    fee: string | null;
    money?: unknown;
    provider?: 'cdek';
    pickup_point_code?: string | null;
  } | null;
  items: { offer_id: string; sku: string | null; title: string | null; qty: string; price: string | null }[];
};

const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const quantity = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });
const deliveryRubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const shippingMethods = { pickup: 'Самовывоз', delivery: 'Доставка', carrier: 'Доставка перевозчиком' };
const paymentLabels: Record<string, string> = {
  pending: 'Ожидает оплаты', requires_action: 'Нужно подтверждение', succeeded: 'Оплачен',
  cancelled: 'Отменён', failed: 'Не прошёл', refunded: 'Возвращён',
};

async function readPackingEligibility(tenant: string, orderId: string, token: string) {
  const query = new URLSearchParams({ order_id: orderId });
  const eligibility = await core<{ can_pack?: unknown; expires_at?: unknown } | null>(
    `${shopApi(tenant)}/orders/packing-eligibility?${query}`, { token, timeout: 3000 },
  );
  if (eligibility?.can_pack === true && (eligibility.expires_at === null || isUtcWireDate(eligibility.expires_at))) {
    return { expiresAt: eligibility.expires_at };
  }
  return null;
}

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
  const back = (additional: readonly string[] = []) => {
    const channel = orderReadFilter(query.channel, additional);
    const filters = new URLSearchParams({ ...shopPageFilters(query), channel: channel ?? '!' });
    return <Link href={`${shopHref(tenant)}?${filters}#orders`}>К заказам</Link>;
  };

  let recoveryScope: string | null = null;

  async function loadOrder() {
    if (typeof query.id !== 'string' || !query.id || query.id.length > 64) throw new CoreError(400);
    const token = await sellerToken();
    if (fiscalRefundOrderId(query.id)) recoveryScope = fiscalRefundRecoveryScope(token, tenant, query.id);
    const shop = await checkAccess(tenant, token, 'orders.read');
    if (shop.tenant_id !== tenant) throw new CoreError(403);
    if (!canWriteFiscalRefund(shop)) recoveryScope = null;
    const additional = additionalOrderReadChannels(shop);
    const order = await core<SellerOrderDetail>(`${shopApi(tenant)}/orders/detail?${new URLSearchParams({ order_id: query.id })}`, { token });
    if (!canReadOrderSource(order.channel, additional)) throw new CoreError(403);
    const external = order.channel !== null && additional.includes(order.channel);
    const validFulfillmentId = order.id !== '.' && order.id !== '..' && !/[/\\]/.test(order.id);
    const canWriteOrder = shop.operations.includes('orders.write') && validFulfillmentId;
    const matchingOrder = !external && validFulfillmentId && order.id === query.id;
    const matchingWebOrder = matchingOrder && order.channel === 'web';
    const checkPacking = isOnPremInstallation() && matchingWebOrder && canWriteOrder &&
      shop.operations.includes('orders.read') && order.status === 'new';
    const checkManualPayment = hasManualCheckout(tenant) && matchingWebOrder && shop.operations.includes('orders.read');
    const checkFiscalRefund = shop.role === 'owner' && !isOnPremInstallation() && !external && order.id === query.id && fiscalRefundOrderId(order.id) &&
      (order.payment_status === 'succeeded' || order.payment_status === 'refunded' || !!order.refund_summary);
    if (!checkFiscalRefund) recoveryScope = null;
    const checkoutEnabled = checkoutAdaptersEnabled();
    const adapterEnabled = checkoutEnabled && matchingWebOrder;
    const canReadFiscalState = checkoutEnabled && matchingOrder && shop.operations.includes('orders.read') &&
      (order.channel === 'web' || order.channel === 'agent');
    const carrierOrder = adapterEnabled ? projectCarrierOrder(order.shipping) : undefined;
    const [shipment, packing, manualPayment, adapterRefunds, fiscalState] = await Promise.all([
      order.channel === 'web' && order.shipping?.method === 'carrier' && order.shipping.provider === 'cdek'
        ? readShipment(tenant, order.id, token).catch(() => null) : null,
      checkPacking ? readPackingEligibility(tenant, order.id, token).catch(() => null) : null,
      checkManualPayment ? readOrderManualPayment(tenant, order.id, token).catch(() => null) : null,
      adapterEnabled && checkFiscalRefund ? readAdapterRefunds(tenant, order.id, token).catch(() => undefined) : undefined,
      canReadFiscalState ? readOrderFiscalState(tenant, order.id, token).catch(() => undefined) : undefined,
    ]);
    const fiscalRefund = checkFiscalRefund && !adapterRefunds ? await readFiscalRefunds(tenant, order.id, token, canWriteFiscalRefund(shop)).catch(error => {
      if (error instanceof CoreError && [401, 403, 404].includes(error.status)) recoveryScope = null;
      return null;
    }) : null;
    return { shop, order, additional, external, names: external ? await orderChannelNames(additional) : {}, shipment,
      canWriteOrder, packing, manualPayment, fiscalRefund, adapterRefunds, carrierOrder, fiscalState,
      adapterScope: adapterRefunds ? adapterRefundScope(tenant, order.id, token) : null };
  }

  const result = await loadOrder().catch((error: unknown) => {
    if (error instanceof CoreError && [400, 401, 403, 404].includes(error.status)) recoveryScope = null;
    return { error: failure(error) };
  });
  if ('error' in result) return <main><FiscalRefundRecoveryCleanup scope={recoveryScope} />
    <nav>{back()}</nav><p role="alert">{result.error}</p></main>;
  const { shop, order, additional, external, names, shipment, canWriteOrder, packing, manualPayment, fiscalRefund,
    adapterRefunds, carrierOrder, adapterScope, fiscalState } = result;
  const hasFiscalHistory = !!(fiscalState?.payment || fiscalState?.documents.length);
  const orderFiscal = hasFiscalHistory || fiscalState?.confirmation === 'confirmed' ? fiscalState : undefined;
  const coveredDocuments = orderFiscal?.documents.filter(document => document.registration !== 'unknown') ?? [];
  const paymentReceiptCovered = coveredDocuments.some(document =>
    document.paymentId === orderFiscal?.payment?.id && (document.purpose === 'sale' || document.purpose === 'prepayment'));
  const coveredRefunds = coveredDocuments.flatMap(document => document.refundId ? [document.refundId] : []);
  const adapterEndpoint = `${shopHref(tenant)}/order/checkout-operations?${new URLSearchParams({ order_id: order.id })}`;
  const currency = order.currency && /^[A-Z]{3}$/.test(order.currency) ? order.currency : null;
  const exactTotal = sellerOrderMoney(order.money, currency);
  const legacyMoney = new Intl.NumberFormat('ru-RU', currency
    ? { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const price = (amount: string | null) => amount === null ? '—' : legacyMoney.format(Number(amount));
  const items = order.items.map(item => {
    const exact = sellerItemMoney(item.price, exactTotal);
    return {
      title: item.title ?? item.offer_id,
      sku: item.sku ?? item.offer_id,
      quantity: quantity.format(Number(item.qty)),
      price: exact ? formatAdapterMoney(exact, 'ru-RU') : price(item.price),
    };
  });
  const { shipping } = order;
  const shippingMoney = sellerOrderMoney(shipping?.money, exactTotal?.currency ?? currency);
  const carrier = shipping?.method === 'carrier';
  const cdek = carrier && shipping?.provider === 'cdek';
  const pickupPoint = cdek ? shipping.pickup_point_code : null;
  // Seller detail identifies a CDEK courier delivery by the absence of a pickup point code.
  const courier = cdek && !pickupPoint;
  const deliveryMethod = courier ? 'Курьерская доставка СДЭК · тестовый профиль'
    : pickupPoint ? 'Доставка в пункт выдачи' : shipping?.method && shippingMethods[shipping.method];
  const address = courier ? null : typeof shipping?.address === 'string' ? shipping.address : shipping?.address?.display;
  const next = external ? null : nextFulfillment(order.status, order.channel);
  const canPackReserved = packing && (packing.expiresAt === null ? manualPayment?.payment.status === 'confirmed' :
    Date.parse(packing.expiresAt) > Date.now());
  const syncLink = order.channel && marketplaceChannels.includes(order.channel) &&
    validSyncId('order_id', order.id) && syncDetailOperations.every(operation => shop.operations.includes(operation))
    ? `${shopHref(tenant)}?${new URLSearchParams({ ...shopPageFilters(query), channel: orderReadFilter(query.channel, additional) ?? '!', order_id: order.id,
      sync_channel: order.channel })}#marketplace-imports` : null;

  return <main className="order-detail">
    <nav>{back(additional)}</nav>
    <h1>Заказ <span className="order-number">{order.id}</span></h1>
    <p>{shop.name} · {orderSourceLabel(order.channel, names)}</p>
    {syncLink && <p><Link href={syncLink} prefetch={false}>Детали сверки заказа</Link></p>}
    <section>
      <h2>Состояние заказа</h2>
      <dl>
        <dt>Статус</dt><dd>{orderStatusLabel(order.status)}</dd>
        {order.created_at && <>
          <dt>Создан</dt><dd><time dateTime={order.created_at}>{dates.format(new Date(order.created_at))} UTC</time></dd>
        </>}
        {order.payment_status && !orderFiscal?.payment && <>
          <dt>Оплата</dt><dd>{paymentLabels[order.payment_status] ?? order.payment_status}</dd>
        </>}
        <RefundRows summary={order.refund_summary} />
        <dt>Итого</dt><dd>{exactTotal ? formatAdapterMoney(exactTotal, 'ru-RU') : price(order.total)}</dd>
      </dl>
      {next && canWriteOrder && <ActionForm
        action={changeShop.bind(null, tenant, 'fulfillment')}
        submit={`Отметить «${orderStatusLabel(next)}»`}
      >
        <input type="hidden" name="order" value={order.id} />
        <input type="hidden" name="status" value={next} />
      </ActionForm>}
      {canPackReserved && <ReservedPackingForm
        key={JSON.stringify([tenant, order.id, packing.expiresAt])}
        action={changeShop.bind(null, tenant, 'fulfillment')} orderId={order.id} expiresAt={packing.expiresAt} />}
    </section>
    {orderFiscal && <OrderFiscalPanel state={orderFiscal} refunds={adapterRefunds?.refunds} lang={sellerLanguage(query.lang)} />}
    {adapterRefunds && adapterScope && <AdapterRefundPanel key={adapterScope} initial={adapterRefunds}
      paymentReceiptCovered={paymentReceiptCovered} coveredRefunds={coveredRefunds} hasFiscalState={hasFiscalHistory}
      endpoint={adapterEndpoint + '&target=refunds'} scope={adapterScope} canWrite={canWriteOrder} lang={sellerLanguage(query.lang)} />}
    {fiscalRefund ? <FiscalRefundPanel key={JSON.stringify([tenant, order.id, fiscalRefund.payment_id, recoveryScope])}
      endpoint={shopHref(tenant) + '/order/fiscal-refunds?' + new URLSearchParams({ order_id: order.id })}
      initial={fiscalRefund} locale={sellerLanguage(query.lang)} recoveryScope={recoveryScope} /> :
      <FiscalRefundRecoveryCleanup scope={recoveryScope} />}
    {manualPayment && <ManualPaymentSummary payment={manualPayment.payment}>
      {manualPayment.canConfirm && isOrderOwner(shop) && <ManualPaymentConfirmation
        key={JSON.stringify([tenant, order.id, manualPayment.payment.reservation_state, manualPayment.payment.reserve_until])}
        amount={formatManualPaymentAmount(manualPayment.payment)}
        expiresAt={manualPayment.payment.reservation_state === 'active' ? manualPayment.payment.reserve_until : null}
        action={confirmOrderManualPayment.bind(null, tenant, order.id, manualPayment.payment.amount, manualPayment.payment.currency,
          crypto.randomUUID())} />}
    </ManualPaymentSummary>}
    <section>
      <h2 id="order-items">Состав заказа</h2>
      {items.length === 0 ? <p>Позиции заказа отсутствуют.</p> : <>
        <div className="table-scroll order-items-table" role="region" aria-labelledby="order-items" tabIndex={0}>
          <table aria-labelledby="order-items">
            <thead><tr><th scope="col">Товар</th><th scope="col">SKU</th>
              <th scope="col">Количество</th><th scope="col">Цена за единицу</th></tr></thead>
            <tbody>{items.map((item, index) => (
              <tr key={index}><th scope="row">{item.title}</th>
                <td>{item.sku}</td><td>{item.quantity}</td><td>{item.price}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <ul className="order-items-list" role="list" aria-labelledby="order-items">
          {items.map((item, index) => <li key={index}>
            <h3>{item.title}</h3>
            <dl>
              <dt>SKU</dt><dd>{item.sku}</dd>
              <dt>Количество</dt><dd>{item.quantity}</dd>
              <dt>Цена за единицу</dt><dd>{item.price}</dd>
            </dl>
          </li>)}
        </ul>
      </>}
    </section>
    {((shipping && !carrierOrder) || order.guest_email || order.guest_phone) && <section aria-labelledby="order-receipt">
      <h2 id="order-receipt">Получение заказа</h2>
      <dl>
        {!carrierOrder && deliveryMethod && <><dt>Способ получения</dt><dd>{deliveryMethod}</dd></>}
        {!carrierOrder && cdek && !courier && <><dt>Перевозчик</dt><dd>СДЭК · тестовый профиль</dd></>}
        {!carrierOrder && address && <><dt>{pickupPoint ? 'Адрес пункта выдачи' : 'Адрес'}</dt><dd>{address}</dd></>}
        {!carrierOrder && pickupPoint && <><dt>Код пункта выдачи</dt><dd>{pickupPoint}</dd></>}
        {!carrierOrder && (shippingMoney || shipping?.fee != null) && <><dt>Стоимость доставки</dt>
          <dd>{shippingMoney ? formatAdapterMoney(shippingMoney, 'ru-RU')
            : cdek ? deliveryRubles.format(Number(shipping?.fee)) : price(shipping?.fee ?? null)}</dd></>}
        {order.guest_email && <><dt>Почта</dt><dd>{order.guest_email}</dd></>}
        {order.guest_phone && <><dt>Телефон</dt><dd>{order.guest_phone}</dd></>}
      </dl>
    </section>}
    {carrierOrder && <CarrierShipmentPanel key={tenant + '/' + order.id} initial={carrierOrder}
      endpoint={adapterEndpoint + '&target=shipments'} canWrite={canWriteOrder} lang={sellerLanguage(query.lang)}
      orderItems={order.items.map(({ offer_id, title, sku }) => ({ offer_id, title, sku }))} />}
    {shipment && !carrierOrder && <ShipmentPanel key={tenant + '/' + order.id} initial={shipment}
      endpoint={`${shopHref(tenant)}/order/shipment?${new URLSearchParams({ order_id: order.id })}`}
      canWrite={shop.operations.includes('orders.write')}
      canCreate={['paid', 'packed'].includes(order.status) && order.payment_status === 'succeeded' &&
        ![order.refund_summary?.refunded_amount, order.refund_summary?.pending_amount].some(value => Number(value) > 0)} />}
  </main>;
}
