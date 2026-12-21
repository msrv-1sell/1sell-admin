'use client';

import { useEffect, useState } from 'react';
import { ActionForm } from '../../../action-form';
import type { FormResult } from '../../../actions';

const utcDeadline = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });

export function ReservedPackingForm({ action, orderId, expiresAt }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  orderId: string;
  expiresAt: string;
}) {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let timer: number;
    function checkDeadline() {
      window.clearTimeout(timer);
      const remaining = Date.parse(expiresAt) - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2_147_483_647));
    }
    checkDeadline();
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('pageshow', checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('pageshow', checkDeadline);
    };
  }, [expiresAt]);

  if (expired) return <p role="status">Срок резерва истёк. Обновите карточку заказа.</p>;

  return <ActionForm action={action} submit="Подтвердить упаковку">
    <input type="hidden" name="order" value={orderId} />
    <input type="hidden" name="status" value="packed" />
    <p>Резерв действует до <time dateTime={expiresAt}>{utcDeadline.format(new Date(expiresAt))} UTC</time>.</p>
    <p>Подтверждение упаковки спишет товар со склада один раз. Оплата учитывается отдельно.</p>
  </ActionForm>;
}
