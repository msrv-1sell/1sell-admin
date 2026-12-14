import Link from 'next/link';
import { ActionForm } from '../../action-form';
import { AiUsagePanel, type AiUsage } from '../../ai-usage-panel';
import { SellerAgentPanel } from '../../seller-agent-panel';
import { canManageSyncRetries } from '../../agent-panel-data';
import { integrationOperation } from '../../integrations/registry';
import { orderChannelNames } from '../../integrations/local-registry';
import { additionalOrderReadChannels, canReadOrderSource, externalOrderAmount, orderReadFilter, orderSourceLabel } from '../../order-channels';
import { SyncReport, type SyncData } from '../../sync-report';
import { SyncDetailSearch } from '../../sync-detail-search';
import { parseSyncFilters, selectSyncDetail, syncDetailOperations, syncFilterNames, type SyncDetail, type SyncSearchParams } from '../../sync-detail-data';
import { changeShop, logout, requestProInvoice } from '../../actions';
import {
  catalogFilterNames, checkAccess, core, CoreError, failure, nextFulfillment, offset, orderChannels, ordersQuery,
  orderStatusLabel, sellerToken, shopApi, shopHref, shopPageFilters, type ShopPageQuery,
} from '../../core';

type Product = {
  id: string; external_id: string; title: string; category_title: string | null;
  primary_category_path: string | null; min_price: string | null;
};
type CatalogCategory = { value: string; title: string; path: string | null };
type Order = { id: string; status: string; total: string | number | null; currency?: string | null; channel: string | null; created_at: string };
type Staff = { user_id: number; email: string; revoked_at: string | null };
type HostingPeriodStatus = 'unpaid' | 'scheduled' | 'active' | 'expired';
type HostingInvoice = {
  external_number: string; plan: string; amount_kopecks: string;
  period_start: string; period_end: string; period_status: HostingPeriodStatus;
};
type Hosting = {
  plan: string; orders_count: number; agent_orders_count: number; orders_limit: number | null;
  sku_count: number; sku_limit: number | null; period_end: string | null; invoices?: HostingInvoice[];
  pro_quote?: Pick<HostingInvoice, 'amount_kopecks' | 'period_start' | 'period_end'> | null;
  ai_usage?: AiUsage;
  assistant_budget?: { limit: string; used: string; reserved: string; remaining: string };
};
type PublishedSaleTerms = {
  version: string | null;
  document_url: string | null;
  settings: null | {
    seller: { name: string; inn: string; registrationNumber: string; address: string; email: string };
    documents: { offer: string; payment: string; delivery: string; returns: string };
    shipping: { delivery: { fee: string; description: string | null } | null; pickup: string | null };
  };
};

const pageSize = 50;
const planLabels: Record<string, string> = { free: 'Free', pro: 'Pro', enterprise: 'Enterprise' };
const periodLabels: Record<HostingPeriodStatus, string> = {
  unpaid: 'Ожидает оплаты', scheduled: 'Оплачен, начнётся позже', active: 'Действует', expired: 'Завершён',
};
const hostingDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

function invoiceAmount(kopecks: string) {
  const amount = BigInt(kopecks);
  const fractional = (amount % 100n).toString().padStart(2, '0');
  return rubles.formatToParts(amount / 100n).map(part => part.type === 'fraction' ? fractional : part.value).join('');
}

