'use client';

import { startTransition, useActionState } from 'react';
import { manualPaymentLabels, reserveHours, transferInstructionsLimit,
  type ManualPaymentSettings, type ManualPaymentSettingsResult } from './manual-payment-data';

export function ManualPaymentSettingsForm({ initial, save }: {
  initial: ManualPaymentSettings;
  save: (previous: ManualPaymentSettingsResult, data: FormData) => Promise<ManualPaymentSettingsResult>;
}) {
  const [result, dispatch, pending] = useActionState(save, { message: '' });
  const receipt = initial.on_receipt;
  const transfer = initial.bank_transfer;
  return <form className="manual-payment-settings" action={dispatch} onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }}>
    <fieldset key={initial.version} disabled={pending || result.conflict} className="manual-payment-methods">
      <legend>Способы оплаты</legend>
      <fieldset className="manual-payment-method">
        <legend>{manualPaymentLabels.on_receipt}</legend>
        <label className="profile-checkbox"><input type="checkbox" name="receipt_enabled" defaultChecked={receipt.enabled} />
          Разрешить оплату при получении</label>
        <label>Срок резерва при получении, ч
          <input type="number" inputMode="numeric" min={reserveHours.min} max={reserveHours.max} step={1} required
            name="receipt_hours" defaultValue={receipt.reserve_hours} />
        </label>
        <p>Заказ можно упаковать до получения оплаты.</p>
      </fieldset>
      <fieldset className="manual-payment-method">
        <legend>{manualPaymentLabels.bank_transfer}</legend>
        <label className="profile-checkbox"><input type="checkbox" name="transfer_enabled" defaultChecked={transfer.enabled} />
          Разрешить перевод по реквизитам</label>
        <label>Срок резерва при переводе, ч
          <input type="number" inputMode="numeric" min={reserveHours.min} max={reserveHours.max} step={1} required
            name="transfer_hours" defaultValue={transfer.reserve_hours} />
        </label>
        <label>Инструкция для оплаты переводом
          <textarea name="transfer_instructions" defaultValue={transfer.instructions} rows={4}
            aria-describedby="manual-payment-instructions-hint" />
        </label>
        <p id="manual-payment-instructions-hint">Инструкция обязательна для перевода, до {transferInstructionsLimit} знаков.
          Покупатель увидит её в своём заказе.</p>
        <label className="profile-checkbox"><input type="checkbox" name="transfer_confirmation"
          defaultChecked={transfer.require_confirmation_before_packing} /> Требовать подтверждение оплаты перед упаковкой</label>
      </fieldset>
      <button type="submit" className="shop-primary">{pending ? 'Сохраняем…' : 'Сохранить способы оплаты'}</button>
    </fieldset>
    {result.message && <p role={result.error ? 'alert' : 'status'}>{result.message}</p>}
    {result.conflict && <button type="button" onClick={() => window.location.reload()}>Загрузить действующие настройки</button>}
  </form>;
}
