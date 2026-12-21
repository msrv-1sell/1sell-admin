'use client';

import { useActionState, type ReactNode } from 'react';
import type { FormResult } from './actions';
import type { SellerLanguage } from './seller-language';

export function ActionForm({ action, submit, children, disabled, language }: {
  action: (state: FormResult, data: FormData) => Promise<FormResult>;
  submit: string;
  children: ReactNode;
  disabled?: boolean;
  language?: SellerLanguage;
}) {
  const [result, dispatch, pending] = useActionState(action, { message: '' });
  return (
    <form action={dispatch}>
      <fieldset disabled={pending}>
        {language && <input type="hidden" name="display_language" value={language} />}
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
