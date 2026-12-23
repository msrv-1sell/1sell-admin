'use server';

import { sellerLanguage, sellerLanguagePath, sellerText, type SellerLanguage } from './seller-language';

import { additionalOrderReadChannels, canReadOrderSource } from './order-channels';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { CATALOG_UPLOAD_LIMITS } from './catalog-media';
import { agentBlocks, canManageSyncRetries, isAgentReadBlock, type AgentReport } from './agent-panel-data';
import { appearanceCopy, appearanceError } from './appearance-copy';
import { navigationTargets, type AppearanceEditor, type NavigationTarget } from './appearance-data';
import { isAiPackOffer, positiveDecimal, type AiPackInvoice, type AiPackOffer } from './hosting-data';
import { isOnPremInstallation } from './installation-mode';
import { storefrontSelection, type AppearanceLocale } from './storefront-catalog';
import { storefrontRef, storefrontRefKey } from './storefront-policies';
import { previousStorefront, publishedStorefront, readStorefrontPolicies, requireStorefrontReview, storefrontReview } from './storefront-review-server';
import { studioProCopy } from './studio-pro-copy';
import { studioProEnabled } from './studio-pro-server';
import { parseSyncFilters, selectSyncDetail, syncFilterNames } from './sync-detail-data';
import { accessCookie, checkAccess, core, coreResponse, CoreError, failure, loginExistingSeller, requestExistingSellerLoginCode, seller, sellerOnboarding, sellerToken, shopApi, shopHref, type Shop, type CatalogGallery, type CatalogSpecifications } from './core';
import { checkLegalOnboarding, readSellerRestriction, sellerLegalPolicy } from './seller-onboarding-legal';
import { canIssueSellerMcp, hasSellerLegalConfirmations, legalChanged, legalUnavailable, paidInvoicesUnavailable, readLegalSnapshot, sellerLegalAcceptance, sellerLegalError } from './seller-onboarding-legal-data';

export type FormResult = {
  message: string;
  secret?: string;
  agentReport?: AgentReport;
  gallery?: CatalogGallery;
  galleryConflict?: boolean;
  specifications?: CatalogSpecifications;
  specificationsConflict?: boolean;
  legalReload?: boolean;
};

const cookieOptions = {
  httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/',
} as const;

function field(data: FormData, name: string, max: number, trim = true) {
  const raw = data.get(name);
  if (typeof raw !== 'string') throw new CoreError(400);
  const value = trim ? raw.trim() : raw;
  if (!value || value.length > max) throw new CoreError(400);
  return value;
}

export async function changeAgentAccess(tenant: string, operation: 'settings' | 'issue' | 'revoke',
    _: FormResult, data: FormData): Promise<FormResult> {
  try {
    const onPrem = isOnPremInstallation();
    if (onPrem && operation !== 'settings') throw new CoreError(403);
    const token = await sellerToken();
    const base = `${shopApi(tenant)}/assistant`;
    const blocks = data.getAll('blocks');
    if (blocks.some(block => typeof block !== 'string' || !Object.hasOwn(agentBlocks, block))) throw new CoreError(400);
    if (operation !== 'revoke' && blocks.includes('sync_retry')) {
      if (!blocks.includes('sync')) return { message: `Для подготовки повтора выберите также «${agentBlocks.sync}».` };
      const shop = await checkAccess(tenant, token, 'integrations.manage');
      if (shop.tenant_id !== tenant || !canManageSyncRetries(shop)) throw new CoreError(403);
    }
    if (operation === 'settings') {
      await core(base, { method: 'PUT', token, body: { blocks } });
      revalidatePath(shopHref(tenant));
      return { message: onPrem ? 'Настройки доступа сохранены для кабинета.' :
        'Настройки доступа сохранены для кабинета и MCP.' };
    }
    if (operation === 'issue') {
      const { mode } = sellerLegalPolicy();
      const restriction = mode === 'required' ? await readSellerRestriction(tenant, token) : undefined;
      if (!canIssueSellerMcp(mode, restriction)) throw new CoreError(403);
      const grant = await core<{ token: string }>(`${base}/mcp-grants`, { method: 'POST', token, body: { blocks } });
      revalidatePath(shopHref(tenant));
      return { message: 'Токен MCP действует 8 часов. Скопируйте его при выдаче.', secret: grant.token };
    }
    const grant = field(data, 'grant', 36);
    await core(`${base}/mcp-grants/${encodeURIComponent(grant)}`, { method: 'DELETE', token });
    revalidatePath(shopHref(tenant));
    return { message: 'Доступ MCP отозван.' };
  } catch (error) {
    return { message: failure(error) };
  }
}

