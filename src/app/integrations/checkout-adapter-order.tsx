'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { sellerText, type SellerLanguage } from '../seller-language';
import { adapterMessage, adapterPost } from './checkout-adapter-form';
import { matches, record, uuid } from './checkout-adapter-data';
import { formatAdapterMoney, minorUnits, parseRefundSelection, shipmentActionKinds, type CarrierOrder, type RefundSelection, type RefundState,
  type ShipmentActionKind, type ShipmentOperation as Operation } from './checkout-adapter-order-data';

type Notice = { text: string; error?: boolean };
type OrderItemLabel = { offer_id: string; title: string | null; sku: string | null };

export function CarrierShipmentPanel({ initial, endpoint, canWrite, lang, orderItems }: {
  initial: CarrierOrder; endpoint: string; canWrite: boolean; lang: SellerLanguage; orderItems: OrderItemLabel[];
}) {
  const t = sellerText(lang);
  const [delivery, setDelivery] = useState(initial);
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState<Notice>();
  const inFlight = useRef(false);
  const states: Record<string, string> = {
    pending: t('Ожидает подтверждения', 'Awaiting confirmation'), created: t('Создано', 'Created'),
    in_transit: t('В пути', 'In transit'), delivered: t('Доставлено', 'Delivered'),
    failed: t('Ошибка', 'Failed'), cancelled: t('Отменено', 'Cancelled'), unknown: t('Требуется сверка', 'Check status'),
  };
  const labels = {
    create: t('Оформить отправление', 'Create shipment'), reconcile: t('Сверить статус', 'Check status'),
    cancel: t('Отменить отправление', 'Cancel shipment'), prepare_label: t('Подготовить PDF-этикетку', 'Prepare PDF label'),
    label: t('Скачать PDF-этикетку', 'Download PDF label'),
  };
  const actionNames = { label: t('Подготовка этикетки', 'Label preparation'), cancel: t('Отмена отправления', 'Shipment cancellation') };
  const actionStates = {
    pending: t('В обработке', 'In progress'), succeeded: t('Подтверждено', 'Confirmed'),
    failed: t('Не удалось выполнить', 'Failed'), unknown: t('Требуется сверка', 'Awaiting reconciliation'),
  };

  async function refreshDelivery() {
    const latest = await fetch(endpoint, { cache: 'no-store' });
    if (!latest.ok) throw latest.status;
    setDelivery(await latest.json());
  }

  async function run(id: string, operation: Operation | 'check_action', kind?: ShipmentActionKind) {
    if ((!canWrite && operation !== 'label' && operation !== 'check_action') ||
        stale || inFlight.current || (operation === 'cancel' && confirm !== id)) return;
    inFlight.current = true;
    setPending(true);
    setNotice(undefined);
    try {
      const url = endpoint + '&shipment_id=' + encodeURIComponent(id);
      if (operation === 'check_action' && kind) {
        const status = await fetch(url + '&shipment_action=' + kind, { cache: 'no-store' });
        if (!status.ok) throw status.status;
        await refreshDelivery();
      } else if (operation === 'label') {
        const response = await fetch(url, { cache: 'no-store' });
        if (response.status === 202) {
          setNotice({ text: t('Этикетка готовится. Повторите скачивание позже.', 'The label is being prepared. Try downloading it later.') });
          return;
        }
        if (!response.ok) throw response.status;
        const pdf = await response.blob();
        if (pdf.type !== 'application/pdf') throw 502;
        const blob = URL.createObjectURL(pdf);
        const link = document.createElement('a');
        link.href = blob;
        link.download = 'shipment-label.pdf';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(blob), 1000);
      } else if (operation !== 'check_action') {
        setDelivery(await adapterPost(url, { action: operation }));
      }
    } catch (error) {
      setNotice({ text: adapterMessage(error, lang), error: true });
      if ([401, 403, 404].some(status => status === error)) setStale(true);
      else {
        try { await refreshDelivery(); } catch { setStale(true); }
      }
    } finally {
      inFlight.current = false;
      setConfirm(undefined);
      setPending(false);
    }
  }

  const itemLabels = new Map(orderItems.map(item => [item.offer_id, { title: item.title?.trim(), sku: item.sku?.trim() }]));
  const parcelLabels = new Map(delivery.parcels.map((parcel, index) => [parcel.parcel_id, t('Место', 'Parcel') + ' ' + (index + 1)]));
  const number = new Intl.NumberFormat(lang);
  const grams = (value: number) => number.format(value) + '\u00a0' + t('г', 'g');

  return <section className="provider-profile" lang={lang} aria-labelledby="adapter-delivery" aria-busy={pending}>
    <h2 id="adapter-delivery">{t('Доставка заказа', 'Order delivery')}</h2>
    <dl>
      <dt>{t('Способ получения', 'Delivery method')}</dt><dd>{delivery.method === 'door'
        ? t('Курьерская доставка', 'Courier delivery') : t('Пункт выдачи', 'Pickup point')}{delivery.label && ' · ' + delivery.label}</dd>
      {delivery.address && <><dt>{delivery.method === 'door' ? t('Адрес доставки', 'Delivery address') : t('Адрес пункта выдачи', 'Pickup point address')}</dt>
        <dd>{delivery.address}</dd></>}
      {delivery.pickup_point_id && <><dt>{t('Код пункта выдачи', 'Pickup point code')}</dt><dd>{delivery.pickup_point_id}</dd></>}
      <dt>{t('Стоимость доставки', 'Shipping cost')}</dt><dd>{formatAdapterMoney(delivery.money, lang)}</dd>
      {delivery.eta && <><dt>{t('Срок доставки, дней', 'Delivery window, days')}</dt>
        <dd>{delivery.eta.min_days === delivery.eta.max_days ? delivery.eta.min_days : `${delivery.eta.min_days}–${delivery.eta.max_days}`}</dd></>}
    </dl>
    {delivery.parcels.length > 0 && <section aria-labelledby="adapter-parcels">
      <h3 id="adapter-parcels">{t('Состав грузовых мест', 'Parcel contents')}</h3>
      <ul className="adapter-parcels">
        {delivery.parcels.map(parcel => <li key={parcel.parcel_id}>
          <h4>{parcelLabels.get(parcel.parcel_id)}</h4>
          <dl>
            <div><dt>{t('Внешние размеры', 'Outer dimensions')}</dt>
              <dd>{[parcel.outer_mm.length, parcel.outer_mm.width, parcel.outer_mm.height].map(value => number.format(value)).join(' × ')}{'\u00a0'}{t('мм', 'mm')}</dd></div>
            <div><dt>{t('Вес с упаковкой', 'Packed weight')}</dt><dd>{grams(parcel.gross_g)}</dd></div>
            {parcel.volumetric_weight_g !== undefined && <div>
              <dt>{t('Объёмный вес', 'Volumetric weight')}</dt><dd>{grams(parcel.volumetric_weight_g)}</dd></div>}
            {parcel.chargeable_weight_g !== undefined && <div>
              <dt>{t('Вес по тарифу', 'Chargeable weight')}</dt><dd>{grams(parcel.chargeable_weight_g)}</dd></div>}
          </dl>
          <ul className="adapter-parcel-items" aria-label={t('Товары в месте', 'Items in parcel')}>
            {parcel.items.map(item => {
              const labels = itemLabels.get(item.offer_id);
              return <li key={item.offer_id}>
                <span>{labels?.title || labels?.sku || t('Товар', 'Item')}
                  {labels?.title && labels.sku && labels.title !== labels.sku && <small>{labels.sku}</small>}</span>
                <span>{number.format(item.quantity)}{'\u00a0'}{t('шт.', 'pcs')}</span>
              </li>;
            })}
          </ul>
        </li>)}
      </ul>
    </section>}
    {delivery.shipments.map(shipment => <section key={shipment.shipment_id} className="profile-group">
      <h3>{t('Отправление', 'Shipment')} <span>{shipment.shipment_id}</span></h3>
      <dl>
        <dt>{t('Грузовые места', 'Parcels')}</dt><dd>{shipment.parcel_ids.map(id => parcelLabels.get(id) ?? id).join(', ')}</dd>
        <dt>{t('Статус', 'Status')}</dt>
        <dd>{shipment.status ? states[shipment.status] ?? states.unknown : t('Ещё не оформлено', 'Not created yet')}</dd>
        {shipment.tracking_number && <><dt>{t('Трек-номер', 'Tracking number')}</dt><dd>{shipment.tracking_number}</dd></>}
        {shipmentActionKinds.map(kind => {
          const status = shipment.action_statuses?.[kind];
          return status && <div key={kind}>
            <dt>{actionNames[kind]}</dt>
            <dd><span aria-live="polite">{actionStates[status]}</span>{' '}
              {!stale && (status === 'pending' || status === 'unknown') &&
                <button type="button" disabled={pending || confirm === shipment.shipment_id}
                  aria-label={t('Обновить статус', 'Refresh status') + ' · ' + actionNames[kind]}
                  onClick={() => void run(shipment.shipment_id, 'check_action', kind)}>{t('Обновить статус', 'Refresh status')}</button>}
            </dd>
          </div>;
        })}
      </dl>
      {!stale && <div className="profile-actions">
        {shipment.actions.filter(action => (canWrite || action === 'label') &&
          !(action === 'cancel' && shipment.action_statuses?.cancel)).map(action => <button key={action} type="button" disabled={pending || confirm === shipment.shipment_id}
          className={action === 'cancel' ? 'profile-danger' : action === 'create' ? 'profile-primary' : undefined}
          onClick={() => action === 'cancel' ? setConfirm(shipment.shipment_id) : void run(shipment.shipment_id, action)}>{labels[action]}</button>)}
      </div>}
      {confirm === shipment.shipment_id && <div className="profile-confirmation">
        <p>{t('Подтвердите отмену этого отправления.', 'Confirm cancellation of this shipment.')}</p>
        <button type="button" className="profile-danger-confirm" disabled={pending}
          onClick={() => void run(shipment.shipment_id, 'cancel')}>{t('Подтвердить отмену', 'Confirm cancellation')}</button>{' '}
        <button type="button" disabled={pending} onClick={() => setConfirm(undefined)}>{t('Назад', 'Back')}</button>
      </div>}
    </section>)}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

