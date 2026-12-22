import { createHash } from 'node:crypto';
import type { AppearanceEditor } from './appearance-data';
import { core, CoreError } from './core';
import { historyStorefront, policyFor, standardStorefront, storefrontPolicies, storefrontRef, unknownStorefront,
  type StorefrontPolicy, type StorefrontRef } from './storefront-policies';

type Operation = 'draft' | 'publish' | 'restore' | 'studio-publish' | 'studio-restore';
export type StorefrontReview = { from: StorefrontRef; to: StorefrontRef; token: string };

export async function readStorefrontPolicies(shop: string, token: string) {
  return storefrontPolicies(await core<unknown>(shop + '/appearance/storefront-policies', { token }).catch(() => undefined));
}

export function publishedStorefront(state: AppearanceEditor | undefined): StorefrontRef {
  return state ? storefrontRef(state.published) : unknownStorefront;
}

export function previousStorefront(state: AppearanceEditor | undefined, target: string | null): StorefrontRef {
  if (target === null) return standardStorefront;
  const row = state?.history.find(item => item.version === target);
  return historyStorefront(row);
}

export function storefrontReview(tenant: string, operation: Operation, policies: readonly StorefrontPolicy[] | null,
  from: StorefrontRef, to: StorefrontRef, ...revisions: (string | null)[]): StorefrontReview {
  const selection = [tenant, operation, from, to, policies !== null, policyFor(policies, from) ?? null, policyFor(policies, to) ?? null, ...revisions];
  return { from, to, token: createHash('sha256').update(JSON.stringify(selection)).digest('hex') };
}

export function requireStorefrontReview(data: FormData, review: StorefrontReview) {
  if (data.get('confirmed') !== 'on' || data.get('storefront_review') !== review.token) throw new CoreError(409);
}