export async function requestAgentReport(tenant: string, _: FormResult, data: FormData): Promise<FormResult> {
  try {
    const token = await sellerToken();
    const base = `${shopApi(tenant)}/assistant`;
    const block = field(data, 'block', 16);
    let agentReport: AgentReport;
    if (block === 'question') {
      agentReport = await core(`${base}/ask`, { method: 'POST', token, body: { text: field(data, 'query', 240) }, timeout: 27000 });
    } else if (block === 'sync_details') {
      const filters = parseSyncFilters(Object.fromEntries(syncFilterNames.map(name => {
        const values = data.getAll(name);
        return [name, values.length > 1 ? values : values[0]];
      })));
      if (!filters) throw new CoreError(400);
      agentReport = await core(`${base}/report/sync`, { method: 'POST', token, body: filters });
      if (agentReport.block !== 'sync' || agentReport.detail !== true) throw new CoreError(502);
    } else {
      if (!isAgentReadBlock(block)) throw new CoreError(400);
      const query = data.get('query');
      agentReport = await core(`${base}/report/${block}`, { method: 'POST', token,
        body: { query: typeof query === 'string' ? query.trim().slice(0, 128) : '' } });
    }
    if (!isAgentReadBlock(agentReport.block)) throw new CoreError(502);
    if (agentReport.block === 'sync' && agentReport.detail === true) agentReport = selectSyncDetail(agentReport);
    if (agentReport.block === 'orders') {
      const shop = await checkAccess(tenant, token, 'orders.read');
      if (shop.tenant_id !== tenant) throw new CoreError(403);
      const additional = additionalOrderReadChannels(shop);
      agentReport = { ...agentReport, records: agentReport.records.filter(row => canReadOrderSource(row.channel, additional)) };
    }
    return { message: '', agentReport };
  } catch (error) {
    return { message: failure(error) };
  }
}

