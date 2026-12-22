'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import type { FormResult } from '../../../actions';
import { policyFor, policyTextFields, storefrontRefKey, type PolicyLocale, type StorefrontPolicy, type StorefrontRef } from '../../../storefront-policies';
import { storefrontReviewCopy, storefrontTitle, type StorefrontNames } from '../../../storefront-review-copy';
import type { StorefrontReview } from '../../../storefront-review-server';

type ReviewAction = 'choose' | 'draft' | 'publish' | 'restore' | 'reset';

type PolicyField = typeof policyTextFields[number];

function isStudio(ref: StorefrontRef) {
  return ref.kind === 'versioned' && ref.id === 'studio-pro';
}

function visiblePolicyFields(policy: StorefrontPolicy): PolicyField[] {
  return policy.storage === 'core_only'
    ? (policy.id === 'studio-pro' ? ['retention'] : ['on_expiry', 'retention'])
    : ['on_switch', 'on_expiry', 'retention', 'export_instructions'];
}

function PolicyDeclaration({ locale, policy, title }: {
  locale: PolicyLocale; policy: StorefrontPolicy; title: string;
}) {
  const copy = storefrontReviewCopy[locale];
  const visible = new Set(visiblePolicyFields(policy));
  return <details className="storefront-policy-declaration">
    <summary aria-label={copy.policyDetails + ' · ' + title}>{copy.policyDetails}</summary>
    <p>{policy.verified ? copy.verified : copy.publisher} · <span lang="en">{policy.id}</span></p>
    <dl>
      <dt>{copy.storageLabel}</dt><dd>{copy.storage[policy.storage]}</dd>
      {(['saas', 'self_hosted', 'ai_ready'] as const).map(field => <div key={field}>
        <dt>{copy[field]}</dt><dd>{policy[field] ? copy.yes : copy.no}</dd>
      </div>)}
      {policyTextFields.filter(field => !visible.has(field)).map(field => <div key={field}>
        <dt>{copy.fields[field]}</dt><dd>{policy[field][locale]}</dd>
      </div>)}
    </dl>
  </details>;
}

function DisclosedPolicies({ locale, policies, refs, names, summary = false }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; refs: StorefrontRef[]; names: StorefrontNames; summary?: boolean;
}) {
  const copy = storefrontReviewCopy[locale];
  return <div className="storefront-policy-sources">
    {refs.map(ref => {
      const policy = policyFor(policies, ref);
      const title = storefrontTitle(ref, names, locale);
      if (ref.kind === 'standard') return null;
      if (!policy) return <p className="storefront-policy-note" key={storefrontRefKey(ref)}>
        <strong>{title}. </strong>{policies === null ? copy.policyUnavailable : copy.unknown}
      </p>;
      return <div key={storefrontRefKey(ref)} className="storefront-policy-source">
        <p><strong>{title}</strong></p>
        <dl>{visiblePolicyFields(policy).filter(field => !summary || policy.storage === 'core_only' || field === 'on_expiry')
          .map(field => <div key={field}>
          <dt>{copy.fields[field]}</dt><dd>{policy[field][locale]}</dd>
        </div>)}</dl>
        <PolicyDeclaration locale={locale} policy={policy} title={title} />
      </div>;
    })}
  </div>;
}

export function PolicyFacts({ locale, policies, storefront }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; storefront: StorefrontRef;
}) {
  return <DisclosedPolicies locale={locale} policies={policies} refs={[storefront]} names={[]} />;
}

export function StorefrontConsequences({ locale, policies, from, to, names = [], operation, focus, copiesHref }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; from: StorefrontRef; to: StorefrontRef;
  names?: StorefrontNames; operation: ReviewAction; focus?: boolean; copiesHref?: string;
}) {
  const copy = storefrontReviewCopy[locale];
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus && heading.current) {
      heading.current.focus({ preventScroll: true });
      heading.current.scrollIntoView({ block: 'start' });
    }
  }, [focus]);
  const same = from.kind !== 'unknown' && storefrontRefKey(from) === storefrontRefKey(to);
  const refs = same || (from.kind === 'unknown' && to.kind === 'unknown') ? [from] : [from, to];
  const studio = refs.some(isStudio);
  const disclosures = refs.map(ref => ({ ref, policy: policyFor(policies, ref) }));
  const outsideCore = disclosures.flatMap(({ ref, policy }) => policy && policy.storage !== 'core_only' ? [{ ref, policy }] : []);
  const external = outsideCore.some(({ policy }) => policy.storage === 'external');
  const unknown = disclosures.some(({ ref, policy }) => ref.kind !== 'standard' && (!policy || policy.storage === 'unknown'));
  const allExternal = disclosures.every(({ policy }) => policy?.storage === 'external');

  return <div className="storefront-review">
    <h3 ref={heading} tabIndex={focus ? -1 : undefined}>{copy.title}</h3>
    <div className="storefront-review-selection">
      <div><span>{operation === 'choose' ? copy.editorCurrent : copy.current}</span> <strong>{storefrontTitle(from, names, locale)}</strong></div>
      {!same && <div><span>{copy.target}</span> <strong>{storefrontTitle(to, names, locale)}</strong></div>}
    </div>
    <dl className="storefront-review-summary">
      <div><dt>{copy.stays}</dt><dd>{same && <p>{copy.same}</p>}
        <p>{operation === 'choose' ? copy.keepEditor : copy.coreData}</p>
      </dd></div>
      <div><dt>{copy.loss}</dt><dd><p>{copy[operation]}</p>
        {studio && <><p>{copy.studio}</p><p>{copy.studioRefund}</p></>}
        {external && <p>{copy.external}</p>}
        {unknown && <p>{copy.unknownStorage}</p>}
        {outsideCore.map(({ ref, policy }) => <div key={storefrontRefKey(ref)}>
          <p><strong>{storefrontTitle(ref, names, locale)}. </strong>{policy.retention[locale]}</p>
          <p>{policy.on_switch[locale]}</p>
        </div>)}
      </dd></div>
      <div><dt>{copy.save}</dt><dd>
        {!allExternal && <p>{studio ? copy.studioCopy : copy.localCopy}</p>}
        {outsideCore.map(({ ref, policy }) => <p key={storefrontRefKey(ref)}>
          <strong>{storefrontTitle(ref, names, locale)}. </strong>{policy.export_instructions[locale]}
        </p>)}
        {copiesHref && <a href={copiesHref}>{copy.copies}</a>}
      </dd></div>
    </dl>
    <DisclosedPolicies locale={locale} policies={policies} refs={refs} names={names} summary />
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
  submit, confirm, draftVersion, publishedVersion, copiesHref }: {
  locale: PolicyLocale; policies: readonly StorefrontPolicy[] | null; names?: StorefrontNames; choices: ReviewChoice[];
  chooseLabel?: string; placeholder?: string; action: (state: FormResult, data: FormData) => Promise<FormResult>;
  submit: string; confirm: string; draftVersion?: string | null; publishedVersion: string | null; copiesHref?: string;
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
        from={choice.review.from} to={choice.review.to} operation={choice.operation} focus copiesHref={copiesHref} />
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
