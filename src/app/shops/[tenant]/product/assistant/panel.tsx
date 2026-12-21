'use client';

import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  assistantLimits, catalogAssistantTokens, createsImage, needsPhoto, parseAssistantChanges, parseAssistantDraftRequest,
  type CatalogAssistantAction, type CatalogAssistantChanges, type CatalogAssistantDraft,
  type CatalogAssistantField, type CatalogAssistantState,
} from '../../../../catalog-assistant-data';
import type { CatalogGallery, CatalogSpecifications } from '../../../../core';
import { numberLabel } from '../../../../hosting-data';
import { DraftReview } from './draft-review';
import { sellerText, type SellerLanguage } from '../../../../seller-language';

const actionLabels: Record<CatalogAssistantAction, [string, string]> = {
  content: ['Описание и характеристики', 'Description and specifications'], analyze: ['Анализ фото', 'Analyze a photo'],
  generate: ['Создать иллюстрацию', 'Generate an illustration'], edit: ['Обработать копию фото', 'Edit a copy of a photo'],
};
const actionUnavailable: Record<CatalogAssistantAction, [string, string]> = {
  content: ['Подготовка описания и характеристик сейчас недоступна для этого магазина.', 'Drafting descriptions and specifications is currently unavailable for this shop.'],
  analyze: ['Анализ фото сейчас недоступен для этого магазина.', 'Photo analysis is currently unavailable for this shop.'],
  edit: ['Обработка копии фото сейчас недоступна для этого магазина.', 'Editing a copy of a photo is currently unavailable for this shop.'],
  generate: ['Создание иллюстраций по тексту сейчас недоступно для этого магазина.', 'Generating illustrations from text is currently unavailable for this shop.'],
};
const fieldLabels: Record<CatalogAssistantField, [string, string]> = {
  description: ['Описание', 'Description'], specifications: ['Характеристики', 'Specifications'], alt: ['Подпись к фото', 'Photo caption'],
};
const textFields: CatalogAssistantField[] = ['description', 'specifications'];
const photoFields: CatalogAssistantField[] = [...textFields, 'alt'];
const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' };

function assistantError(language: SellerLanguage, status: number, applying: boolean, reason?: unknown) {
  const t = sellerText(language);
  if (status === 401 || status === 403) return t('Доступ к помощнику изменился. Ручное редактирование остаётся доступным в рамках ваших прав.', 'Access to the assistant has changed. You can still edit manually if you have permission.');
  if (status === 409) {
    if (reason === 'pending') return t('Запрос ещё выполняется. Повторите с теми же условиями, чтобы получить его результат.', 'The request is still in progress. Retry with the same inputs to retrieve the result.');
    if (reason === 'expired') return t('Срок хранения черновика истёк. Обновите карточку, чтобы начать новую подготовку.', 'The draft has expired. Refresh the product page to create a new draft.');
    return applying ? t('Данные товара или версия черновика изменились. Обновите карточку и запросите новый черновик.', 'The product or draft has changed. Refresh the product page and request a new draft.')
      : t('Карточка изменилась. Обновите карточку перед повтором.', 'The product page has changed. Refresh it before trying again.');
  }
  if (status === 429) return t('Лимит ИИ исчерпан или доступного остатка не хватает для резерва. Карточку можно отредактировать вручную.', 'The AI limit is exhausted or the balance is too low to reserve tokens. You can still edit manually.');
  if (status === 404) return applying ? t('Черновик недоступен. Подготовьте новый черновик.', 'The draft is unavailable. Create a new draft.') : t('Помощник недоступен для этой карточки.', 'The assistant is unavailable for this product.');
  if (status === 422 && reason === 'shorten_instruction') return t('Сократите инструкцию. Название товара тоже входит в запрос.', 'Shorten your instructions. The request also includes the product name.');
  if (status === 422 && reason === 'photo_blocked') {
    return t('Фото не прошло проверку передачи. Модель не вызвана, токены не списаны. Можно подготовить текст без фото.', 'The photo did not pass the sharing check. No model call was made and no tokens were charged. You can draft text without the photo.');
  }
  if (status === 422 && reason === 'photo_unavailable') return t('Выбранное фото недоступно. Обновите карточку и выберите фото из галереи.', 'The selected photo is unavailable. Refresh the product page and choose a photo from the gallery.');
  if (status === 400 || status === 413 || status === 422) return t('Проверьте выбранные поля, длину текста и фотографию.', 'Check the selected fields, text length, and photo.');
  return applying ? t('Не удалось подтвердить применение. Повторите отправку выбранных изменений.', 'Could not confirm the changes were applied. Submit the same selected changes again.')
    : t('Результат обращения пока не подтверждён. Повтор с теми же условиями использует исходный запрос.', 'The result is still unconfirmed. Retrying with the same inputs reuses the original request.');
}