export async function changeAppearance(tenant: string, operation: 'draft' | 'image' | 'suggest' | 'publish' | 'restore',
    locale: AppearanceLocale, _: FormResult, data: FormData): Promise<FormResult> {
  const copy = appearanceCopy[locale] ?? appearanceCopy.ru;
  function optional(name: string, max: number) {
    const raw = data.get(name);
    if (raw === null) return null;
    if (typeof raw !== 'string' || raw.length > max) throw new CoreError(400);
    return raw.trim() || null;
  }
  try {
    const token = await sellerToken();
    const shop = shopApi(tenant);
    const base = `${shop}/appearance`;
    const draftVersion = optional('draft_version', 36);
    const publishedVersion = optional('published_version', 36);
    let message: string;
    let response: Response;
    if (operation === 'draft') {
      const id = data.get('storefront_id');
      const version = data.get('storefront_version');
      const selection = id === '' && version === ''
        ? { storefront_id: null, storefront_version: null } : storefrontSelection(id, version);
      if ((id !== null || version !== null) && !selection) throw new CoreError(400);
      if (selection) {
        const state = await core<AppearanceEditor>(base, { token });
        const from = storefrontRef(state.draft ?? state.published);
        const to = storefrontRef(selection);
        if (storefrontRefKey(from) !== storefrontRefKey(to)) {
          const policies = await readStorefrontPolicies(shop, token);
          requireStorefrontReview(data, storefrontReview(tenant, 'draft', policies, from, to,
            state.draft_version, state.published_version));
        }
      }
      const navigation = (Object.keys(navigationTargets) as NavigationTarget[]).flatMap(target => {
        const label = optional(`navigation_${target}`, 32);
        return label ? [{ target, label }] : [];
      });
      response = await coreResponse(`${base}/draft`, { method: 'PUT', token, body: {
        expected_draft_version: draftVersion,
        settings: {
          theme: field(data, 'theme', 7), accent: field(data, 'accent', 7),
          brand: optional('brand', 100), headline: optional('headline', 100), description: optional('description', 320),
          logo_url: data.has('remove_logo') ? null : optional('logo_url', 1024),
          cover_url: data.has('remove_cover') ? null : optional('cover_url', 1024), navigation, ...selection,
        },
      } });
      message = copy.saved;
    } else if (operation === 'image') {
      const photo = data.get('photo');
      if (!(photo instanceof File) || !photo.size) throw new CoreError(400);
      if (photo.size > CATALOG_UPLOAD_LIMITS.photo) throw new CoreError(413);
      const body = new FormData();
      body.set('kind', field(data, 'kind', 9));
      body.set('photo', photo);
      if (draftVersion) body.set('expected_draft_version', draftVersion);
      response = await coreResponse(`${base}/draft/image`, { method: 'POST', token, body });
      message = copy.uploaded;
    } else if (operation === 'suggest') {
      response = await coreResponse(`${shop}/assistant/appearance-draft`, { method: 'POST', token, timeout: 27000,
        body: { expected_draft_version: draftVersion, text: field(data, 'description_for_ai', 240) } });
      message = copy.suggested;
    } else {
      const [state, policies] = await Promise.all([
        core<AppearanceEditor>(base, { token }), readStorefrontPolicies(shop, token),
      ]);
      if (state.published_version !== publishedVersion ||
          (operation === 'publish' && (state.draft_version !== draftVersion || !state.draft))) throw new CoreError(409);
      const target = operation === 'restore' && data.get('target_version') !== 'default' ? field(data, 'target_version', 36) : null;
      if (target && !state.history.some(item => item.version === target)) throw new CoreError(409);
      const from = publishedStorefront(state);
      const to = operation === 'publish' ? storefrontRef(state.draft) : previousStorefront(state, target);
      if (target && studioProEnabled() && state.history.some(item => item.version === target && item.storefront_id === 'studio-pro')) {
        return { message: studioProCopy[locale].restoreInStudio };
      }
      requireStorefrontReview(data, storefrontReview(tenant, operation, policies, from, to,
        state.draft_version, state.published_version, target));
      const body = operation === 'publish'
        ? { draft_version: draftVersion, expected_published_version: publishedVersion, confirmed: true }
        : { target_version: target, expected_published_version: publishedVersion, confirmed: true };
      response = await coreResponse(`${base}/${operation}`, { method: 'POST', token, body });
      message = operation === 'publish' ? copy.applied : copy.restored;
    }
    if (!response.ok) {
      if (response.status === 422) {
        type ErrorBody = { error?: { code?: unknown }; detail?: { code?: unknown } };
        const body: ErrorBody | undefined = await response.json().catch(() => undefined);
        if ((body?.error?.code ?? body?.detail?.code) === 'appearance_storefront_unavailable') {
          revalidatePath(`${shopHref(tenant)}/appearance`);
          return { message: copy.unavailableSelection };
        }
      }
      throw new CoreError(response.status);
    }
    revalidatePath(`${shopHref(tenant)}/appearance`);
    return { message };
  } catch (error) {
    return { message: appearanceError(copy, error instanceof CoreError ? error.status : undefined) };
  }
}

const sellerEnrollmentUnavailable = ['Регистрация по коду недоступна до настройки документов сервиса.',
  'Code-based registration is unavailable until the service documents are configured.'] as const;

export async function emailCode(action: 'send' | 'enroll' | 'confirm', _: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  const policy = sellerLegalPolicy();
  if (action === 'enroll' && (policy.mode !== 'required' || !policy.allowed)) return { message: t(...sellerEnrollmentUnavailable) };
  const existingLogin = action === 'send' && policy.mode === 'required';
  if (!policy.allowed && !existingLogin) return { message: t('Запрос и подтверждение кода недоступны до настройки документов сервиса.',
    'Requesting and confirming a code is unavailable until the service documents are configured.') };
  try {
    const email = field(data, 'email', 254);
    if (existingLogin) {
      await requestExistingSellerLoginCode(email);
      return { message: t('Если для этого адреса доступен вход по коду, письмо придёт на почту.',
        'If sign-in by code is available for this address, you will receive an email.') };
    }
    if (action === 'send' || action === 'enroll') {
      await core('/auth/signup', { method: 'POST', body: { email } });
      return { message: action === 'enroll'
        ? t('Если первый вход для этого адреса доступен, письмо с кодом придёт на почту.',
          'If first-time sign-in is available for this address, you will receive a code by email.')
        : t('Запрос кода принят. Проверьте почту.', 'Code requested. Check your email.') };
    }
    const result = await core<{ status: string }>('/auth/confirm', {
      method: 'POST', body: { email, code: field(data, 'code', 4) },
    });
    if (result.status !== 'confirmed') throw new CoreError(400);
    return { message: t('Почта подтверждена. Запросите новый код для входа.', 'Email confirmed. Request a new sign-in code.') };
  } catch (error) {
    return { message: failure(error, language) };
  }
}

