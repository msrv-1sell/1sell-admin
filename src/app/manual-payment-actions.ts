'use server';

import { revalidatePath } from 'next/cache';
import type { FormResult } from './actions';
import { checkAccess, core, coreResponse, CoreError, failure, sellerToken, shopHref } from './core';
import { isManualPaymentAmount, isManualPaymentVersion, projectManualPaymentSettings,
  projectOrderManualPayment, readManualPaymentForm, type ManualPaymentSettingsResult } from './manual-payment-data';
import { isOrderOwner, hasManualCheckout, manualOrderPaymentPath, manualPaymentSettingsPath } from './manual-payment-server';

export async function saveManualPaymentSettings(tenant: string, expectedVersion: number,
  _: ManualPaymentSettingsResult, data: FormData): Promise<ManualPaymentSettingsResult> {
  try {
    if (!hasManualCheckout(tenant)) throw new CoreError(404);
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'sale.manage');
    if (shop.tenant_id !== tenant || shop.role !== 'owner' || !shop.operations.includes('sale.manage')) throw new CoreError(403);
    if (!isManualPaymentVersion(expectedVersion)) throw new CoreError(400);
    const parsed = readManualPaymentForm(data);
    if ('error' in parsed) return { error: true, message: parsed.error };
    const { on_receipt, bank_transfer } = parsed.methods;
    const response = await core<unknown>(manualPaymentSettingsPath(tenant), {
      token, method: 'PUT', body: { expected_version: expectedVersion, on_receipt,
        bank_transfer: { ...bank_transfer, instructions: bank_transfer.instructions || null } },
    });
    if (!projectManualPaymentSettings(response)) throw new CoreError(502);
    revalidatePath(shopHref(tenant));
    return { message: 'Способы оплаты сохранены.' };
  } catch (error) {
    if (error instanceof CoreError && error.status === 409) {
      return { error: true, conflict: true, message: 'Настройки изменились в другом окне. Загрузите действующую версию.' };
    }
    return { error: true, message: failure(error) };
  }
}

const confirmConflicts: Record<string, string> = {
  manual_payment_already_confirmed: 'Поступление уже подтверждено. Обновите карточку заказа.',
  manual_payment_amount_mismatch: 'Сумма или валюта изменились. Обновите карточку и сверьте поступление.',
  manual_payment_not_confirmable: 'Подтверждение сейчас недоступно. Обновите карточку и сверьте состояние заказа.',
};

export async function confirmOrderManualPayment(tenant: string, order: string, amount: string, currency: string,
  idempotencyKey: string, _: FormResult, data: FormData): Promise<FormResult> {
  try {
    if (!hasManualCheckout(tenant)) throw new CoreError(404);
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'orders.read');
    if (shop.tenant_id !== tenant || !isOrderOwner(shop)) throw new CoreError(403);
    if (data.get('confirm_received') !== 'on' || !isManualPaymentAmount(amount, currency) || !/[1-9]/.test(amount)) {
      throw new CoreError(400);
    }
    const response = await coreResponse(`${manualOrderPaymentPath(tenant, order)}/confirm`, {
      method: 'POST', token, idempotencyKey, body: { amount, currency },
    });
    if (response.status === 409) {
      const body = await response.json().catch(() => undefined);
      const code = body?.error?.code ?? body?.detail?.code;
      const message = typeof code === 'string' && Object.hasOwn(confirmConflicts, code) ? confirmConflicts[code] : confirmConflicts.manual_payment_not_confirmable;
      return { message };
    }
    if (!response.ok) throw new CoreError(response.status);
    const result = projectOrderManualPayment(await response.json(), order);
    if (result?.payment.status !== 'confirmed' || result.payment.amount !== amount || result.payment.currency !== currency) {
      throw new CoreError(502);
    }
    revalidatePath(`${shopHref(tenant)}/order`);
    return { message: 'Получение оплаты подтверждено.' };
  } catch (error) {
    return { message: failure(error) };
  }
}