export function CatalogAssistantPanel({ state, remaining: initialRemaining, endpoint,
    externalId, description, specifications, gallery, language }: {
  state: CatalogAssistantState; remaining?: string; endpoint: string; externalId: string; description: string | null;
  specifications: CatalogSpecifications; gallery: CatalogGallery; language: SellerLanguage;
}) {
  const t = sellerText(language);
  const router = useRouter();
  const privacyHint = useId();
  const [refreshing, refresh] = useTransition();
  const [selection, setSelection] = useState<CatalogAssistantAction | null>(state.actions[0] ?? null);
  const [fields, setFields] = useState<CatalogAssistantField[]>(selection === 'analyze' ? ['alt'] : textFields);
  const [instructions, setInstructions] = useState<Partial<Record<CatalogAssistantAction, string>>>({});
  const [photo, setPhoto] = useState('');
  const [draft, setDraft] = useState<CatalogAssistantDraft | null>(null);
  const [usage, setUsage] = useState<{ baseline: string; current: string }>();
  const [pending, setPending] = useState<'create' | 'apply' | null>(null);
  const [notice, setNotice] = useState<{ message: string; error: boolean }>();
  const [blocked, setBlocked] = useState(false);
  const [deniedActions, setDeniedActions] = useState<CatalogAssistantAction[]>([]);
  const [conflict, setConflict] = useState(false);
  const inFlight = useRef(false);
  const attempts = useRef(new Map<string, string>());
  // Keep each refusal in force until the catalog assistant state acknowledges it.
  const stillDenied = deniedActions.filter(action => state.actions.includes(action));
  if (stillDenied.length !== deniedActions.length) setDeniedActions(stillDenied);
  const availableActions = state.enabled ? state.actions.filter(action => !stillDenied.includes(action)) : [];
  const kind = selection && availableActions.includes(selection) ? selection : null;
  if (selection !== kind) setSelection(kind);
  const photos = gallery.items.filter(item => item.kind === 'image' && state.photo_ids.includes(item.id));
  const requiresPhoto = kind !== null && needsPhoto(kind);
  const photoAllowed = !requiresPhoto || photos.some(item => item.id === photo);
  const requiresInstruction = kind !== null && createsImage(kind);
  const instruction = kind ? instructions[kind] ?? '' : '';
  const activeFields = !kind || requiresInstruction ? [] : kind === 'analyze' ? photoFields : textFields;
  const requestedFields = fields.filter(field => activeFields.includes(field));
  const reserve = kind ? state.reservations[kind] : undefined;
  const busy = pending !== null || refreshing;
  const remaining = usage?.baseline === initialRemaining ? usage?.current ?? initialRemaining : initialRemaining;
  const obsolete = draft !== null && draft.version !== state.version;

  function chooseAction(next: CatalogAssistantAction) {
    setSelection(next);
    setFields(next === 'analyze' ? ['alt'] : textFields);
    setNotice(undefined);
  }

  function failure(status: number, applying: boolean, reason?: unknown) {
    if (status === 403 && !applying && kind && reason === 'action_disabled') {
      setDeniedActions(actions => [...actions, kind]);
      setNotice({ message: t(...actionUnavailable[kind]), error: true });
      refresh(() => router.refresh());
      return;
    }
    setNotice({ message: assistantError(language, status, applying, reason), error: true });
    if (status === 401 || status === 403) {
      setBlocked(true);
      setDraft(null);
    }
    if (status === 409 && reason !== 'pending') setConflict(true);
    if (status === 429 || !applying && status >= 500 && initialRemaining !== undefined) refresh(() => router.refresh());
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind || busy || inFlight.current || conflict || blocked || !photoAllowed || draft) return;
    const fields = { external_id: externalId, expected_version: state.version, action: kind,
      instruction: instruction.trim(), fields: requestedFields, ...(requiresPhoto ? { photo_id: photo } : {}) };
    const key = JSON.stringify(fields);
    const requestId = attempts.current.get(key) ?? crypto.randomUUID();
    const body = parseAssistantDraftRequest({ ...fields, request_id: requestId });
    if (!body) {
      failure(400, false);
      return;
    }
    attempts.current.set(key, requestId);
    inFlight.current = true;
    setPending('create');
    setNotice(undefined);
    try {
      const response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' });
      if (!response.ok) {
        const error = await response.json().catch(() => undefined) as { reason?: unknown } | undefined;
        if (error?.reason === 'expired') attempts.current.delete(key);
        failure(response.status, false, error?.reason);
        return;
      }
      const result = await response.json() as { draft: CatalogAssistantDraft; remaining?: unknown };
      setDraft(result.draft);
      if (initialRemaining !== undefined && catalogAssistantTokens(result.remaining)) {
        setUsage({ baseline: initialRemaining, current: result.remaining });
      } else if (initialRemaining !== undefined) refresh(() => router.refresh());
      attempts.current.delete(key);
    } catch {
      failure(503, false);
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  async function apply(changes: CatalogAssistantChanges) {
    if (!draft || busy || inFlight.current || conflict || blocked || obsolete) return;
    const body = parseAssistantChanges(changes);
    if (!body) {
      failure(400, true);
      return;
    }
    inFlight.current = true;
    setPending('apply');
    setNotice(undefined);
    try {
      const query = new URLSearchParams({ draft_id: draft.draft_id });
      const response = await fetch(endpoint + '?' + query, {
        method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store',
      });
      if (!response.ok) {
        failure(response.status, true);
        return;
      }
      const result = await response.json() as { applied?: boolean };
      if (result.applied !== true) { failure(503, true); return; }
      setDraft(null);
      setNotice({ message: t('Выбранные изменения применены к карточке.', 'The selected changes have been applied to the product.'), error: false });
      refresh(() => router.refresh());
    } catch {
      failure(503, true);
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  function reload() {
    setDraft(null);
    setNotice(undefined);
    setConflict(false);
    refresh(() => router.refresh());
  }

  return <details className="catalog-ai" lang={language}>
    <summary>{t('Помощник для карточки', 'Product assistant')}</summary>
    {blocked || (!draft && availableActions.length === 0) ?
      !notice && <p>{t('Помощник сейчас недоступен. Карточку можно отредактировать вручную.', 'The assistant is currently unavailable. You can edit the product manually.')}</p> : <>
      <p>{t('Подготовьте черновик на основе данных этого товара. Вы сами выбираете, что перенести в карточку.', 'Draft changes using this product’s data. Choose which changes to apply.')}</p>
      {remaining !== undefined && <p className="catalog-ai-balance">{t('Общий остаток магазина', 'Shared shop balance')} · <strong>{numberLabel(BigInt(remaining), language)}</strong> {t('токенов', 'tokens')}</p>}
      {!draft && <form onSubmit={create} className="catalog-ai-request">
        <p id={privacyHint} className="catalog-ai-privacy">
          {t('Исходный текст товара, инструкция и выбранное фото могут передаваться модели без маскирования. Не вводите личные данные и не отправляйте материалы, в которых они есть.',
            'The product text, your instructions, and the selected photo may be sent to the model without redaction. Avoid entering personal data or submitting materials that contain it.')}
        </p>
        <fieldset className="catalog-ai-options" disabled={busy || conflict}>
          <label>{t('Действие помощника', 'Assistant action')}<select aria-label={t('Действие помощника', 'Assistant action')} value={kind ?? ''}
              onChange={event => {
                const next = availableActions.find(value => value === event.target.value);
                if (next) chooseAction(next);
              }}>
            {!kind && <option value="" disabled>{t('Выберите действие', 'Choose an action')}</option>}
            {availableActions.map(value => <option key={value} value={value}
              disabled={needsPhoto(value) && photos.length === 0}>{t(...actionLabels[value])}</option>)}
          </select></label>
          {requiresPhoto && <fieldset className="catalog-ai-photo-picker">
            <legend>{t('Фото из галереи товара', 'Photo from the product gallery')}</legend>
            {photos.length === 0 ? <p>{t('Нет доступных фото. Сначала добавьте фото в галерею вручную.', 'No photos are available. Add a photo to the gallery first.')}</p> : photos.map((item, index) => <label key={item.id}>
              <input type="radio" name="assistant_photo" value={item.id} checked={photo === item.id}
                onChange={() => setPhoto(item.id)} />
              {item.preview_url && <img className="catalog-ai-thumb" src={item.preview_url} alt="" referrerPolicy="no-referrer" />}
              <span>{t('Фото', 'Photo')} {index + 1}</span>
            </label>)}
          </fieldset>}
          {activeFields.length > 0 && <fieldset className="catalog-ai-fields">
            <legend>{t('Что подготовить', 'Fields to draft')}</legend>
            {activeFields.map(field => <label key={field} className="catalog-ai-check">
              <input type="checkbox" checked={fields.includes(field)}
                onChange={event => setFields(event.target.checked ? [...fields, field] : fields.filter(value => value !== field))} />
              {t(...fieldLabels[field])}
            </label>)}
          </fieldset>}
          {kind && <label>{requiresInstruction ? t('Инструкция', 'Instructions') : t('Инструкция (необязательно)', 'Instructions (optional)')}
            <textarea name="instruction" aria-label={requiresInstruction ? t('Инструкция', 'Instructions') : t('Инструкция (необязательно)', 'Instructions (optional)')}
              aria-describedby={privacyHint} rows={3} maxLength={assistantLimits.instruction} required={requiresInstruction}
              value={instruction} onChange={event => setInstructions({ ...instructions, [kind]: event.target.value })} />
          </label>}
        </fieldset>
        {kind && <div className="catalog-ai-cost">
          {reserve !== undefined && <p>{t('Перед вызовом резервируется', 'This request reserves')} <strong>{numberLabel(BigInt(reserve), language)}</strong> {t('токенов.', 'tokens before it runs.')}</p>}
          <p>{kind === 'generate' ? t('Расход на изображение списывается из общего остатка по квитанции провайдера.', 'Image usage is charged against the shared balance using the provider receipt.')
            : t('Обращение расходует общий лимит магазина, даже если отменить черновик.', 'This request uses the shared shop limit even if you discard the draft.')}</p>
          <p>{t('Фактический расход появится после ответа.', 'Actual usage appears after the response.')}</p>
        </div>}
        <button type="submit" className="catalog-ai-primary" aria-describedby={privacyHint}
          disabled={busy || conflict || !kind || !photoAllowed ||
          (requiresInstruction ? !instruction.trim() : requestedFields.length === 0)}>
          {pending === 'create' ? t('Готовим черновик…', 'Preparing draft…') : t('Подготовить черновик', 'Create draft')}
        </button>
      </form>}
      {draft && <DraftReview language={language} key={draft.draft_id} draft={draft} currentDescription={description} currentSpecifications={specifications}
        currentPhoto={gallery.items.find(item => item.id === draft.photo_id)} busy={busy} stale={conflict || obsolete}
        onApply={apply} onDiscard={() => {
          setDraft(null);
          setNotice({ message: t('Черновик отменён. Карточка не изменилась.', 'Draft discarded. The product is unchanged.'), error: false });
        }} />}
      {obsolete && !conflict && <p role="alert">{t('После подготовки черновика карточка изменилась. Подготовьте новый черновик.', 'The product changed after the draft was created. Create a new draft.')}</p>}
      {(conflict || obsolete) && <button type="button" disabled={busy} onClick={reload}>{t('Обновить карточку', 'Refresh product page')}</button>}
    </>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
  </details>;
}
