'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { FormResult } from '../../../actions';
import type { CatalogSpecifications, SpecificationScalar, SpecificationValue } from '../../../core';

type ValueType = 'text' | 'list' | 'number' | 'boolean';
type Draft = {
  operation: 'add' | 'edit' | 'remove' | 'restore';
  name: string;
  type: ValueType;
  text: string;
};

function valueType(value: SpecificationValue): ValueType {
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'number' || typeof value === 'boolean') return typeof value as ValueType;
  return 'text';
}

function format(value: SpecificationScalar) {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return String(value);
}

function formatValue(value: SpecificationValue) {
  if (Array.isArray(value)) return value.map(format).join(', ');
  return value === null ? '—' : format(value);
}

function axisLabel(name: string, offerId?: string) {
  if (offerId === undefined) return undefined;
  if (name === 'color') return 'Цвет';
  if (name === 'size') return 'Размер';
}

export function CatalogSpecificationsEditor({ initial, label, externalId, offerId, save }: {
  initial: CatalogSpecifications;
  label: string;
  externalId: string;
  offerId?: string;
  save?: (state: FormResult, data: FormData) => Promise<FormResult>;
}) {
  const router = useRouter();
  const [specifications, setSpecifications] = useState(initial);
  const [loadedVersion, setLoadedVersion] = useState(initial.version);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  if (initial.version !== loadedVersion) {
    setLoadedVersion(initial.version);
    if (!draft || (JSON.stringify(initial.values[draft.name]) === JSON.stringify(specifications.values[draft.name]) &&
        JSON.stringify(initial.manual?.[draft.name]) === JSON.stringify(specifications.manual?.[draft.name]))) setSpecifications(initial);
  }
  const manual = specifications.manual ?? {};
  const names = [...new Set([...Object.keys(specifications.values), ...Object.keys(manual)])]
    .sort((a, b) => (axisLabel(a, offerId) ?? a).localeCompare(axisLabel(b, offerId) ?? b, 'ru'));

  function start(next: Draft) {
    setNotice('');
    setDraft(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !save || busy || conflict) return;
    const data = new FormData();
    data.set('external_id', externalId);
    if (offerId !== undefined) data.set('offer_id', offerId);
    data.set('version', specifications.version);
    data.set('operation', draft.operation);
    data.set('name', draft.name);
    if (draft.operation === 'add' || draft.operation === 'edit') {
      const text = draft.text.trim();
      let value: SpecificationValue = text;
      if (draft.type === 'list') {
        const previous = specifications.values[draft.name];
        value = text.split('\n').map(line => line.trim()).filter(Boolean).map(line =>
          (Array.isArray(previous) ? previous.find(item => String(item) === line) : undefined) ?? line);
      }
      if (draft.type === 'number') value = Number(text);
      if (draft.type === 'boolean') value = text === 'true';
      if (!text || (typeof value === 'number' && !Number.isFinite(value))
        || (Array.isArray(value) && (value.length > 30 || value.some(item => String(item).length > 500)))) {
        setNotice('Укажите значение. В списке может быть до 30 строк по 500 символов.');
        return;
      }
      data.set('value', JSON.stringify(value));
    }
    setBusy(true);
    setNotice('');
    try {
      const result = await save({ message: '' }, data);
      setNotice(result.message);
      setConflict(Boolean(result.specificationsConflict));
      if (result.specifications) {
        setSpecifications(result.specifications);
        setDraft(null);
        router.refresh();
      }
    } catch {
      setNotice('Не удалось сохранить характеристику. Повторите попытку.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="catalog-specifications" role="group" aria-label={label}>
    {names.length === 0 ? <p>Характеристик пока нет.</p> : <dl>
      {names.map(name => {
        const override = Object.hasOwn(manual, name) ? manual[name] : undefined;
        const axis = axisLabel(name, offerId);
        const title = axis ?? name;
        const value = override ? override.value : specifications.values[name];
        return <div key={name}>
        <dt>{title}</dt>
        <dd>
          {override?.removed ? 'Удалено вручную' : <>
            {formatValue(value)}
            {override && <small className="catalog-specification-source">Изменено вручную</small>}
          </>}
        </dd>
        {override && <dd className="catalog-specification-source">
          {override.import_state === 'available' ? <>Из последнего импорта <strong>{formatValue(override.imported_value)}</strong></>
            : override.import_state === 'missing' ? 'В последней выгрузке свойство отсутствует'
              : 'Данные появятся после импорта характеристик'}
        </dd>}
        {save && <dd className="catalog-gallery-controls">
          {!axis && !override?.removed && <>
          <button type="button" disabled={busy || conflict || draft !== null} aria-label={`Изменить ${name}`}
            onClick={() => start({ operation: 'edit', name, type: valueType(value),
              text: Array.isArray(value) ? value.join('\n') : String(value ?? '') })}>Изменить</button>
          <button type="button" disabled={busy || conflict || draft !== null} aria-label={`Удалить ${name}`}
            onClick={() => start({ operation: 'remove', name, type: 'text', text: '' })}>Удалить</button>
          </>}
          {override && override.import_state !== 'unavailable' &&
            <button type="button" disabled={busy || conflict || draft !== null} aria-label={`Вернуть из импорта «${title}»`}
              onClick={() => start({ operation: 'restore', name, type: 'text', text: '' })}>Вернуть из импорта</button>}
        </dd>}
      </div>;
      })}
    </dl>}
    {save && !draft && <button type="button" disabled={busy || conflict}
      onClick={() => start({ operation: 'add', name: '', type: 'text', text: '' })}>Добавить характеристику</button>}
    {draft && <form onSubmit={submit}>
      <fieldset disabled={busy || conflict}>
        {draft.operation === 'restore' ? <p>
          {manual[draft.name]?.import_state === 'missing'
            ? `Убрать «${axisLabel(draft.name, offerId) ?? draft.name}» из карточки?`
            : `Вернуть «${axisLabel(draft.name, offerId) ?? draft.name}» из последнего импорта?`}
        </p> : draft.operation === 'remove' ? <p>Удалить «{draft.name}»?</p> : <>
          {draft.operation === 'edit' && <strong>{draft.name}</strong>}
          {draft.operation === 'add' && <>
            <label>Название <input required maxLength={80} value={draft.name}
              onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Тип значения <select aria-label="Тип значения" value={draft.type}
              onChange={event => setDraft({ ...draft, type: event.target.value as ValueType, text: '' })}>
              <option value="text">Текст</option>
              <option value="list">Список</option>
              <option value="number">Число</option>
              <option value="boolean">Да или нет</option>
            </select></label>
          </>}
          {draft.type === 'list' ? <label>Значения, по одному в строке
            <textarea required rows={3} maxLength={15030} value={draft.text}
              onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
            : draft.type === 'boolean' ? <label>Значение <select aria-label="Значение" required value={draft.text}
              onChange={event => setDraft({ ...draft, text: event.target.value })}>
              <option value="" disabled>Выберите значение</option>
              <option value="true">Да</option><option value="false">Нет</option>
            </select></label>
              : <label>Значение <input required type={draft.type === 'number' ? 'number' : 'text'}
                step="any" maxLength={500} value={draft.text}
                onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>}
        </>}
        <button type="submit">{draft.operation === 'restore' ? 'Подтвердить возврат'
          : draft.operation === 'remove' ? 'Подтвердить удаление' : 'Сохранить характеристику'}</button>
        <button type="button" onClick={() => setDraft(null)}>Отмена</button>
      </fieldset>
    </form>}
    {conflict && <button type="button" onClick={() => window.location.reload()}>Обновить характеристики</button>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
