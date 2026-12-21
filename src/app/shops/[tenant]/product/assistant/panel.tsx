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

const actionLabels: Record<CatalogAssistantAction, string> = {
  content: 'Описание и характеристики', analyze: 'Анализ фото',
  generate: 'Создать иллюстрацию', edit: 'Обработать копию фото',
};
const actionUnavailable: Record<CatalogAssistantAction, string> = {
  content: 'Подготовка описания и характеристик сейчас недоступна для этого магазина.',
  analyze: 'Анализ фото сейчас недоступен для этого магазина.',
  edit: 'Обработка копии фото сейчас недоступна для этого магазина.',
  generate: 'Создание иллюстраций по тексту сейчас недоступно для этого магазина.',
};
const fieldLabels: Record<CatalogAssistantField, string> = {
  description: 'Описание', specifications: 'Характеристики', alt: 'Подпись к фото',
};
const textFields: CatalogAssistantField[] = ['description', 'specifications'];
const photoFields: CatalogAssistantField[] = [...textFields, 'alt'];
const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' };

function assistantError(status: number, applying: boolean, reason?: unknown) {
  if (status === 401 || status === 403) return 'Доступ к помощнику изменился. Ручное редактирование остаётся доступным в рамках ваших прав.';
  if (status === 409) {
    if (reason === 'pending') return 'Запрос ещё выполняется. Повторите с теми же условиями, чтобы получить его результат.';
    if (reason === 'expired') return 'Срок хранения черновика истёк. Обновите карточку, чтобы начать новую подготовку.';
    return applying ? 'Данные товара или версия черновика изменились. Обновите карточку и запросите новый черновик.'
      : 'Карточка изменилась. Обновите карточку перед повтором.';
  }
  if (status === 429) return 'Лимит ИИ исчерпан или доступного остатка не хватает для резерва. Карточку можно отредактировать вручную.';
  if (status === 404) return applying ? 'Черновик недоступен. Подготовьте новый черновик.' : 'Помощник недоступен для этой карточки.';
  if (status === 422 && reason === 'shorten_instruction') return 'Сократите инструкцию. Название товара тоже входит в запрос.';
  if (status === 422 && reason === 'photo_blocked') {
    return 'Фото не прошло проверку передачи. Модель не вызвана, токены не списаны. Можно подготовить текст без фото.';
  }
  if (status === 422 && reason === 'photo_unavailable') return 'Выбранное фото недоступно. Обновите карточку и выберите фото из галереи.';
  if (status === 400 || status === 413 || status === 422) return 'Проверьте выбранные поля, длину текста и фотографию.';
  return applying ? 'Не удалось подтвердить применение. Повторите отправку выбранных изменений.'
    : 'Результат обращения пока не подтверждён. Повтор с теми же условиями использует исходный запрос.';
}

