import Link from 'next/link';
import { ActionForm } from '../../action-form';
import type { Hosting } from '../../hosting-data';
import { HostingPanel } from '../../hosting-panel';
import { sellerLanguage, sellerLanguagePath, sellerText, type SellerLanguage } from '../../seller-language';
import { SellerAgentPanel } from '../../seller-agent-panel';
import { canManageSyncRetries } from '../../agent-panel-data';
import { integrationOperation } from '../../integrations/registry';
import { formatAdapterMoney, sellerOrderMoney } from '../../integrations/checkout-adapter-order-data';
import { orderChannelNames } from '../../integrations/local-registry';
import { additionalOrderReadChannels, canReadOrderSource, externalOrderAmount, orderReadFilter, orderSourceLabel } from '../../order-channels';
import { SyncReport, type SyncData } from '../../sync-report';
import { SyncDetailSearch } from '../../sync-detail-search';
import { parseSyncFilters, selectSyncDetail, syncDetailOperations, syncFilterNames, type SyncDetail, type SyncSearchParams } from '../../sync-detail-data';
import { changeShop, logout } from '../../actions';
import { isOnPremInstallation } from '../../installation-mode';
import { readSellerOnboardingLegal, readSellerRestriction, sellerLegalPolicy } from '../../seller-onboarding-legal';
import { canIssueSellerMcp } from '../../seller-onboarding-legal-data';
import { SellerServiceRights } from '../../seller-service-rights';
import { checkoutProviderStatuses } from '../../integrations/checkout-providers';
import { saveManualPaymentSettings } from '../../manual-payment-actions';
import { hasManualCheckout, readManualPaymentSettings } from '../../manual-payment-server';
import { ManualPaymentSettingsForm } from '../../manual-payment-settings-form';
import { nextSetupStep, requestedSetupStep, shopFacts } from '../../shop-workspace-data';
import { ShopOverview, ShopSetup } from '../../shop-workspace';
import { ShopFragment } from '../../shop-fragment';
import {
  catalogFilterNames, checkAccess, core, CoreError, failure, nextFulfillment, offset, orderChannels, ordersQuery,
  orderStatusLabel, sellerToken, shopApi, shopHref, shopPageFilters, type ShopPageQuery,
} from '../../core';

