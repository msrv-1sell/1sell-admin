'use client';

import { useActionState, useState } from 'react';
import type { SellerLanguage } from '../../../../seller-language';
import { studioDesignByteLimit } from '../../../../studio-design';
import { changeStudioDesign } from '../../../../studio-pro-actions';
import { studioProCopy } from '../../../../studio-pro-copy';

export function StudioDraftForm({ tenant, locale, revision }: {
  tenant: string; locale: SellerLanguage; revision: string;
}) {
  const copy = studioProCopy[locale];
  const [design, setDesign] = useState('');
  const [baseRevision, setBaseRevision] = useState(revision);
  const [result, dispatch, pending] = useActionState(async (previous: { message: string }, form: FormData) => {
    const next = await changeStudioDesign(tenant, 'draft', locale, previous, form);
    if (next.message === copy.saved) setDesign('');
    return next;
  }, { message: '' });

  return <form action={dispatch}>
    <fieldset disabled={pending}>
      <input type="hidden" name="draft_version" value={design ? baseRevision : revision} />
      <label htmlFor="studio-json">{copy.designJson}</label>
      <p id="studio-json-hint">{copy.agentResultHint}</p>
      <textarea id="studio-json" aria-describedby="studio-json-hint" name="design" rows={6} required
        maxLength={studioDesignByteLimit} spellCheck={false} value={design} onChange={event => {
          if (!design) setBaseRevision(revision);
          setDesign(event.target.value);
        }} />
      <button type="submit">{copy.agentResult}</button>
    </fieldset>
    <p role="status">{result.message}</p>
  </form>;
}
