'use client';

import { useEffect, useRef, useState } from 'react';
import { shipmentLabels, type ShipmentState } from '../../../integrations/cdek-shipment';

type Operation = 'create' | 'sync' | 'cancel' | 'label' | 'download';
const terminal = ['REMOVED', 'DELETED', 'DELIVERED'];

export function ShipmentPanel({ initial, endpoint, canWrite, canCreate }: {
  initial: ShipmentState; endpoint: string; canWrite: boolean; canCreate: boolean;
}) {
  const [state, setState] = useState<ShipmentState | null>(initial);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const shipment = state?.kind === 'ready' ? state.shipment : null;

  async function perform(operation: Operation) {
    if (controller.current || !state || !canWrite || (operation === 'cancel' && !confirm)) return;
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setNotice(undefined);
    const download = operation === 'download';
    try {
      const target = endpoint + '&operation=' + (download ? 'label' : operation);
      const response = await fetch(target, { cache: 'no-store', signal: request.signal,
        ...(download ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' }, body: '{}' }),
      });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        setState(null);
        setConfirm(false);
        setNotice({ error: true, text: response.status === 404 ? 'Отправление недоступно.' : 'Доступ к отправлению закрыт.' });
        return;
      }
      if (!response.ok) {
        if (operation === 'create' || operation === 'cancel') {
          const current = await fetch(endpoint, { cache: 'no-store', signal: request.signal });
          if (current.ok) setState(await current.json());
          if ([401, 403, 404].includes(current.status)) setState(null);
          setConfirm(false);
        }
        setNotice({ error: true, text: response.status === 409 ? 'Действие недоступно в текущем состоянии заказа или отправления.'
          : operation === 'create' || operation === 'cancel' ? 'Ответ СДЭК не подтверждён. Сверьте состояние отправления.'
            : 'Данные СДЭК временно недоступны. Повторите позже.' });
        return;
      }
      if (response.status === 202) {
        if (operation === 'label') setState(current => current?.kind === 'ready'
          ? { kind: 'ready', shipment: { ...current.shipment, label_requested: true } } : current);
        const retry = response.headers.get('retry-after');
        setNotice({ text: retry ? `Этикетка формируется. Повторите скачивание через ${retry} с.` : 'Этикетка формируется. Повторите скачивание позже.' });
        return;
      }
      if (download) {
        const pdf = await response.blob();
        if (pdf.type !== 'application/pdf') throw new Error('Invalid label');
        const url = URL.createObjectURL(pdf);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'shipment-label.pdf';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice({ text: 'Этикетка скачивается.' });
      } else {
        setState(await response.json());
        setConfirm(false);
        if (operation === 'cancel') setNotice({ text: 'Сверьте состояние, чтобы проверить подтверждение отмены.' });
      }
    } catch {
      if (!request.signal.aborted) setNotice({ error: true, text: 'Запрос не подтверждён. Обновите страницу для проверки состояния.' });
    } finally {
      controller.current = null;
      if (!request.signal.aborted) setPending(false);
    }
  }

  const finished = shipment && terminal.includes(shipment.status);
  const canCancel = shipment && !shipment.cancel_requested && ['ACCEPTED', 'CREATED'].includes(shipment.status);
  const canRequestLabel = shipment && !shipment.label_requested && !shipment.cancel_requested && !finished &&
    !['UNKNOWN', 'PENDING', 'CANCEL_PENDING'].includes(shipment.status);

  return <section className="provider-profile" aria-labelledby="order-shipment" aria-busy={pending}>
    <h2 id="order-shipment">Отправление СДЭК</h2>
    {state?.kind === 'missing' && <>
      <p>Отправление ещё не оформлено.</p>
      {canWrite && canCreate && <button className="profile-primary" type="button" disabled={pending}
        onClick={() => void perform('create')}>Оформить отправление</button>}
    </>}
    {shipment && <>
      <dl>
        <dt>Статус отправления</dt><dd>{shipmentLabels[shipment.status]}</dd>
        <dt>Номер СДЭК</dt><dd>{shipment.cdek_number ?? 'Номер ещё не присвоен'}</dd>
      </dl>
      {shipment.refund_review_required && <p role="status">По заказу есть возврат. Проверьте незавершённое отправление.</p>}
      {canWrite && <div className="profile-actions">
        <button type="button" disabled={pending} onClick={() => void perform('sync')}>Сверить статус</button>
        {canRequestLabel && <button type="button" disabled={pending} onClick={() => void perform('label')}>Запросить этикетку</button>}
        {shipment.label_requested && !shipment.cancel_requested && !finished && <button type="button" disabled={pending}
          onClick={() => void perform('download')}>Скачать PDF-этикетку</button>}
        {canCancel && <button className="profile-danger" type="button" disabled={pending || confirm}
          onClick={() => setConfirm(true)}>Отменить отправление</button>}
      </div>}
    </>}
    {confirm && <div className="profile-confirmation">
      <p>Подтвердите запрос отмены отправления в СДЭК.</p>
      <div className="profile-actions">
        <button className="profile-danger profile-danger-confirm" type="button" disabled={pending}
          onClick={() => void perform('cancel')}>Подтвердить отмену</button>
        <button type="button" disabled={pending} onClick={() => setConfirm(false)}>Закрыть</button>
      </div>
    </div>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}