type Intent = { key: string; selection: RefundSelection; expiresAt: number; refundId?: string };
const refundSlot = '1sell:checkout-adapter-refund:v1';

function pendingRefund(scope: string): Intent | undefined {
  try {
    const data = record(JSON.parse(sessionStorage.getItem(refundSlot) ?? 'null'));
    const intent = record(data?.intent);
    const selection = parseRefundSelection(intent?.selection);
    if (data?.scope === scope && intent && matches(intent.key, uuid) && Number.isSafeInteger(intent.expiresAt) &&
        typeof intent.expiresAt === 'number' && selection) {
      return { key: intent.key, expiresAt: intent.expiresAt, selection,
        ...(matches(intent.refundId, uuid) ? { refundId: intent.refundId } : {}) };
    }
    if (data?.scope !== scope) sessionStorage.removeItem(refundSlot);
  } catch {
    // An unreadable record is not a request to resume.
  }
}

function persistRefund(scope: string, intent?: Intent) {
  try {
    if (intent) sessionStorage.setItem(refundSlot, JSON.stringify({ scope, intent }));
    else if (pendingRefund(scope)) sessionStorage.removeItem(refundSlot);
    return true;
  } catch { return false; }
}

export function AdapterRefundPanel({ initial, endpoint, scope, lang, canWrite, paymentReceiptCovered, coveredRefunds, hasFiscalState }: {
  initial: RefundState; endpoint: string; scope: string; lang: SellerLanguage; canWrite: boolean;
  paymentReceiptCovered?: boolean; coveredRefunds?: string[]; hasFiscalState?: boolean;
}) {
  const t = sellerText(lang);
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [selection, setSelection] = useState<RefundSelection>();
  const [intent, setIntent] = useState<Intent>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const inFlight = useRef(false);
  const format = (amount: RefundState['remaining']) => formatAdapterMoney(amount, lang);

  useEffect(() => {
    const previous = pendingRefund(scope);
    if (previous?.refundId && initial.refunds.some(refund => refund.refund_id === previous.refundId &&
        (refund.status === 'succeeded' || refund.status === 'failed'))) {
      persistRefund(scope);
    } else setIntent(previous);
    setReady(true);
  }, [scope, initial.refunds]);

  function lineTitle(lineId: string, title?: string) {
    return lineId === 'delivery' ? t('Доставка', 'Delivery') : title ?? t('Позиция', 'Item') + ' ' + lineId.replace(/^item-/, '');
  }
  const statusLabels = {
    pending: t('В обработке', 'Pending'), succeeded: t('Успешно', 'Succeeded'),
    failed: t('Не выполнено', 'Failed'), unknown: t('Требуется сверка', 'Awaiting reconciliation'),
    cancelled: t('Не зарегистрирован', 'Not registered'),
  };

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const lines = state.available_lines.flatMap<{ line_id: string; minor_units?: number; quantity?: string }>(line => {
      const raw = data.get(line.line_id);
      if (typeof raw !== 'string' || raw.trim() === '') return [];
      if (line.line_id === 'delivery') return [{ line_id: line.line_id, minor_units: minorUnits(raw, state.remaining) }];
      return [{ line_id: line.line_id, quantity: raw.trim().replace(',', '.').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') }];
    });
    const parsed = parseRefundSelection({ lines });
    if (parsed) { setNotice(undefined); setSelection(parsed); }
    else setNotice({ error: true, text: t('Выберите позиции или укажите долю доставки.', 'Choose items or enter a shipping amount.') });
  }

  async function refresh() {
    const response = await fetch(endpoint, { cache: 'no-store' });
    if (!response.ok) throw response.status;
    const updated: RefundState = await response.json();
    setState(updated);
    if (hasFiscalState) router.refresh();
    const previous = pendingRefund(scope);
    if (previous?.refundId && updated.refunds.some(refund => refund.refund_id === previous.refundId &&
        (refund.status === 'succeeded' || refund.status === 'failed'))) {
      persistRefund(scope);
      setIntent(undefined);
    }
  }

  function refundError(error: unknown) {
    if ([401, 403, 404].some(status => status === error)) {
      persistRefund(scope);
      setIntent(undefined);
      setBlocked(true);
    }
    setNotice({ error: true, text: adapterMessage(error, lang) });
  }

  async function reviewStatus() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    try { await refresh(); } catch (error) { refundError(error); }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function send(previous?: Intent) {
    if (!canWrite || blocked || !ready || inFlight.current || (!previous && (!selection || intent))) return;
    if (previous && previous.expiresAt <= Date.now()) return;
    const pending = previous ?? { key: crypto.randomUUID(), selection: selection!, expiresAt: Date.now() + 23 * 60 * 60 * 1000 };
    if (!persistRefund(scope, pending)) {
      setNotice({ error: true, text: t('Не удалось сохранить данные для безопасного повтора.', 'The browser could not store the data for a safe retry.') });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    setIntent(pending);
    setSelection(undefined);
    try {
      const refund = await adapterPost(endpoint, pending.selection, pending.key);
      if (refund.status === 'succeeded' || refund.status === 'failed') {
        persistRefund(scope);
        setIntent(undefined);
      } else if (matches(refund.refund_id, uuid)) {
        const updated = { ...pending, refundId: refund.refund_id };
        persistRefund(scope, updated);
        setIntent(updated);
      }
      setNotice({ text: t('Результат возврата получен.', 'Refund status received.') });
      await refresh();
    } catch (error) {
      if (!previous && (error === 409 || error === 422)) {
        persistRefund(scope);
        setIntent(undefined);
        await refresh().catch(() => undefined);
      }
      refundError(error);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const editable = ready && canWrite && !blocked && !intent && !busy;
  return <section lang={lang} className="provider-profile" aria-labelledby="adapter-refunds" aria-busy={busy}>
    <h2 id="adapter-refunds">{t('Возвраты оплаты', 'Payment refunds')}</h2>
    <p>{t('Доступно к возврату', 'Available to refund')} <strong>{format(state.remaining)}</strong></p>
    {!paymentReceiptCovered && <p>{t('Чек оплаты', 'Payment receipt')} · {state.payment_receipt_status ? statusLabels[state.payment_receipt_status] : '—'}</p>}
    {editable && !selection && state.remaining.minor_units > 0 && <>
      {state.can_partial_refund && <form method="post" onSubmit={prepare}>
        <fieldset className="profile-group">
          <legend>{t('Частичный возврат', 'Partial refund')}</legend>
          {state.available_lines.filter(line => line.money.minor_units > 0).map(line => <label key={line.line_id}>
            {lineTitle(line.line_id, line.title)} · {t('Доступно', 'Available')} {line.line_id === 'delivery' ? format(line.money)
              : `${line.quantity} · ${format(line.money)}`}
            <input name={line.line_id} maxLength={18} inputMode="decimal" aria-label={line.line_id === 'delivery'
              ? t('Сумма возврата доставки', 'Shipping refund amount') : t('Количество, позиция ', 'Quantity, item ') + line.line_id.slice(5)} />
          </label>)}
          <button type="submit">{t('Проверить выбор', 'Review selection')}</button>
        </fieldset>
      </form>}
      {state.can_full_refund && <button type="button" onClick={() => setSelection({ full: true })}>
        {t('Вернуть весь доступный остаток', 'Refund the full available amount')}
      </button>}
    </>}
    {editable && selection && <div className="profile-confirmation">
      <p>{'full' in selection ? t('Подтвердите возврат всего доступного остатка.', 'Confirm refund of the full available amount.')
        : t('Подтвердите выбранные позиции. Сумму возврата по товарам определит сервер.', 'Confirm the selected items. The server determines the item refund total.')}</p>
      {'lines' in selection && <ul>{selection.lines.map(line => <li key={line.line_id}>
        {lineTitle(line.line_id, state.available_lines.find(item => item.line_id === line.line_id)?.title)} · {
          'minor_units' in line ? format({ ...state.remaining, minor_units: line.minor_units }) : line.quantity}</li>)}</ul>}
      <button type="button" className="profile-danger-confirm" onClick={() => void send()}>{t('Подтвердить возврат', 'Confirm refund')}</button>{' '}
      <button type="button" onClick={() => setSelection(undefined)}>{t('Назад', 'Back')}</button>
    </div>}
    {intent && !blocked && <>
      <p role="status">{t('Есть неподтверждённый возврат. Проверьте прежнюю операцию.', 'A refund is awaiting confirmation. Check the existing operation.')}</p>
      {intent.expiresAt > Date.now() ? <button type="button" disabled={busy || !canWrite} onClick={() => void send(intent)}>
        {t('Повторить прежний запрос', 'Retry the same request')}
      </button> : <p>{t('Срок повтора истёк. Обновите историю для проверки.', 'The retry window expired. Refresh the history to check the status.')}</p>}
    </>}
    {!blocked && <button type="button" disabled={busy} onClick={() => void reviewStatus()}>{t('Обновить историю', 'Refresh history')}</button>}
    {state.refunds.length > 0 && <ul>{state.refunds.map(refund => <li key={refund.refund_id}>
      <strong>{format(refund.money)}</strong>
      <dl>
        <dt>{t('Деньги', 'Money')}</dt><dd>{statusLabels[refund.status]}</dd>
        {!coveredRefunds?.includes(refund.refund_id) &&
          <><dt>{t('Возвратный чек', 'Refund receipt')}</dt><dd>{refund.receipt_status ? statusLabels[refund.receipt_status] : '—'}</dd></>}
      </dl>
      <ul>{refund.lines.map(line => <li key={line.line_id}>{lineTitle(line.line_id)} · {line.quantity && line.line_id !== 'delivery' ? line.quantity + ' · ' : ''}{format(line.money)}</li>)}</ul>
    </li>)}</ul>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}
