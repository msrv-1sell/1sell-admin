'use server';

import { isDeepStrictEqual } from 'node:util';
import { revalidatePath } from 'next/cache';
import type { AppearanceEditor } from './appearance-data';
import { core, CoreError, shopApi, shopHref } from './core';
import { isOnPremInstallation } from './installation-mode';
import type { FormResult } from './actions';
import type { SellerLanguage } from './seller-language';
import { parseStudioDesignText, readStudioDesign } from './studio-design';
import { canRestoreStudioRevision, readStudioState, studioPublishRelease, studioRecord, studioVersion } from './studio-pro-data';
import { previewStudioDraft, studioOwner, studioRequest, StudioRequestError } from './studio-pro-server';
import { studioProCopy } from './studio-pro-copy';
import { exactStorefront } from './storefront-policies';
import { previousStorefront, publishedStorefront, readStorefrontPolicies, requireStorefrontReview, storefrontReview } from './storefront-review-server';

type StudioOperation = 'draft' | 'validate' | 'publish' | 'restore';

function formVersion(value: unknown) {
  if (value === '') return null;
  if (studioVersion(value)) return value;
  throw new CoreError(422);
}

export async function changeStudioDesign(tenant: string, operation: StudioOperation, locale: SellerLanguage,
  _state: FormResult, form: FormData): Promise<FormResult> {
  const copy = studioProCopy[locale];
  try {
    const permission = { draft: 'appearance.write', validate: 'appearance.read',
      publish: 'appearance.publish', restore: 'appearance.publish' } as const;
    if (!Object.hasOwn(permission, operation)) throw new CoreError(404);
    const { token } = await studioOwner(tenant, permission[operation]);
    if (operation === 'draft') {
      const expected = formVersion(form.get('draft_version'));
      const design = parseStudioDesignText(form.get('design'));
      if (!design) throw new CoreError(422);
      if (expected !== null && form.get('replace_draft') !== 'on') throw new CoreError(422);
      const state = readStudioState(await studioRequest(tenant, token, '/draft', 'PUT', {
        expected_draft_version: expected, design,
      }));
      if (!state?.draft_version || !isDeepStrictEqual(state.draft, design)) throw new CoreError(503);
    } else if (operation === 'validate') {
      const draftVersion = formVersion(form.get('draft_version'));
      const state = readStudioState(await studioRequest(tenant, token));
      if (!state?.draft || !draftVersion || state.draft_version !== draftVersion) throw new CoreError(409);
      const result = studioRecord(await studioRequest(tenant, token, '/validate', 'POST', { draft_version: draftVersion }));
      if (result?.valid !== true || result.draft_version !== draftVersion) throw new CoreError(503);
    } else {
      const expected = formVersion(form.get('published_version'));
      const shop = shopApi(tenant);
      const [wire, appearance, policies] = await Promise.all([
        studioRequest(tenant, token),
        core<AppearanceEditor>(shop + '/appearance', { token }),
        readStorefrontPolicies(shop, token),
      ]);
      const state = readStudioState(wire, isOnPremInstallation());
      if (!state) throw new CoreError(503);
      if (state.published_version !== expected || appearance.published_version !== expected) throw new CoreError(409);
      const target = operation === 'restore' ? formVersion(form.get('target_version') === 'default' ? '' : form.get('target_version')) : null;
      const publishRelease = studioPublishRelease(state);
      const to = operation === 'publish' ? exactStorefront('studio-pro', publishRelease) : previousStorefront(appearance, target);
      requireStorefrontReview(form, storefrontReview(tenant, operation === 'publish' ? 'studio-publish' : 'studio-restore',
        policies, publishedStorefront(appearance), to, state.draft_version, state.published_version, target));
      if (operation === 'publish') {
        if (!publishRelease) throw new CoreError(403);
        const version = formVersion(form.get('draft_version'));
        if (!version || state.draft_version !== version || !state.draft) throw new CoreError(409);
        const result = readStudioState(await studioRequest(tenant, token, '/publish', 'POST', {
          draft_version: version, expected_published_version: expected, confirmed: true,
          ...(state.release && { expected_storefront_version: publishRelease }),
        }));
        if (!result?.published_version || !isDeepStrictEqual(result.published, state.draft)) throw new CoreError(503);
      } else {
        const version = target;
        if (version === null ? !state.can_restore_standard : !canRestoreStudioRevision(state, version, to)) throw new CoreError(403);
        if (!expected || version === expected || (version !== null && !state.history.some(item => item.version === version))) {
          throw new CoreError(409);
        }
        const result = readStudioState(await studioRequest(tenant, token, '/restore', 'POST', {
          target_version: version, expected_published_version: expected, confirmed: true,
        }));
        if (!result) throw new CoreError(503);
      }
    }
    if (operation !== 'validate') revalidatePath(shopHref(tenant) + '/appearance', 'layout');
    return { message: { draft: copy.saved, validate: copy.validated, publish: copy.published, restore: copy.restored }[operation] };
  } catch (error) {
    const status = error instanceof CoreError ? error.status : 503;
    const message = error instanceof StudioRequestError && error.reason === 'appearance_storefront_unavailable' ? copy.publishUnavailable :
      status === 409 ? copy.stale : status === 422 ? copy.invalid :
      [401, 403, 404].includes(status) ? copy.refused : copy.error;
    return { message };
  }
}

type StudioSuggestionResult = FormResult & {
  candidate?: NonNullable<ReturnType<typeof parseStudioDesignText>>;
  products?: NonNullable<Awaited<ReturnType<typeof previewStudioDraft>>>;
  revision?: string;
};

export async function suggestStudioDesign(tenant: string, locale: SellerLanguage,
  _state: StudioSuggestionResult, form: FormData): Promise<StudioSuggestionResult> {
  const copy = studioProCopy[locale];
  try {
    const revision = formVersion(form.get('draft_version'));
    const raw = form.get('text');
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text || [...text].length > 360 || form.get('confirm_ai') !== 'on') return { message: copy.suggestInput };
    const { token } = await studioOwner(tenant, 'appearance.write');
    const result = studioRecord(await studioRequest(tenant, token, '/suggest', 'POST', {
      text, expected_draft_version: revision,
    }, 30_000));
    const candidate = readStudioDesign(result?.design);
    if (!candidate) return { message: copy.suggestUnavailable };
    const products = await previewStudioDraft(tenant, token, candidate);
    const current = readStudioState(await studioRequest(tenant, token));
    if (!current || current.draft_version !== revision) return { message: copy.stale };
    if (!products?.length) return { message: copy.suggestUnavailable };
    return { message: copy.suggestReady, candidate, products, revision: revision ?? '' };
  } catch (error) {
    return { message: error instanceof CoreError && error.status === 409 ? copy.stale : copy.suggestUnavailable };
  }
}
