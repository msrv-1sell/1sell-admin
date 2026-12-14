'use client';

import { useActionState, type ReactNode } from 'react';
import type { FormResult } from './actions';

export function ActionForm({ action, submit, children, disabled }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  submit: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const [result, dispatch, pending] = useActionState(action, { message: '' });
  return (
    <form action={dispatch}>
      <fieldset disabled={pending}>
        {children}
        <button type="submit" disabled={disabled}>{submit}</button>
      </fieldset>
      <div role="status">
        {result.message}
        {result.secret && <p><code>{result.secret}</code></p>}
      </div>
    </form>
  );
}