export default async function ShopPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<ShopPageQuery & SyncSearchParams>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const baseFilters = shopPageFilters(query);
  const { q: search, category, min_price: minPrice, max_price: maxPrice } = baseFilters;
  const catalogPage = new URLSearchParams({ limit: String(pageSize + 1), offset: baseFilters.catalog });
  for (const name of catalogFilterNames) {
    if (baseFilters[name]) catalogPage.set(name, baseFilters[name]);
  }
  const filtered = catalogFilterNames.some(name => Boolean(baseFilters[name]));
  const syncSearchRequested = syncFilterNames.some(name => query[name] !== undefined);
  const syncFilters = syncSearchRequested ? parseSyncFilters(query) : undefined;

  async function loadShop() {
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token);
    if (shop.tenant_id !== tenant) throw new CoreError(403);
    const additional = additionalOrderReadChannels(shop);
    const channel = orderReadFilter(query.channel, additional);
    const orderPage = ordersQuery(pageSize, offset(query.orders), channel ?? '');
    const allowed = (operation: string) => shop.operations.includes(operation);
    const canReadSyncDetails = syncDetailOperations.every(allowed);
    async function read<T>(operation: string, path: string) {
      if (!allowed(operation)) return undefined;
      try {
        return { data: await core<T>(shopApi(tenant) + path, { token }) };
      } catch (error) {
        return { error: failure(error) };
      }
    }
    async function readSyncDetail(): Promise<{ data?: SyncDetail; error?: string } | undefined> {
      if (!syncSearchRequested) return undefined;
      if (!canReadSyncDetails) return { error: failure(new CoreError(403)) };
      if (!syncFilters) return { error: failure(new CoreError(400)) };
      const filters = new URLSearchParams(Object.entries(syncFilters).map(([name, value]) => [name, String(value)]));
      try {
        const detail = await core<SyncDetail>(`${shopApi(tenant)}/synchronizations/detail?${filters}`, { token });
        if (detail.block !== 'sync' || detail.detail !== true) throw new CoreError(502);
        return { data: selectSyncDetail(detail) };
      } catch (error) {
        return { error: failure(error) };
      }
    }
    async function readOrders(): Promise<{ data?: Order[]; error?: string } | undefined> {
      if (!allowed('orders.read')) return undefined;
      if (channel === null) return { error: 'Канал заказов недоступен. Выберите другой канал или сбросьте фильтр.' };
      const result = await read<Order[]>('orders.read', `/orders?${orderPage}`);
      return result?.data ? { data: result.data.filter(order => canReadOrderSource(order.channel, additional)) } : result;
    }
    const [products, categories, orders, sync, staff, domains, hosting, sale, syncDetail, names] = await Promise.all([
      read<Product[]>('catalog.read', `/catalog?${catalogPage}`),
      read<CatalogCategory[]>('catalog.read', '/catalog/categories'),
      readOrders(),
      read<SyncData>('integrations.manage', '/synchronizations'),
      read<Staff[]>('staff.manage', '/staff'),
      read<string[]>('domains.manage', '/domains'),
      read<Hosting>('billing.manage', '/hosting'),
      read<PublishedSaleTerms>('sale.manage', '/sale-terms'),
      readSyncDetail(),
      orderChannelNames(additional),
    ]);
    return { shop, allowed, products, categories, orders, sync, staff, domains, hosting, sale, canReadSyncDetails, syncDetail,
      additional, channel, orderPage, names };
  }

  const result = await loadShop().catch((error: unknown) => ({ error: failure(error) }));
  if ('error' in result) return <main><Link href="/">Магазины и вход</Link><p role="alert">{result.error}</p></main>;
  const { shop, allowed, products, categories, orders, sync, staff, domains, hosting, sale, canReadSyncDetails, syncDetail,
    additional, channel, orderPage, names } = result;
  const shopFilters = { ...baseFilters, channel: channel ?? '!' };
  const settings = sale?.data?.settings;
  const canReadPaymentDiscrepancies = shop.role === 'owner' && allowed('billing.manage');

  function pagination(section: 'catalog' | 'orders', hasNext: boolean) {
    const current = offset(query[section]);
    function href(target: number) {
      const params = new URLSearchParams(shopFilters);
      params.set(section, String(target));
      return `${shopHref(tenant)}?${params}#${section}`;
    }
    return <nav aria-label={section === 'catalog' ? 'Страницы каталога' : 'Страницы заказов'}>
      {current > 0 && <Link href={href(Math.max(0, current - pageSize))}>Предыдущая</Link>}
      {hasNext && <Link href={href(current + pageSize)}>Следующая</Link>}
    </nav>;
  }

  const editProduct = changeShop.bind(null, tenant, 'product');
  const uploadPhoto = changeShop.bind(null, tenant, 'photo');
  return (
    <main>
      <nav>
        <Link href="/">Мои магазины</Link>
        {allowed(integrationOperation) && <Link href={`${shopHref(tenant)}/integrations`} prefetch={false}>Интеграции</Link>}
        <form action={logout}><button>Выйти</button></form>
      </nav>
      <h1>{shop.name}</h1>
      <p>{shop.role === 'owner' ? 'Владелец' : 'Сотрудник'} · {shop.tenant_id}</p>
      {allowed('appearance.read') && <p><Link href={`${shopHref(tenant)}/appearance`}>Оформление витрины</Link></p>}
      <SellerAgentPanel tenant={tenant} manageRetries={canManageSyncRetries(shop)} orderNames={names} />
      {(orders || sync || canReadPaymentDiscrepancies) && <nav aria-label="Работа с заказами">
        {orders && <Link href="#orders">Заказы</Link>}
        {sync && <Link href="#marketplace-imports">Синхронизации</Link>}
        {canReadPaymentDiscrepancies && <Link href={`${shopHref(tenant)}/payment-discrepancies`} prefetch={false}>
          Журнал расхождений платежей и возвратов
        </Link>}
      </nav>}

      {sale && <section id="sale">
        <h2>Доставка и условия продажи</h2>
        {sale.error && <p role="alert">{sale.error}</p>}
        {sale.data && <>
          <p>{sale.data.version ? <>Действующая редакция <code>{sale.data.version}</code></> : 'Условия ещё не опубликованы.'}</p>
          <ActionForm action={changeShop.bind(null, tenant, 'sale')} submit="Опубликовать условия продажи">
            <input type="hidden" name="version" value={sale.data.version ?? ''} readOnly />
            <fieldset>
              <legend>Продавец</legend>
              <label>Наименование <input name="seller_name" required maxLength={200} defaultValue={settings?.seller.name} /></label>
              <label>ИНН <input name="inn" inputMode="numeric" required maxLength={12} defaultValue={settings?.seller.inn} /></label>
              <label>ОГРН или ОГРНИП <input name="registration_number" inputMode="numeric" required maxLength={15} defaultValue={settings?.seller.registrationNumber} /></label>
              <label>Адрес продавца <input name="seller_address" required maxLength={512} defaultValue={settings?.seller.address} /></label>
              <label>Почта продавца <input name="seller_email" type="email" required maxLength={254} defaultValue={settings?.seller.email} /></label>
            </fieldset>
            <fieldset>
              <legend>Документы</legend>
              <label>Ссылка на оферту <input name="offer_url" type="url" required maxLength={2083} defaultValue={settings?.documents.offer ?? sale.data.document_url ?? ''} /></label>
              <label>Ссылка на условия оплаты <input name="payment_url" type="url" required maxLength={2083} defaultValue={settings?.documents.payment} /></label>
              <label>Ссылка на условия доставки <input name="delivery_url" type="url" required maxLength={2083} defaultValue={settings?.documents.delivery} /></label>
              <label>Ссылка на условия возврата <input name="returns_url" type="url" required maxLength={2083} defaultValue={settings?.documents.returns} /></label>
            </fieldset>
            <fieldset>
              <legend>Способы получения</legend>
              <label><input name="delivery_enabled" type="checkbox" defaultChecked={Boolean(settings?.shipping.delivery)} /> Доставка по адресу</label>
              <label>Стоимость доставки в рублях <input name="delivery_fee" inputMode="decimal" maxLength={11} defaultValue={settings?.shipping.delivery?.fee ?? '0'} /></label>
              <label>Зона и сроки доставки <textarea name="delivery_description" maxLength={512} defaultValue={settings?.shipping.delivery?.description ?? ''} /></label>
              <label><input name="pickup_enabled" type="checkbox" defaultChecked={Boolean(settings?.shipping.pickup)} /> Самовывоз</label>
              <label>Адрес самовывоза <input name="pickup_address" maxLength={512} defaultValue={settings?.shipping.pickup ?? ''} /></label>
            </fieldset>
          </ActionForm>
        </>}
      </section>}

      {products && <section id="catalog">
        <h2 id="shop-catalog-title">Каталог</h2>
        <form key={catalogPage.toString()} action={`${shopHref(tenant)}#catalog`} method="get" className="order-filter">
          <input type="hidden" name="orders" value={offset(query.orders)} />
          <input type="hidden" name="channel" value={shopFilters.channel} />
          <label>Название, внешний ID или SKU <input type="search" name="q" maxLength={128} defaultValue={search} /></label>
          <label>Категория <select name="category" aria-label="Категория" defaultValue={category}>
            <option value="">Все категории</option>
            <option value="none">Без категории</option>
            {category && category !== 'none' && !categories?.data?.some(option => option.value === category) &&
              <option value={category}>Выбранная категория</option>}
            {categories?.data?.map(option => <option key={option.value} value={option.value}>
              {option.path ? `${option.title} · ${option.path}` : option.title}
            </option>)}
          </select></label>
          <label>Цена от, ₽ <input name="min_price" inputMode="decimal" maxLength={13} pattern={'[0-9]{1,10}([.,][0-9]{1,2})?'}
            defaultValue={minPrice} /></label>
          <label>Цена до, ₽ <input name="max_price" inputMode="decimal" maxLength={13} pattern={'[0-9]{1,10}([.,][0-9]{1,2})?'}
            defaultValue={maxPrice} /></label>
          <button>Найти товары</button>
          {filtered && <Link href={`${shopHref(tenant)}?${new URLSearchParams({ orders: shopFilters.orders, channel: shopFilters.channel })}#catalog`}>Сбросить</Link>}
        </form>
        {categories?.error && <p role="alert">Категории временно недоступны.</p>}
        {products.error && <p role="alert">{products.error}</p>}
        {products.data?.length === 0 && <p>{filtered ? 'Товары не найдены.' : 'На этой странице нет товаров.'}</p>}
        {products.data && products.data.length > 0 && <div className="table-scroll" role="region" aria-labelledby="shop-catalog-title" tabIndex={0}>
          <table aria-labelledby="shop-catalog-title">
            <thead><tr><th scope="col">Товар</th><th scope="col">Внешний ID</th><th scope="col">Категория</th>
              <th scope="col">Мин. цена, ₽</th><th scope="col">Действия</th></tr></thead>
            <tbody>{products.data.slice(0, pageSize).map(product => <tr key={product.id}>
              <th scope="row">{product.title}</th>
              <td><code>{product.external_id}</code></td>
              <td>{product.category_title ?? '—'}</td>
              <td>{product.min_price == null ? '—' : rubles.format(Number(product.min_price))}</td>
              <td>
                <Link href={`${shopHref(tenant)}/product?${new URLSearchParams({ ...shopFilters, external_id: product.external_id })}`}>
                  Открыть товар
                </Link>
                {allowed('catalog.write') && <details>
                  <summary>Быстрые правки</summary>
                  <ActionForm action={editProduct} submit="Сохранить название">
                    <input type="hidden" name="external_id" value={product.external_id} />
                    <label>Название <input name="title" defaultValue={product.title} required maxLength={255} /></label>
                  </ActionForm>
                  <ActionForm action={uploadPhoto} submit="Сохранить обложку">
                    <input type="hidden" name="external_id" value={product.external_id} />
                    <label>Фото обложки <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
                    <small>JPEG, PNG или WebP, до 900 КБ</small>
                  </ActionForm>
                </details>}
              </td>
            </tr>)}</tbody>
          </table>
        </div>}
        {pagination('catalog', (products.data?.length ?? 0) > pageSize)}
        {allowed('catalog.write') && <details>
          <summary>Добавить товар или обновить по внешнему ID</summary>
          <ActionForm action={editProduct} submit="Сохранить товар">
            <label>Внешний ID <input name="external_id" required maxLength={128} /></label>
            <label>Название <input name="title" required maxLength={255} /></label>
            <fieldset>
              <legend>Вариант для продажи</legend>
              <p>Заполните три поля, чтобы сразу опубликовать предложение.</p>
              <label>SKU <input name="sku" maxLength={128} /></label>
              <label>Цена в рублях <input name="price" inputMode="decimal" maxLength={13} /></label>
              <label>Остаток, шт. <input name="stock" inputMode="numeric" maxLength={9} /></label>
            </fieldset>
          </ActionForm>
        </details>}
      </section>}

      {orders && <section id="orders">
        <h2>Заказы</h2>
        <form action={`${shopHref(tenant)}#orders`} method="get" className="order-filter">
          <input type="hidden" name="catalog" value={offset(query.catalog)} />
          {catalogFilterNames.map(name => <input key={name} type="hidden" name={name} value={shopFilters[name]} />)}
          <label>Канал заказов <select name="channel" defaultValue={channel ?? '!'}>
            <option value="">Все каналы</option>
            {channel === null && <option value="!" disabled>Недоступный канал</option>}
            {Object.entries(orderChannels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            {additional.map(value => <option key={value} value={value}>{orderSourceLabel(value, names)}</option>)}
          </select></label>
          <button>Показать</button>
          {channel !== '' && <Link prefetch={false}
            href={`${shopHref(tenant)}?${new URLSearchParams({ ...shopFilters, orders: '0', channel: '' })}#orders`}>
            Сбросить фильтр каналов
          </Link>}
        </form>
        {orders.error && <p role="alert">{orders.error}</p>}
        {orders.data?.length === 0 && <p>{channel ? 'Заказов в этом канале пока нет.' : 'На этой странице нет заказов.'}</p>}
        {orders.data?.map(order => {
          const external = order.channel !== null && additional.includes(order.channel);
          const next = external ? null : nextFulfillment(order.status, order.channel);
          const total = external ? externalOrderAmount(order.total, order.currency)
            : order.total == null ? '—' : rubles.format(Number(order.total));
          return <details key={order.id}>
            <summary>{order.id} · {orderStatusLabel(order.status)} · {total}</summary>
            <p>{orderSourceLabel(order.channel, names)} · <time dateTime={order.created_at}>{hostingDate.format(new Date(order.created_at))} UTC</time></p>
            <p><Link href={`${shopHref(tenant)}/order?${new URLSearchParams({ ...shopFilters, id: order.id })}`}>Открыть заказ</Link></p>
            {allowed('orders.write') && next && <ActionForm
              action={changeShop.bind(null, tenant, 'fulfillment')}
              submit={`Отметить «${orderStatusLabel(next)}»`}
            >
              <input type="hidden" name="order" value={order.id} />
              <input type="hidden" name="status" value={next} />
            </ActionForm>}
          </details>;
        })}
        {pagination('orders', orders.data?.length === pageSize)}
        {allowed('data.export') && channel !== null && <a href={`${shopHref(tenant)}/export?${orderPage}&include_items=true`}>
          Скачать заказы этой страницы с составом в JSON
        </a>}
      </section>}

      {(sync || syncSearchRequested) && <section id="marketplace-imports" aria-labelledby="marketplace-imports-title">
        <h2 id="marketplace-imports-title">Синхронизации</h2>
        {canReadSyncDetails ? <SyncDetailSearch key={JSON.stringify([tenant, ...syncFilterNames.map(name => query[name])])}
          href={shopHref(tenant)} shopFilters={shopFilters} filters={syncFilters}
          report={syncDetail?.data} error={syncDetail?.error} /> :
          syncDetail?.error && <p role="alert">{syncDetail.error}</p>}
        {sync?.error && <p role="alert">{sync.error}</p>}
        {sync?.data && <SyncReport report={sync.data} />}
      </section>}

      {staff && <section>
        <h2>Сотрудники</h2>
        {staff.error && <p role="alert">{staff.error}</p>}
        {staff.data?.map(member => <div key={member.email}>
          <p>{member.email}{member.revoked_at && ' · Доступ отозван'}</p>
          {!member.revoked_at && Number.isSafeInteger(member.user_id) && <ActionForm action={changeShop.bind(null, tenant, 'revoke')} submit="Отозвать доступ">
            <input type="hidden" name="user" value={member.user_id} />
          </ActionForm>}
        </div>)}
        <p>Передайте токен и идентификатор магазина приглашённому сотруднику по закрытому каналу.</p>
        <ActionForm action={changeShop.bind(null, tenant, 'invite')} submit="Создать приглашение">
          <label>Почта сотрудника <input type="email" name="email" required /></label>
        </ActionForm>
      </section>}

      {domains && <section>
        <h2>Проверенные домены</h2>
        {domains.error && <p role="alert">{domains.error}</p>}
        {domains.data && (domains.data.length ? <ul>{domains.data.map(domain => <li key={domain}><a href={`https://${domain}`}>{domain}</a></li>)}</ul> : <p>Проверенных доменов пока нет.</p>)}
        <p>Проверку владения и привязку домена выполняет оператор.</p>
      </section>}

      {allowed('integrations.manage') && <section>
        <h2>Платёжное подключение</h2>
        <ActionForm action={changeShop.bind(null, tenant, 'psp')} submit="Проверить подключение">
          <label>Настройка <select name="profile" defaultValue="configured-test">
            <option value="configured-test">Тестовый профиль магазина</option>
          </select></label>
        </ActionForm>
      </section>}

      {hosting && <section id="hosting">
        <h2>Тариф SaaS</h2>
        {hosting.error && <p role="alert">{hosting.error}</p>}
        {hosting.data && <>
          <dl>
            <dt>План</dt><dd>{planLabels[hosting.data.plan] ?? hosting.data.plan}</dd>
            <dt>Заказы за месяц</dt><dd>{hosting.data.orders_count} / {hosting.data.orders_limit ?? 'без лимита'}</dd>
            <dt>Заказы через агента за месяц</dt><dd>{hosting.data.agent_orders_count}</dd>
            <dt>SKU</dt><dd>{hosting.data.sku_count} / {hosting.data.sku_limit ?? 'без лимита'}</dd>
            <dt>Конец оплаченного периода</dt>
            <dd>{hosting.data.period_end
              ? <time dateTime={hosting.data.period_end}>{hostingDate.format(new Date(hosting.data.period_end))} UTC</time>
              : '—'}</dd>
          </dl>
          {hosting.data.ai_usage && <AiUsagePanel usage={hosting.data.ai_usage} />}
          {hosting.data.assistant_budget && <section aria-labelledby="assistant-tokens">
            <h3 id="assistant-tokens">Токены встроенного помощника</h3>
            <dl>
              <dt>Месячный лимит UTC</dt><dd>{BigInt(hosting.data.assistant_budget.limit).toLocaleString('ru-RU')}</dd>
              <dt>Израсходовано</dt><dd>{BigInt(hosting.data.assistant_budget.used).toLocaleString('ru-RU')}</dd>
              <dt>Зарезервировано</dt><dd>{BigInt(hosting.data.assistant_budget.reserved).toLocaleString('ru-RU')}</dd>
              <dt>Осталось</dt><dd>{BigInt(hosting.data.assistant_budget.remaining).toLocaleString('ru-RU')}</dd>
            </dl>
          </section>}
          {hosting.data.pro_quote && <ActionForm action={requestProInvoice.bind(null, tenant)} submit="Выставить счёт за SaaS Pro">
            <p>{invoiceAmount(hosting.data.pro_quote.amount_kopecks)} за период с{' '}
              {hostingDate.format(new Date(hosting.data.pro_quote.period_start))} по{' '}
              {hostingDate.format(new Date(hosting.data.pro_quote.period_end))} UTC.</p>
            <input type="hidden" name="amount_kopecks" value={hosting.data.pro_quote.amount_kopecks} />
            <input type="hidden" name="period_start" value={hosting.data.pro_quote.period_start} />
            <input type="hidden" name="period_end" value={hosting.data.pro_quote.period_end} />
          </ActionForm>}
          {hosting.data.invoices && <>
            <h3 id="hosting-invoices">Счета за SaaS</h3>
            {hosting.data.invoices.length === 0 ? <p>Счетов пока нет.</p> : (
              <div className="table-scroll" role="region" aria-labelledby="hosting-invoices" tabIndex={0}>
                <table aria-labelledby="hosting-invoices">
                  <thead><tr>
                    <th scope="col">Номер</th><th scope="col">План</th><th scope="col">Сумма</th>
                    <th scope="col">Период (UTC)</th><th scope="col">Статус</th>
                  </tr></thead>
                  <tbody>{hosting.data.invoices.map(invoice => (
                    <tr key={invoice.external_number}>
                      <th scope="row">{invoice.external_number}</th>
                      <td>{planLabels[invoice.plan] ?? invoice.plan}</td>
                      <td>{invoiceAmount(invoice.amount_kopecks)}</td>
                      <td>
                        <time dateTime={invoice.period_start}>{hostingDate.format(new Date(invoice.period_start))}</time>
                        {' — '}
                        <time dateTime={invoice.period_end}>{hostingDate.format(new Date(invoice.period_end))}</time>
                      </td>
                      <td>{periodLabels[invoice.period_status]}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </>}
        </>}
        <p>Изменение тарифа SaaS оформляет оператор.</p>
      </section>}
    </main>
  );
}