async function sellerLogin(data: FormData, enrollment: boolean): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  const policy = sellerLegalPolicy();
  if (enrollment && (policy.mode !== 'required' || !policy.allowed)) return { message: t(...sellerEnrollmentUnavailable) };
  let destination = '/';
  try {
    const email = field(data, 'email', 254);
    const mode = enrollment ? 'otp' : field(data, 'mode', 8);
    if (mode !== 'otp' && mode !== 'password') throw new CoreError(400);
    const body = mode === 'otp'
      ? { email, otp_code: field(data, 'credential', 4) }
      : { email, password: field(data, 'credential', 1024, false) };
    const session = body.otp_code && policy.mode !== 'pilot' && !enrollment
      ? await loginExistingSeller(email, body.otp_code)
      : await core<{ access_token: string; expires_in: number }>('/auth/login', { method: 'POST', body });
    const { access_token: token, expires_in: ttl } = session;
    if (!token || !Number.isSafeInteger(ttl) || ttl <= 0) throw new CoreError(502);
    const shops = await core<Shop[]>(seller, { token });
    if (shops.length === 1) {
      await checkAccess(shops[0].tenant_id, token);
      destination = shopHref(shops[0].tenant_id);
    }
    (await cookies()).set(accessCookie, token, { ...cookieOptions, maxAge: ttl });
  } catch (error) {
    return { message: failure(error, language) };
  }
  redirect(sellerLanguagePath(destination, language));
}

export async function login(_: FormResult, data: FormData): Promise<FormResult> {
  return sellerLogin(data, false);
}

export async function loginForEnrollment(_: FormResult, data: FormData): Promise<FormResult> {
  return sellerLogin(data, true);
}

export async function logout(data?: FormData) {
  const language = sellerLanguage(data?.get('display_language'));
  (await cookies()).set(accessCookie, '', { ...cookieOptions, maxAge: 0 });
  redirect(sellerLanguagePath('/', language));
}

export async function registerSeller(_: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  if (isOnPremInstallation()) return { message: failure(new CoreError(403), language) };
  if (!sellerLegalPolicy().allowed) return { message: t('Регистрация недоступна до настройки документов сервиса.', 'Registration is unavailable until the service documents are configured.') };
  try {
    const config = await core<{ domain: string | null }>(sellerOnboarding);
    if (!config.domain) throw new CoreError(404);
    const { access_token: token, expires_in: ttl } = await core<{ access_token: string; expires_in: number }>(
      '/auth/register', { method: 'POST', body: { email: field(data, 'email', 254), password: field(data, 'password', 1024, false) } },
    );
    if (!token || !Number.isSafeInteger(ttl) || ttl <= 0) throw new CoreError(502);
    (await cookies()).set(accessCookie, token, { ...cookieOptions, maxAge: ttl });
  } catch (error) {
    if (error instanceof CoreError && error.status === 409) {
      return { message: t('На эту почту уже зарегистрирована учётная запись. Войдите в неё.', 'An account already uses this email address. Sign in to that account.') };
    }
    return { message: failure(error, language) };
  }
  redirect(sellerLanguagePath('/', language));
}

function rejectedLegal(reason: 'changed' | 'unavailable', language: SellerLanguage): FormResult {
  const t = sellerText(language);
  return { message: reason === 'changed' ? t(legalChanged, 'The onboarding terms have changed. Reload the current terms to continue.')
    : t(legalUnavailable, 'Shop onboarding is currently unavailable. Contact the operator.'), legalReload: true };
}

const missingLegalConfirmations = 'Прочитайте документы и поставьте обе отдельные отметки.';

async function onboardingError(response: Response, language: SellerLanguage) {
  if (response.status === 403 || response.status === 409) {
    const body: unknown = await response.json().catch(() => undefined);
    const reason = sellerLegalError(response.status, body);
    if (reason) return rejectedLegal(reason, language);
  }
}

