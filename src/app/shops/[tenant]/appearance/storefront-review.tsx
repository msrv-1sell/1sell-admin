'use client';

import { useActionState, useEffect, useState } from 'react';
import type { FormResult } from '../../../actions';
import { policyFor, policyTextFields, storefrontRefKey, type PolicyLocale, type StorefrontPolicy, type StorefrontRef } from '../../../storefront-policies';
import { storefrontReviewCopy } from '../../../storefront-review-copy';
import type { StorefrontReview } from '../../../storefront-review-server';
import type { Storefront } from '../../../storefront-catalog';

type Names = Pick<Storefront, 'id' | 'version' | 'name'>[];
type ReviewAction = 'choose' | 'draft' | 'publish' | 'restore' | 'reset';

export function PolicyFacts({ locale, policies, storefront, names = [] }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; storefront: StorefrontRef; names?: Names;
}) {
  const copy = storefrontReviewCopy[locale];
  const policy = policyFor(policies, storefront);
  const title = storefront.kind === 'versioned' ?
    (names.find(item => item.id === storefront.id && item.version === storefront.version)?.name[locale] ??
      (storefront.id === 'studio-pro' ? (locale === 'ru' ? 'Студия Про' : 'Studio Pro') : storefront.id)) + ' · ' + storefront.version :
    storefront.kind === 'standard' ? copy.standard : copy.unknownName;
  return <>
    <p className="storefront-policy-name"><strong>{title}</strong></p>
    {policy ? <>
      <p>{policy.verified ? copy.verified : copy.publisher}</p>
      <dl>
        <dt>{copy.storageLabel}</dt><dd>{copy.storage[policy.storage]}</dd>
        {(['saas', 'self_hosted', 'ai_ready'] as const).map(field => <div key={field}>
          <dt>{copy[field]}</dt><dd>{policy[field] ? copy.yes : copy.no}</dd>
        </div>)}
        {policyTextFields.map(field => <div key={field}><dt>{copy.fields[field]}</dt><dd>{policy[field][locale]}</dd></div>)}
      </dl>
    </> : <p>{storefront.kind === 'standard' ? copy.standardData : policies === null ? copy.policyUnavailable : copy.unknown}</p>}
  </>;
}

export function StorefrontConsequences({ locale, policies, from, to, names, operation }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; from: StorefrontRef; to: StorefrontRef; names?: Names; operation: ReviewAction;
}) {
  const copy = storefrontReviewCopy[locale];
  return <div className="storefront-review">
    <h3>{copy.title}</h3>
    <p>{copy[operation]}</p>
    {operation !== 'choose' && <p>{copy.coreData}</p>}
    {from.kind !== 'unknown' && storefrontRefKey(from) === storefrontRefKey(to) ?
      <p>{copy.same}</p> : <div className="storefront-review-grid">
        <div><h4>{operation === 'choose' ? copy.editorCurrent : copy.current}</h4><PolicyFacts locale={locale} policies={policies} storefront={from} names={names} /></div>
        <div><h4>{copy.target}</h4><PolicyFacts locale={locale} policies={policies} storefront={to} names={names} /></div>
      </div>}
    {[from, to].some(ref => ref.kind === 'versioned' && ref.id === 'studio-pro') && <p>{copy.studio}</p>}
  </div>;
}

export function AppearanceCopyButton({ settings, label, name }: { settings: object; label: string; name: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <button className="appearance-button" type="button" disabled={!ready} onClick={() => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }}>{label}</button>;
}

type ReviewChoice = { value: string; label: string; review: StorefrontReview; operation: 'publish' | 'restore' | 'reset' };

export function PublicationReview({ locale, policies, names, choices, chooseLabel, placeholder, action,
  submit, confirm, draftVersion, publishedVersion }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; names?: Names; choices: ReviewChoice[];
  chooseLabel?: string; placeholder?: string; action: (state: FormResult, data: FormData) => Promise<FormResult>;
  submit: string; confirm: string; draftVersion?: string | null; publishedVersion: string | null;
}) {
  const copy = storefrontReviewCopy[locale];
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [target, setTarget] = useState('');
  const [reviewed, setReviewed] = useState('');
  const [result, dispatch, pending] = useActionState<FormResult & { target?: string }, FormData>(async (previous, form) => ({
    ...await action(previous, form), target: String(form.get('target_version') ?? 'publish'),
  }), { message: '' });
  const choice = chooseLabel ? choices.find(item => item.value === target) : choices[0];
  const opened = choice && reviewed === choice.review.token;

  return <div className="storefront-review-control">
    {chooseLabel && <label>{chooseLabel}<select aria-label={chooseLabel} disabled={!ready || pending} value={target} onChange={event => {
      setTarget(event.target.value);
      setReviewed('');
    }}>
      <option value="" disabled>{placeholder}</option>
      {choices.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </select></label>}
    {!opened && <button className="appearance-button" type="button" disabled={!choice || !ready || pending}
      onClick={() => setReviewed(choice?.review.token ?? '')}>{copy.select} · {submit}</button>}
    {opened && <div>
      <StorefrontConsequences locale={locale} policies={policies} names={names}
        from={choice.review.from} to={choice.review.to} operation={choice.operation} />
      <form action={dispatch}>
        <fieldset disabled={pending} key={choice.review.token + '/' + locale}>
          <input type="hidden" name="published_version" value={publishedVersion ?? ''} />
          {draftVersion !== undefined && <input type="hidden" name="draft_version" value={draftVersion ?? ''} />}
          {chooseLabel && <input type="hidden" name="target_version" value={choice.value} />}
          <input type="hidden" name="storefront_review" value={choice.review.token} />
          <label className="appearance-check"><input name="confirmed" type="checkbox" required />{confirm}</label>
          <button type="submit">{submit}</button>
        </fieldset>
      </form>
      <button className="appearance-button" type="button" disabled={pending} onClick={() => setReviewed('')}>{copy.cancel}</button>
    </div>}
    <p role="status">{result.target === (chooseLabel ? target : 'publish') ? result.message : ''}</p>
  </div>;
}