type Product = {
  id: string; external_id: string; title: string; category_title: string | null;
  primary_category_path: string | null; min_price: string | null;
};
type CatalogCategory = { value: string; title: string; path: string | null };
type Order = { id: string; status: string; total: string | number | null; currency?: string | null; money?: unknown; channel: string | null; created_at: string };
type Staff = { user_id: number; email: string; revoked_at: string | null };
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
const orderDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
export default async function ShopPage({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams: Promise<ShopPageQuery & SyncSearchParams & { step?: string | string[] }>;
}) {
  const { tenant } = await params;
  const query = await searchParams;
  const language = sellerLanguage(query.lang);
  const t = sellerText(language);
  const shopsHref = sellerLanguagePath('/', language);
  const baseFilters = shopPageFilters(query);
  const onPrem = isOnPremInstallation();
  const legalMode = sellerLegalPolicy().mode;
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
    async function read<T>(operation: string, path: string, errorLanguage?: SellerLanguage) {
      if (!allowed(operation)) return undefined;
      try {
        return { data: await core<T>(shopApi(tenant) + path, { token }) };
      } catch (error) {
        return { error: failure(error, errorLanguage) };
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
    const productList = read<Product[]>('catalog.read', `/catalog?${catalogPage}`);
    const manualSettings = hasManualCheckout(tenant) && shop.role === 'owner' && allowed('sale.manage')
      ? readManualPaymentSettings(tenant, token).then(settings => ({ settings, error: false }), (error: unknown) => ({
        settings: undefined, error: !(error instanceof CoreError && [401, 403, 404].includes(error.status)),
      })) : undefined;
    const [products, categories, orders, sync, staff, domains, hosting, sale, syncDetail, names, legal, restriction,
      catalogProbe, webOrderProbe, appearanceProbe, providers, manualPayment] = await Promise.all([
      productList,
      read<CatalogCategory[]>('catalog.read', '/catalog/categories'),
      readOrders(),
      read<SyncData>('integrations.manage', '/synchronizations'),
      read<Staff[]>('staff.manage', '/staff'),
      read<string[]>('domains.manage', '/domains'),
      onPrem ? undefined : read<Hosting>('billing.manage', '/hosting', language),
      read<PublishedSaleTerms>('sale.manage', '/sale-terms'),
      readSyncDetail(),
      orderChannelNames(additional),
      !onPrem && shop.role === 'owner' ? readSellerOnboardingLegal(token) : undefined,
      legalMode === 'required' && shop.role === 'owner' && allowed('staff.manage') ? readSellerRestriction(tenant, token) : undefined,
      !filtered && offset(query.catalog) === 0 ? productList : read<Product[]>('catalog.read', '/catalog?limit=1&offset=0'),
      channel === null ? undefined : read<Order[]>('orders.read', '/orders?limit=1&offset=0&channel=web'),
      read<unknown>('appearance.read', '/appearance'),
      read<unknown>('integrations.manage', '/checkout-providers'),
      manualSettings,
    ]);
    const providerStatus = checkoutProviderStatuses(providers?.data);
    return { shop, allowed, products, categories, orders, sync, staff, domains, hosting, sale, canReadSyncDetails, syncDetail,
      additional, channel, orderPage, names, restriction, manualPayment, hasLegalReceipt: legal?.receipt?.tenant_id === tenant,
      facts: shopFacts({ catalog: catalogProbe?.data, webOrder: webOrderProbe?.data, sale: sale?.data,
        appearance: appearanceProbe?.data, domains: domains?.data, payment: providerStatus.yookassa, carrier: providerStatus.cdek }) };
  }

  const result = await loadShop().catch((error: unknown) => ({ error: failure(error, language) }));
  if ('error' in result) return <main lang={language}><Link href={shopsHref}>{t('Магазины и вход', 'Shops and sign-in')}</Link>
    <p role="alert">{result.error}</p></main>;
  const { shop, allowed, products, categories, orders, sync, staff, domains, hosting, sale, canReadSyncDetails, syncDetail,
    additional, channel, orderPage, names, restriction, hasLegalReceipt, facts, manualPayment } = result;
  const shopFilters = { ...baseFilters, channel: channel ?? '!', ...(language === 'en' ? { lang: language } : {}) };
  const settings = sale?.data?.settings;
  const canReadPaymentDiscrepancies = shop.role === 'owner' && allowed('billing.manage');
  const href = shopHref(tenant);
  const extensionsHref = sellerLanguagePath(`${href}/integrations?center=1`, language);
  const owner = shop.role === 'owner';
  const selectedSetupStep = owner ? requestedSetupStep(query.step) : undefined;
  const setupStep = selectedSetupStep ?? nextSetupStep(facts, onPrem);
  const workspace = { href, owner, onPrem, facts, operations: shop.operations };
  const manualSettings = manualPayment?.settings;
  const showManualSettings = Boolean(manualSettings || manualPayment?.error);
  const initialScreen = syncSearchRequested ? 'marketplace-imports' : filtered || offset(query.catalog) > 0 ? 'catalog' :
    query.channel !== undefined || offset(query.orders) > 0 ? 'orders' : selectedSetupStep ? 'first-steps' : undefined;

  function pagination(section: 'catalog' | 'orders', hasNext: boolean) {
    const current = offset(query[section]);
    function href(target: number) {
      const params = new URLSearchParams(shopFilters);
      params.set(section, String(target));
      if (selectedSetupStep) params.set('step', selectedSetupStep);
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
    <main id="shop-workspace" className="shop-workspace" data-initial-screen={initialScreen}>
      <ShopFragment key={tenant + ':' + (selectedSetupStep ?? '')} />
      <nav className="shop-topbar" lang={language} aria-label={t('Учётная запись', 'Account')}>
        <Link href={shopsHref}>{t('Мои магазины', 'My shops')}</Link>
        <Link href={sellerLanguagePath('/me', language)} prefetch={false}>{t('Мой профиль', 'My profile')}</Link>
        {hasLegalReceipt && <Link href={sellerLanguagePath(href + '/legal-receipt', language)} prefetch={false}>
          {t('Квитанция подключения', 'Onboarding receipt')}</Link>}
        <form action={logout}>
          <input type="hidden" name="display_language" value={language} />
          <button type="submit">{t('Выйти', 'Sign out')}</button>
        </form>
      </nav>
      <header className="shop-header"><h1>{shop.name}</h1>
        <p>{owner ? 'Владелец' : 'Сотрудник'} <span aria-hidden="true">·</span> {shop.tenant_id}</p></header>
      <div className="shop-layout">
      <div className="shop-menu">
      <div className="shop-menu-bar">
        <button type="button" className="shop-menu-toggle" aria-controls="shop-navigation" aria-expanded="false">
          <span>Разделы магазина</span><strong>Обзор</strong>
        </button>
        <nav className="shop-shortcuts" aria-label="Быстрые переходы">
          {owner && <a href="#first-steps" aria-label="Мастер запуска">Мастер</a>}
          {(allowed(integrationOperation) || allowed('appearance.read')) &&
            <Link href={extensionsHref} aria-label={t('Центр расширений', 'Extension center')} prefetch={false}>
              {t('Расширения', 'Extensions')}</Link>}
        </nav>
      </div>
      <nav className="shop-navigation" id="shop-navigation" aria-label="Разделы магазина">
        <div className="shop-nav-group">
          <p>Работа магазина</p>
          <a href="#overview" aria-current="location">Обзор</a>
          {orders && <a href="#orders">Заказы</a>}
          {products && <a href="#catalog">Каталог</a>}
          {allowed('appearance.read') && <Link href={href + '/appearance'}>Оформление витрины</Link>}
          <a href="#seller-assistant">Помощник продавца</a>
        </div>
        {(owner || sale || sync || hosting || legalMode === 'required' || allowed(integrationOperation) ||
          allowed('appearance.read') || staff || domains || canReadPaymentDiscrepancies) && <div className="shop-nav-group">
          <p>Управление</p>
          {owner && <a href="#first-steps">Мастер запуска</a>}
          {(allowed(integrationOperation) || allowed('appearance.read')) &&
            <Link href={extensionsHref} prefetch={false}>{t('Центр расширений', 'Extension center')}</Link>}
          {sale && <a href="#sale">Доставка и условия продажи</a>}
          {(showManualSettings || allowed('integrations.manage')) && <a href="#payment-settings">Платёжное подключение</a>}
          {sync && <a href="#marketplace-imports">Синхронизации</a>}
          {canReadPaymentDiscrepancies && <Link href={href + '/payment-discrepancies'}
            aria-label="Журнал расхождений платежей и возвратов" prefetch={false}>Расхождения платежей</Link>}
          {staff && <a href="#staff">Сотрудники</a>}
          {domains && <a href="#domains">Проверенные домены</a>}
          {hosting && <a href="#hosting" lang={language}>{language === 'en' ? 'SaaS plan' : 'Тариф SaaS'}</a>}
          {legalMode === 'required' && <a href="#seller-service-rights">Обращение к оператору</a>}
        </div>}
      </nav>
      </div>
      <div className="shop-content">
      {selectedSetupStep && <p className="shop-setup-return"><a href="#first-steps">Вернуться к шагу мастера</a></p>}
      <div className="shop-default"><ShopOverview {...workspace} /></div>
      {owner && <div className="shop-area"><ShopSetup {...workspace} step={setupStep}
        manualPaymentMethods={manualSettings} manualPaymentSettingsError={manualPayment?.error} /></div>}
      {legalMode === 'required' && <div className="shop-area"><SellerServiceRights restriction={restriction}
        exportHref={orders && allowed('data.export') ? '#orders' : undefined} /></div>}
      <div className="shop-area"><SellerAgentPanel tenant={tenant} manageRetries={canManageSyncRetries(shop)} orderNames={names}
        allowMcpIssue={canIssueSellerMcp(legalMode, restriction)} /></div>
      {sale && <section className="shop-area" id="sale">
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

      {products && <section className="shop-area shop-quick-area" id="catalog"
        data-quiet={products.data?.length === 0 && !filtered ? true : undefined}>
        <h2 id="shop-catalog-title">Каталог</h2>
        <p className="shop-quick-link"><a href="#catalog">Открыть весь каталог</a></p>
        <form key={catalogPage.toString()} action={`${shopHref(tenant)}#catalog`} method="get" className="order-filter">
          {language === 'en' && <input type="hidden" name="lang" value={language} />}
          {selectedSetupStep && <input type="hidden" name="step" value={selectedSetupStep} />}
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
        {products.data?.length === 0 && <p className="shop-quick-empty">{filtered ? 'Товары не найдены.' : 'На этой странице нет товаров.'}</p>}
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
            <label id="new-product" tabIndex={-1}>Внешний ID <input name="external_id" required maxLength={128} /></label>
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

      {orders && <section className="shop-area shop-quick-area" id="orders"
        data-quiet={orders.data?.length === 0 && !channel ? true : undefined}>
        <h2>Заказы</h2>
        <p className="shop-quick-link"><a href="#orders">Открыть все заказы</a></p>
        <form action={`${shopHref(tenant)}#orders`} method="get" className="order-filter">
          {selectedSetupStep && <input type="hidden" name="step" value={selectedSetupStep} />}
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
        {orders.data?.length === 0 && <p className="shop-quick-empty">{channel ? 'Заказов в этом канале пока нет.' : 'На этой странице нет заказов.'}</p>}
        {orders.data?.map(order => {
          const external = order.channel !== null && additional.includes(order.channel);
          const next = external ? null : nextFulfillment(order.status, order.channel);
          const currency = order.currency && /^[A-Z]{3}$/.test(order.currency) ? order.currency : null;
          const exact = sellerOrderMoney(order.money, currency);
          const total = exact ? formatAdapterMoney(exact, 'ru-RU')
            : currency || external ? externalOrderAmount(order.total, currency)
              : order.total == null ? '—' : rubles.format(Number(order.total));
          return <details key={order.id}>
            <summary>{order.id} · {orderStatusLabel(order.status)} · {total}</summary>
            <p>{orderSourceLabel(order.channel, names)} · <time dateTime={order.created_at}>{orderDate.format(new Date(order.created_at))} UTC</time></p>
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

      {(sync || syncSearchRequested) && <section className="shop-area" id="marketplace-imports" aria-labelledby="marketplace-imports-title">
        <h2 id="marketplace-imports-title">Синхронизации</h2>
        {canReadSyncDetails ? <SyncDetailSearch key={JSON.stringify([tenant, ...syncFilterNames.map(name => query[name])])}
          href={shopHref(tenant)} shopFilters={shopFilters} filters={syncFilters}
          report={syncDetail?.data} error={syncDetail?.error} /> :
          syncDetail?.error && <p role="alert">{syncDetail.error}</p>}
        {sync?.error && <p role="alert">{sync.error}</p>}
        {sync?.data && <SyncReport report={sync.data} />}
      </section>}

      {staff && <section className="shop-area" id="staff">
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

      {domains && <section className="shop-area" id="domains">
        <h2>Проверенные домены</h2>
        {domains.error && <p role="alert">{domains.error}</p>}
        {domains.data && (domains.data.length ? <ul>{domains.data.map(domain => <li key={domain}><a href={`https://${domain}`}>{domain}</a></li>)}</ul> : <p>Проверенных доменов пока нет.</p>)}
        <p>Проверку владения и привязку домена выполняет оператор.</p>
      </section>}

      {(showManualSettings || allowed('integrations.manage')) && <section className="shop-area" id="payment-settings">
        <h2>Платёжное подключение</h2>
        {showManualSettings && <section id="manual-payment-settings" aria-labelledby="manual-payment-settings-title">
          <h3 id="manual-payment-settings-title">Способы оплаты и срок резерва</h3>
          {manualSettings ? <>
            <p>Резерв отсчитывается от создания заказа. Сохраняемые условия применяются к новым заказам.</p>
            <ManualPaymentSettingsForm key={tenant} initial={manualSettings}
              save={saveManualPaymentSettings.bind(null, tenant, manualSettings.version)} />
          </> : <p role="alert">Не удалось загрузить настройки оплаты. Обновите страницу для повторной проверки.</p>}
        </section>}
        {allowed('integrations.manage') && <ActionForm action={changeShop.bind(null, tenant, 'psp')} submit="Проверить подключение">
          <label>Настройка <select name="profile" defaultValue="configured-test">
            <option value="configured-test">Тестовый профиль магазина</option>
          </select></label>
        </ActionForm>}
      </section>}

      {hosting && <div className="shop-area"><HostingPanel tenant={tenant} hosting={hosting} canIssue={shop.role === 'owner'} language={language}
        billingBlocked={legalMode !== 'pilot'} showLegalCheck={legalMode === 'required' && shop.role === 'owner'} /></div>}
      </div>
      </div>
    </main>
  );
}