export async function requestShopCode(_: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  if (isOnPremInstallation()) return { message: failure(new CoreError(403), language) };
  const policy = sellerLegalPolicy();
  if (!policy.allowed) return rejectedLegal('unavailable', language);
  if (policy.mode === 'pilot' && data.has('legal_version')) return rejectedLegal('changed', language);
  try {
    const token = await sellerToken();
    const snapshot = policy.mode === 'required' ? readLegalSnapshot(data) : undefined;
    if (policy.mode === 'required') {
      if (!snapshot) return rejectedLegal('changed', language);
      if (!hasSellerLegalConfirmations(data)) return { message: t(missingLegalConfirmations, 'Read the documents and check both confirmation boxes.') };
      const decision = await checkLegalOnboarding(token, snapshot, false);
      if (decision !== 'allowed') return rejectedLegal(decision, language);
    }
    const response = await coreResponse(`${sellerOnboarding}/code`, {
      method: 'POST', token, body: snapshot ? { legal: sellerLegalAcceptance(snapshot) } : undefined,
    });
    if (!response.ok) return await onboardingError(response, language) ?? { message: failure(new CoreError(response.status), language) };
    return { message: t('Запрос принят. Проверьте почту учётной записи.', 'Request accepted. Check your account email.') };
  } catch (error) {
    return { message: failure(error, language) };
  }
}

export async function createShop(_: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  if (isOnPremInstallation()) return { message: failure(new CoreError(403), language) };
  const policy = sellerLegalPolicy();
  if (!policy.allowed) return rejectedLegal('unavailable', language);
  if (policy.mode === 'pilot' && data.has('legal_version')) return rejectedLegal('changed', language);
  let destination: string;
  try {
    const token = await sellerToken();
    const name = field(data, 'name', 120);
    const code = policy.mode === 'required' ? field(data, 'code', 6, false) : field(data, 'code', 4);
    const snapshot = policy.mode === 'required' ? readLegalSnapshot(data) : undefined;
    if (policy.mode === 'required') {
      if (!snapshot) return rejectedLegal('changed', language);
      if (!hasSellerLegalConfirmations(data)) return { message: t(missingLegalConfirmations, 'Read the documents and check both confirmation boxes.') };
      if (!/^[0-9]{6}$/.test(code)) return { message: t('Введите шестизначный код для текущей редакции документов.', 'Enter the six-digit code for the current document revision.') };
      const decision = await checkLegalOnboarding(token, snapshot, true);
      if (decision !== 'allowed') return rejectedLegal(decision, language);
    }
    const response = await coreResponse(`${sellerOnboarding}/shop`, { method: 'POST', token, body: {
      name, slug: snapshot?.slug ?? field(data, 'slug', 63), code,
      ...(snapshot && { legal: sellerLegalAcceptance(snapshot) }),
    } });
    if (!response.ok) {
      const refusal = await onboardingError(response, language);
      if (refusal) return refusal;
      throw new CoreError(response.status);
    }
    const created: Shop = await response.json();
    destination = shopHref(created.tenant_id);
  } catch (error) {
    if (error instanceof CoreError && error.status === 409) {
      return { message: t('Адрес занят или вы уже создали магазин самостоятельно.', 'The address is taken or you have already created a shop yourself.') };
    }
    if (error instanceof CoreError && error.status === 422) {
      return { message: policy.mode === 'required' ?
        t('Проверьте код из письма. Если он выдан для других условий или истёк, запросите новый для текущей редакции.', 'Check the code from your email. If it was issued for different terms or has expired, request a new code for the current revision.') :
        t('Проверьте адрес и код из письма. Если код истёк, запросите новый.', 'Check the address and the code from your email. If the code has expired, request a new one.') };
    }
    return { message: failure(error, language) };
  }
  redirect(sellerLanguagePath(destination, language));
}

async function billingOwner(tenant: string) {
  if (isOnPremInstallation()) throw new CoreError(403);
  const token = await sellerToken();
  const shop = await checkAccess(tenant, token, 'billing.manage');
  if (shop.tenant_id !== tenant || shop.role !== 'owner' || !shop.operations.includes('billing.manage')) throw new CoreError(403);
  return token;
}

export async function requestProInvoice(tenant: string, _: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  const t = sellerText(language);
  try {
    const token = await billingOwner(tenant);
    if (sellerLegalPolicy().mode !== 'pilot') return { message: t(paidInvoicesUnavailable, 'New invoices are disabled.') };
    const amount = field(data, 'amount_kopecks', 12);
    if (!positiveDecimal(amount)) throw new CoreError(400);
    await core(`${shopApi(tenant)}/hosting/invoices`, {
      method: 'POST', token, body: {
        amount_kopecks: amount,
        period_start: field(data, 'period_start', 48), period_end: field(data, 'period_end', 48),
      },
    });
    revalidatePath(shopHref(tenant));
    return { message: t('Счёт за SaaS выставлен.', 'The SaaS invoice has been issued.') };
  } catch (error) {
    if (error instanceof CoreError && error.status === 409) {
      return { message: t('Условия изменились. Обновите страницу и проверьте сумму и период.',
        'The terms have changed. Refresh the page and check the amount and billing period.') };
    }
    return { message: failure(error, language) };
  }
}

