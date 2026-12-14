'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { assistantLimits, type CatalogAssistantChanges, type CatalogAssistantDraft } from '../../../../catalog-assistant-data';
import type { CatalogGallery, CatalogSpecifications, SpecificationValue } from '../../../../core';
import { numberLabel } from '../../../../hosting-data';

type Photo = CatalogGallery['items'][number];

function specText(value: SpecificationValue | undefined) {
  if (value === undefined || value === null) return 'Нет значения';
  const format = (item: string | number | boolean) => typeof item === 'boolean' ? item ? 'Да' : 'Нет' : String(item);
  return Array.isArray(value) ? value.map(format).join(', ') : format(value);
}

function PrivateImage({ data, label }: { data: string; label: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const bytes = Uint8Array.from(atob(data), byte => byte.charCodeAt(0));
    const next = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [data]);
  return url ? <img src={url} alt={label} /> : null;
}

export function DraftReview({ draft, currentDescription, currentSpecifications, currentPhoto, busy, stale, onApply, onDiscard }: {
  draft: CatalogAssistantDraft; currentDescription: string | null; currentSpecifications: CatalogSpecifications;
  currentPhoto?: Photo; busy: boolean; stale: boolean; onApply: (changes: CatalogAssistantChanges) => void; onDiscard: () => void;
}) {
  const [description, setDescription] = useState(draft.description ?? '');
  const [keepDescription, setKeepDescription] = useState(false);
  const [specs, setSpecs] = useState(() => draft.specifications.map(specification => ({ ...specification, selected: false })));
  const [alt, setAlt] = useState(draft.alt ?? '');
  const [keepAlt, setKeepAlt] = useState(false);
  const [addImage, setAddImage] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const selected = specs.filter(specification => specification.selected);
  const canApply = keepDescription || keepAlt || addImage || selected.length > 0;
  const currentValues = new Map(Object.entries(currentSpecifications.values)
    .map(([name, value]) => [name.toLocaleLowerCase('ru'), value]));
  const showOriginalAlt = draft.alt !== null && draft.image_base64 === null;
  const hasProposal = draft.description !== null || specs.length > 0 || showOriginalAlt || !!draft.image_base64;
  const descriptionId = 'catalog-ai-description';
  const imageLabel = draft.action === 'edit' ? 'Обработанная копия фото' : 'Сгенерированная иллюстрация';
  const changeSpec = (index: number, patch: Partial<typeof specs[number]>) =>
    setSpecs(previous => previous.map((spec, at) => at === index ? { ...spec, ...patch } : spec));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || stale || !canApply) return;
    onApply({
      expected_version: draft.version,
      ...(keepDescription ? { description } : {}),
      ...(selected.length ? { specifications: selected.map(({ name, value }) => ({ name, value })) } : {}),
      ...(keepAlt || addImage && alt.trim() ? { alt } : {}),
      ...(addImage ? { add_image: true } : {}),
    });
  }

  return <form className="catalog-ai-review" onSubmit={submit} aria-labelledby="catalog-ai-review-title">
    <h3 id="catalog-ai-review-title" tabIndex={-1} ref={heading}>Черновик помощника</h3>
    <p role="status">Фактический расход · <strong>{numberLabel(BigInt(draft.tokens))}</strong>{' '}
      {draft.action === 'generate' ? 'токенов по квитанции провайдера' : 'токенов'}</p>
    {!hasProposal && <p>Помощник не предложил изменений по выбранным данным.</p>}
    {hasProposal && <p>Отметьте, что нужно перенести в карточку. Текст можно изменить перед применением.</p>}
    <fieldset disabled={busy || stale} className="catalog-ai-review-fields">
      {draft.description !== null && <div className="catalog-ai-result">
        <label className="catalog-ai-check"><input type="checkbox" checked={keepDescription}
          onChange={event => setKeepDescription(event.target.checked)} />Применить описание</label>
        <div className="catalog-ai-compare">
          <div className="catalog-ai-current"><h4>Текущее описание</h4><p>{currentDescription || 'Нет описания'}</p></div>
          <label htmlFor={descriptionId}>Предложенное описание
            <textarea id={descriptionId} aria-label="Предложенное описание" rows={5} maxLength={assistantLimits.description}
              value={description} onChange={event => setDescription(event.target.value)} />
          </label>
        </div>
      </div>}
      {specs.length > 0 && <div className="catalog-ai-result">
        <h4>Предложенные характеристики</h4>
        <ul className="catalog-ai-specs">
          {specs.map(({ name, value, selected }, index) => {
            const existing = currentValues.get(name.trim().toLocaleLowerCase('ru'));
            return <li key={index}>
              <label className="catalog-ai-check"><input type="checkbox" checked={selected}
                onChange={event => changeSpec(index, { selected: event.target.checked })} />{name || 'Характеристика ' + (index + 1)}</label>
              <p className="catalog-ai-spec-current">Сейчас · {specText(existing)}</p>
              <div className="catalog-ai-compare">
                <label>Название<input value={name} required={selected} maxLength={assistantLimits.specName}
                  onChange={event => changeSpec(index, { name: event.target.value })} /></label>
                <label>Значение<input value={value} required={selected} maxLength={assistantLimits.specValue}
                  onChange={event => changeSpec(index, { value: event.target.value })} /></label>
              </div>
            </li>;
          })}
        </ul>
      </div>}
      {showOriginalAlt && <div className="catalog-ai-result">
        <label className="catalog-ai-check"><input type="checkbox" checked={keepAlt} onChange={event => setKeepAlt(event.target.checked)} />
          Применить подпись к фото</label>
        <div className="catalog-ai-compare">
          <div className="catalog-ai-current">
            {currentPhoto?.preview_url && <img className="catalog-ai-thumb" src={currentPhoto.preview_url} alt="" referrerPolicy="no-referrer" />}
            <h4>Текущая подпись</h4><p>{currentPhoto?.alt || 'Нет подписи'}</p>
          </div>
          <label>Подпись к фото<textarea aria-label="Подпись к фото" rows={3} value={alt} maxLength={assistantLimits.alt}
            aria-describedby="catalog-ai-caption-hint"
            onChange={event => setAlt(event.target.value)} /></label>
        </div>
      </div>}
      {draft.image_base64 && <div className="catalog-ai-result">
        <div className="catalog-ai-compare catalog-ai-images">
          {currentPhoto?.preview_url && <figure><img src={currentPhoto.preview_url} alt="Исходное фото" referrerPolicy="no-referrer" />
            <figcaption>Исходное фото</figcaption></figure>}
          <figure><PrivateImage data={draft.image_base64} label={imageLabel} /><figcaption>{imageLabel}</figcaption></figure>
        </div>
        <label className="catalog-ai-check"><input type="checkbox" checked={addImage} onChange={event => setAddImage(event.target.checked)} />
          Добавить изображение в галерею</label>
        <label>Подпись к фото<textarea aria-label="Подпись к фото" rows={2} value={alt} maxLength={assistantLimits.alt}
          aria-describedby="catalog-ai-caption-hint"
          onChange={event => setAlt(event.target.value)} /></label>
      </div>}
      {(showOriginalAlt || draft.image_base64) && <p id="catalog-ai-caption-hint" className="catalog-ai-caption">
        Подпись используется как альтернативный текст и может отображаться на витрине.
      </p>}
    </fieldset>
    <div className="catalog-ai-buttons">
      <button type="submit" className="catalog-ai-primary" disabled={busy || stale || !canApply}>
        {busy ? 'Применяем…' : 'Применить выбранное'}
      </button>
      <button type="button" disabled={busy} onClick={onDiscard}>Отменить черновик</button>
    </div>
  </form>;
}