export function CatalogAssistantPanel({ state, remaining: initialRemaining, endpoint,
    externalId, description, specifications, gallery }: {
  state: CatalogAssistantState; remaining?: string; endpoint: string; externalId: string; description: string | null;
  specifications: CatalogSpecifications; gallery: CatalogGallery;
}) {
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
      setNotice({ message: actionUnavailable[kind], error: true });
      refresh(() => router.refresh());
      return;
    }
    setNotice({ message: assistantError(status, applying, reason), error: true });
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
      setNotice({ message: 'Выбранные изменения применены к карточке.', error: false });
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

  return <details className="catalog-ai">
    <summary>Помощник для карточки</summary>
    {blocked || (!draft && availableActions.length === 0) ?
      !notice && <p>Помощник сейчас недоступен. Карточку можно отредактировать вручную.</p> : <>
      <p>Подготовьте черновик на основе данных этого товара. Вы сами выбираете, что перенести в карточку.</p>
      {remaining !== undefined && <p className="catalog-ai-balance">Общий остаток магазина · <strong>{numberLabel(BigInt(remaining))}</strong> токенов</p>}
      {!draft && <form onSubmit={create} className="catalog-ai-request">
        <p id={privacyHint} className="catalog-ai-privacy">
          Исходный текст товара, инструкция и выбранное фото могут передаваться модели без маскирования.
          Не вводите личные данные и не отправляйте материалы, в которых они есть.
        </p>
        <fieldset className="catalog-ai-options" disabled={busy || conflict}>
          <label>Действие помощника<select aria-label="Действие помощника" value={kind ?? ''}
              onChange={event => {
                const next = availableActions.find(value => value === event.target.value);
                if (next) chooseAction(next);
              }}>
            {!kind && <option value="" disabled>Выберите действие</option>}
            {availableActions.map(value => <option key={value} value={value}
              disabled={needsPhoto(value) && photos.length === 0}>{actionLabels[value]}</option>)}
          </select></label>
          {requiresPhoto && <fieldset className="catalog-ai-photo-picker">
            <legend>Фото из галереи товара</legend>
            {photos.length === 0 ? <p>Нет доступных фото. Сначала добавьте фото в галерею вручную.</p> : photos.map((item, index) => <label key={item.id}>
              <input type="radio" name="assistant_photo" value={item.id} checked={photo === item.id}
                onChange={() => setPhoto(item.id)} />
              {item.preview_url && <img className="catalog-ai-thumb" src={item.preview_url} alt="" referrerPolicy="no-referrer" />}
              <span>Фото {index + 1}</span>
            </label>)}
          </fieldset>}
          {activeFields.length > 0 && <fieldset className="catalog-ai-fields">
            <legend>Что подготовить</legend>
            {activeFields.map(field => <label key={field} className="catalog-ai-check">
              <input type="checkbox" checked={fields.includes(field)}
                onChange={event => setFields(event.target.checked ? [...fields, field] : fields.filter(value => value !== field))} />
              {fieldLabels[field]}
            </label>)}
          </fieldset>}
          {kind && <label>{requiresInstruction ? 'Инструкция' : 'Инструкция (необязательно)'}
            <textarea name="instruction" aria-label={requiresInstruction ? 'Инструкция' : 'Инструкция (необязательно)'}
              aria-describedby={privacyHint} rows={3} maxLength={assistantLimits.instruction} required={requiresInstruction}
              value={instruction} onChange={event => setInstructions({ ...instructions, [kind]: event.target.value })} />
          </label>}
        </fieldset>
        {kind && <div className="catalog-ai-cost">
          {reserve !== undefined && <p>Перед вызовом резервируется <strong>{numberLabel(BigInt(reserve))}</strong> токенов.</p>}
          <p>{kind === 'generate' ? 'Расход на изображение списывается из общего остатка по квитанции провайдера.'
            : 'Обращение расходует общий лимит магазина, даже если отменить черновик.'}</p>
          <p>Фактический расход появится после ответа.</p>
        </div>}
        <button type="submit" className="catalog-ai-primary" aria-describedby={privacyHint}
          disabled={busy || conflict || !kind || !photoAllowed ||
          (requiresInstruction ? !instruction.trim() : requestedFields.length === 0)}>
          {pending === 'create' ? 'Готовим черновик…' : 'Подготовить черновик'}
        </button>
      </form>}
      {draft && <DraftReview key={draft.draft_id} draft={draft} currentDescription={description} currentSpecifications={specifications}
        currentPhoto={gallery.items.find(item => item.id === draft.photo_id)} busy={busy} stale={conflict || obsolete}
        onApply={apply} onDiscard={() => {
          setDraft(null);
          setNotice({ message: 'Черновик отменён. Карточка не изменилась.', error: false });
        }} />}
      {obsolete && !conflict && <p role="alert">После подготовки черновика карточка изменилась. Подготовьте новый черновик.</p>}
      {(conflict || obsolete) && <button type="button" disabled={busy} onClick={reload}>Обновить карточку</button>}
    </>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
  </details>;
}
