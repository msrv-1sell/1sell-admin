'use client';

import { useActionState, useEffect, useState } from 'react';
import type { SellerLanguage } from '../../../../seller-language';
import { parseStudioDesignText, studioDesignByteLimit } from '../../../../studio-design';
import { changeStudioDesign } from '../../../../studio-pro-actions';
import { studioProCopy } from '../../../../studio-pro-copy';
import { storefrontReviewCopy } from '../../../../storefront-review-copy';
import { AppearanceCopyButton } from '../storefront-review';

export function StudioDraftForm({ tenant, locale, revision }: {
  tenant: string; locale: SellerLanguage; revision: string;
}) {
  const copy = studioProCopy[locale];
  const reviewCopy = storefrontReviewCopy[locale];
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [design, setDesign] = useState('');
  const [baseRevision, setBaseRevision] = useState(revision);
  const [replace, setReplace] = useState<string>();
  const [result, dispatch, pending] = useActionState(async (previous: { message: string }, form: FormData) => {
    setReplace(undefined);
    const next = await changeStudioDesign(tenant, 'draft', locale, previous, form);
    if (next.message === copy.saved) setDesign('');
    return next;
  }, { message: '' });

  const editingRevision = design ? baseRevision : revision;
  const replaceKey = editingRevision + '/' + locale;
  const localCopy = design ? parseStudioDesignText(design) : undefined;
  return <form action={dispatch}>
    <fieldset disabled={!ready || pending}>
      <input type="hidden" name="draft_version" value={editingRevision} />
      <label htmlFor="studio-json">{copy.designJson}</label>
      <p id="studio-json-hint">{copy.agentResultHint}</p>
      <textarea id="studio-json" aria-describedby="studio-json-hint" name="design" rows={6} required
        maxLength={studioDesignByteLimit} spellCheck={false} value={design} onChange={event => {
          if (!design) setBaseRevision(revision);
          setReplace(undefined);
          setDesign(event.target.value);
        }} />
      {localCopy && <AppearanceCopyButton settings={localCopy} label={reviewCopy.downloadLocal} name="studio-editor.json" />}
      {editingRevision && <label key={replaceKey} className="studio-check">
        <input type="checkbox" name="replace_draft" required checked={replace === replaceKey} onChange={event => setReplace(event.target.checked ? replaceKey : undefined)} />{reviewCopy.replaceStudio}
      </label>}
      <button type="submit">{copy.agentResult}</button>
    </fieldset>
    <p role="status">{result.message}</p>
  </form>;
}
