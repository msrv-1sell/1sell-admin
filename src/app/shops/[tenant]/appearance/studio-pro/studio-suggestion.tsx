'use client';

import { useActionState, useEffect, useState } from 'react';
import { ActionForm } from '../../../../action-form';
import type { SellerLanguage } from '../../../../seller-language';
import type { StudioDesign } from '../../../../studio-design';
import { changeStudioDesign, suggestStudioDesign } from '../../../../studio-pro-actions';
import { studioProCopy } from '../../../../studio-pro-copy';
import { storefrontReviewCopy } from '../../../../storefront-review-copy';
import { StudioComparison } from './studio-comparison';
import { StudioPreview, type StudioBrand } from './studio-preview';

export function StudioSuggestion({ tenant, locale, revision, brand, published, mediaOrigin }: {
  tenant: string; locale: SellerLanguage; revision: string; brand: StudioBrand; published: StudioDesign | null; mediaOrigin: string | null;
}) {
  const copy = studioProCopy[locale];
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [result, request, pending] = useActionState(suggestStudioDesign.bind(null, tenant, locale), { message: '' });
  return <section className="studio-admin-section" aria-labelledby="studio-ai-suggest">
    <h2 id="studio-ai-suggest">{copy.suggest}</h2>
    <p>{copy.suggestBudget}</p>
    <form action={request}>
      <fieldset disabled={pending}>
        <input type="hidden" name="draft_version" value={revision} />
        <label htmlFor="studio-ai-goal">{copy.goal}</label>
        <textarea id="studio-ai-goal" name="text" maxLength={360} required rows={3} />
        <label className="studio-check"><input type="checkbox" name="confirm_ai" required />{copy.suggestConfirm}</label>
        <button type="submit" disabled={!ready}>{copy.suggest}</button>
      </fieldset>
    </form>
    <p role="status">{result.message}</p>
    {!pending && result.candidate && result.revision === revision && <div className="studio-suggestion-result">
      <h3>{copy.suggestion}</h3>
      <StudioPreview locale={locale} brand={brand} design={result.candidate} products={result.products ?? null} mediaOrigin={mediaOrigin} />
      <StudioComparison draft={result.candidate} published={published} locale={locale} headingId="studio-suggestion-comparison" />
      <ActionForm key={JSON.stringify(result.candidate)} action={changeStudioDesign.bind(null, tenant, 'draft', locale)} submit={copy.agentResult}>
        <input type="hidden" name="draft_version" value={revision} />
        <input type="hidden" name="design" value={JSON.stringify(result.candidate)} />
        {revision && <label className="studio-check"><input type="checkbox" name="replace_draft" required />
          {storefrontReviewCopy[locale].replaceStudio}</label>}
      </ActionForm>
    </div>}
  </section>;
}