export async function requestAiPackInvoice(tenant: string, offer: AiPackOffer, requestId: string,
    displayLanguage?: SellerLanguage): Promise<{ message: string; issued: boolean }> {
  const language = sellerLanguage(displayLanguage);
  const t = sellerText(language);
  try {
    const token = await billingOwner(tenant);
    if (sellerLegalPolicy().mode !== 'pilot') return { message: t(paidInvoicesUnavailable, 'New invoices are disabled.'), issued: false };
    if (!isAiPackOffer(offer) || typeof requestId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw new CoreError(400);
    const invoice = await core<AiPackInvoice>(shopApi(tenant) + '/hosting/ai-pack-invoices', {
      method: 'POST', token,
      body: { request_id: requestId, code: offer.code, tokens: offer.tokens, amount_kopecks: offer.amount_kopecks },
    });
    revalidatePath(shopHref(tenant));
    const number = invoice.external_number;
    const message = invoice.status === 'paid' ? t(`Счёт ${number} уже оплачен.`, `Invoice ${number} has already been paid.`)
      : t(`Счёт ${number} выставлен и ожидает оплаты.`, `Invoice ${number} has been issued and is awaiting payment.`);
    return { message, issued: true };
  } catch (error) {
    const conflict = error instanceof CoreError && error.status === 409;
    return { issued: false, message: conflict
      ? t('Предложение изменилось или этот запрос уже использован для другого счёта. Обновите страницу.',
        'The offer has changed or this request was already used for another invoice. Refresh the page.')
      : failure(error, language) };
  }
}

export async function acceptInvitation(_: FormResult, data: FormData): Promise<FormResult> {
  const language = sellerLanguage(data.get('display_language'));
  let destination: string;
  try {
    const tenant = field(data, 'tenant', 128);
    const token = await sellerToken();
    await core(`${shopApi(tenant)}/invitations/accept`, {
      method: 'POST', token, body: { token: field(data, 'invitation', 43) },
    });
    destination = shopHref(tenant);
  } catch (error) {
    return { message: failure(error, language) };
  }
  redirect(sellerLanguagePath(destination, language));
}

type Change = 'invite' | 'revoke' | 'product' | 'variant' | 'variant-attributes' | 'variant-photo' | 'photo'
  | 'product-specifications' | 'variant-specifications'
  | 'variant-gallery-upload' | 'variant-gallery-save' | 'product-gallery-upload' | 'product-gallery-save'
  | 'fulfillment' | 'psp' | 'sale';

const permission: Record<Change, string> = {
  invite: 'staff.manage', revoke: 'staff.manage', product: 'catalog.write', variant: 'catalog.write', photo: 'catalog.write',
  'variant-attributes': 'catalog.write', 'variant-photo': 'catalog.write',
  'product-specifications': 'catalog.write', 'variant-specifications': 'catalog.write',
  'variant-gallery-upload': 'catalog.write', 'variant-gallery-save': 'catalog.write',
  'product-gallery-upload': 'catalog.write', 'product-gallery-save': 'catalog.write',
  fulfillment: 'orders.write', psp: 'integrations.manage', sale: 'sale.manage',
};

function offerTerms(data: FormData) {
  const price = field(data, 'price', 13).replace(',', '.');
  const stock = field(data, 'stock', 9);
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0 || !/^\d{1,9}$/.test(stock)) {
    throw new CoreError(400);
  }
  return { price, stock: Number(stock) };
}

function existingVariant(data: FormData) {
  return new URLSearchParams({
    external_id: field(data, 'external_id', 128, false), offer_id: field(data, 'offer_id', 64, false),
  });
}

function galleryRequest(data: FormData, variant: boolean) {
  return variant ? ['/catalog/variant/gallery', existingVariant(data)] as const
    : ['/catalog/gallery', new URLSearchParams({ external_id: field(data, 'external_id', 128, false) })] as const;
}

function changedVariantAxes(data: FormData) {
  const changes: Partial<Record<'color' | 'size', string | null>> = {};
  for (const axis of ['color', 'size'] as const) {
    const raw = data.get(axis);
    const previous = data.get(`saved_${axis}`);
    if (typeof raw !== 'string') throw new CoreError(400);
    const value = raw.trim();
    if (typeof previous === 'string' && value === previous.trim()) continue;
    if (value.length > 80) throw new CoreError(400);
    changes[axis] = value || null;
  }
  return changes;
}

