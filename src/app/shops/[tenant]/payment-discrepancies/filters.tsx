'use client';

import { useState, type ReactNode } from 'react';

export function PaymentDiscrepancyFilters({ href, state, orderId, limit, children }: {
  href: string;
  state: 'open' | 'resolved';
  orderId: string;
  limit: number;
  children: ReactNode;
}) {
  const [edited, setEdited] = useState(false);
  return <>
    <form action={href} method="get" onChange={() => setEdited(true)} onSubmit={() => setEdited(true)}>
      <fieldset>
        <label>Состояние <select name="state" defaultValue={state}>
          <option value="open">Открытые</option>
          <option value="resolved">Устранённые</option>
        </select></label>
        <label>Номер заказа <input name="order_id" defaultValue={orderId} pattern={String.raw`(?=.*\S).{1,64}`}
          title="До 64 символов" /></label>
        <label>Строк в списке <input type="number" name="limit" min={1} max={50} required defaultValue={limit} /></label>
        <button type="submit">Показать</button>
      </fieldset>
    </form>
    {!edited && children}
  </>;
}