export async function changeShop(tenant: string, change: Change, _: FormResult, data: FormData): Promise<FormResult> {
  try {
    const token = await sellerToken();
    const path = shopApi(tenant);
    await checkAccess(tenant, token, permission[change]);
    switch (change) {
      case 'invite': {
        const issued = await core<{ token: string; expires_at: string }>(`${path}/invitations`, {
          method: 'POST', token, body: { email: field(data, 'email', 254) },
        });
        return { message: `Приглашение для магазина ${tenant}. Действует до ${issued.expires_at}.`, secret: issued.token };
      }
      case 'revoke': {
        const id = field(data, 'user', 19);
        if (!/^[1-9]\d*$/.test(id)) throw new CoreError(400);
        await core(`${path}/staff/${id}`, { method: 'DELETE', token });
        break;
      }
      case 'product': {
        const externalId = field(data, 'external_id', 128);
        const title = field(data, 'title', 255);
        const offer = ['sku', 'price', 'stock'].some(name => Boolean(data.get(name)))
          ? { sku: field(data, 'sku', 128), ...offerTerms(data) } : undefined;
        await core(`${path}/catalog`, {
          method: 'PUT', token, body: {
            external_id: externalId, title, offer,
          },
        });
        revalidatePath(`${shopHref(tenant)}/product`);
        break;
      }
      case 'variant': {
        const body = offerTerms(data);
        if (data.has('offer_id')) {
          await core(`${path}/catalog/variant?${existingVariant(data)}`, { method: 'PATCH', token, body });
        } else {
          const query = new URLSearchParams({ external_id: field(data, 'external_id', 128, false) });
          await core(`${path}/catalog/variant?${query}`, {
            method: 'PUT', token, body: { sku: field(data, 'sku', 128), ...body },
          });
        }
        revalidatePath(`${shopHref(tenant)}/product`);
        break;
      }
      case 'variant-attributes': {
        await core(`${path}/catalog/variant/attributes?${existingVariant(data)}`, {
          method: 'PATCH', token, body: changedVariantAxes(data),
        });
        revalidatePath(`${shopHref(tenant)}/product`);
        return { message: 'Характеристики сохранены.' };
      }
      case 'product-specifications':
      case 'variant-specifications': {
        const variant = change === 'variant-specifications';
        const query = variant ? existingVariant(data)
          : new URLSearchParams({ external_id: field(data, 'external_id', 128, false) });
        const operation = data.get('operation');
        if (operation !== 'add' && operation !== 'edit' && operation !== 'remove' && operation !== 'restore') {
          throw new CoreError(400);
        }
        const name = field(data, 'name', 80);
        let value: unknown = null;
        if (operation === 'add' || operation === 'edit') {
          try {
            value = JSON.parse(field(data, 'value', 18000));
          } catch {
            throw new CoreError(400);
          }
        }
        const route = variant ? '/catalog/variant/specifications' : '/catalog/specifications';
        const specifications = await core<CatalogSpecifications>(`${path}${route}?${query}`, {
          method: 'PATCH', token, body: { expected_version: field(data, 'version', 64), operation, name, value },
        });
        const messages = { add: 'Характеристика сохранена.', edit: 'Характеристика сохранена.',
          remove: 'Характеристика удалена.', restore: 'Возвращено значение из импорта.' };
        return { message: messages[operation], specifications };
      }
      case 'variant-gallery-save':
      case 'product-gallery-save': {
        const [route, query] = galleryRequest(data, change === 'variant-gallery-save');
        const gallery = await core<CatalogGallery>(`${path}${route}?${query}`, {
          method: 'PATCH', token, body: { expected_version: field(data, 'version', 64), media_ids: data.getAll('media_id') },
        });
        return { message: 'Галерея сохранена.', gallery };
      }
      case 'variant-gallery-upload':
      case 'product-gallery-upload': {
        const type = data.has('video') ? 'video' : 'photo';
        const file = data.get(type);
        if (!(file instanceof File) || !file.size) throw new CoreError(400);
        if (file.size > CATALOG_UPLOAD_LIMITS[type]) throw new CoreError(413);
        const upload = new FormData();
        upload.set(type, file);
        const [route, query] = galleryRequest(data, change === 'variant-gallery-upload');
        const gallery = await core<CatalogGallery>(`${path}${route}/${type}s?${query}`, {
          method: 'POST', token, body: upload,
        });
        return { message: type === 'video' ? 'Видео добавлено.' : 'Фото добавлено.', gallery };
      }
      case 'photo':
      case 'variant-photo': {
        const photo = data.get('photo');
        if (!(photo instanceof File) || !photo.size) throw new CoreError(400);
        if (photo.size > CATALOG_UPLOAD_LIMITS.photo) throw new CoreError(413);
        const upload = new FormData();
        if (change === 'variant-photo') {
          upload.set('photo', photo);
          await core(`${path}/catalog/variant/photo?${existingVariant(data)}`, { method: 'POST', token, body: upload });
          revalidatePath(`${shopHref(tenant)}/product`);
          return { message: 'Фото варианта сохранено.' };
        }
        upload.set('external_id', field(data, 'external_id', 128));
        upload.set('photo', photo);
        await core(`${path}/catalog/photo`, { method: 'POST', token, body: upload });
        revalidatePath(shopHref(tenant));
        return { message: 'Обложка сохранена.' };
      }
      case 'fulfillment': {
        const id = field(data, 'order', 128);
        const status = field(data, 'status', 10);
        if (!['packed', 'shipped', 'delivered'].includes(status) || id === '.' || id === '..' || /[/\\]/.test(id)) {
          throw new CoreError(400);
        }
        await core(`${path}/orders/${encodeURIComponent(id)}/fulfillment`, {
          method: 'PATCH', token, body: { status },
        });
        revalidatePath(`${shopHref(tenant)}/order`);
        break;
      }
      case 'sale': {
        const expected = data.get('version');
        const canDeliver = data.get('delivery_enabled') === 'on';
        const canPickUp = data.get('pickup_enabled') === 'on';
        if (typeof expected !== 'string' || expected.length > 100 || (!canDeliver && !canPickUp)) throw new CoreError(400);
        let delivery = null;
        if (canDeliver) {
          const fee = field(data, 'delivery_fee', 11).replace(',', '.');
          const description = data.get('delivery_description');
          if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(fee) || typeof description !== 'string' || description.length > 512) {
            throw new CoreError(400);
          }
          delivery = { fee, description: description.trim() || null };
        }
        await core(`${path}/sale-terms`, { method: 'PUT', token, body: {
          expected_version: expected || null,
          settings: {
            seller: {
              name: field(data, 'seller_name', 200), inn: field(data, 'inn', 12),
              registrationNumber: field(data, 'registration_number', 15),
              address: field(data, 'seller_address', 512), email: field(data, 'seller_email', 254),
            },
            documents: {
              offer: field(data, 'offer_url', 2083), payment: field(data, 'payment_url', 2083),
              delivery: field(data, 'delivery_url', 2083), returns: field(data, 'returns_url', 2083),
            },
            shipping: { delivery, pickup: canPickUp ? field(data, 'pickup_address', 512) : null },
          },
        } });
        revalidatePath(shopHref(tenant));
        return { message: 'Условия продажи опубликованы.' };
      }
      case 'psp': {
        if (field(data, 'profile', 32) !== 'configured-test') throw new CoreError(400);
        const { provider } = await core<{ provider: string }>(`${path}/payment-profile/check`, { method: 'POST', token });
        return { message: provider };
      }
      default:
        throw new CoreError(400);
    }
    revalidatePath(shopHref(tenant));
    return { message: 'Изменения сохранены.' };
  } catch (error) {
    if ((change === 'product-specifications' || change === 'variant-specifications') && error instanceof CoreError) {
      if (error.status === 409) {
        return { message: 'Характеристики изменились после открытия карточки. Обновите список.', specificationsConflict: true };
      }
      if (error.status === 422) return { message: 'Проверьте значение. Название должно быть уникальным. Цвет и размер SKU редактируются отдельно.' };
    }
    if ((change === 'variant-gallery-save' || change === 'product-gallery-save') && error instanceof CoreError && error.status === 409) {
      return { message: 'Галерея изменилась в другом окне. Обновите список перед сохранением.', galleryConflict: true };
    }
    if ((change === 'variant-gallery-upload' || change === 'product-gallery-upload') && data.has('video') && error instanceof CoreError) {
      if (error.status === 413) return { message: 'Загрузите видео размером до 10 МБ.' };
      if (error.status === 422) return { message: 'Загрузите MP4 с H.264, до 2 минут и до 1920 пикселей по каждой стороне.' };
    }
    return { message: failure(error) };
  }
}
