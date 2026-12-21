'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { assistantLimits, type CatalogAssistantChanges, type CatalogAssistantDraft } from '../../../../catalog-assistant-data';
import type { CatalogGallery, CatalogSpecifications, SpecificationValue } from '../../../../core';
import { numberLabel } from '../../../../hosting-data';
import { sellerText, type SellerLanguage } from '../../../../seller-language';

type Photo = CatalogGallery['items'][number];

function specText(value: SpecificationValue | undefined, language: SellerLanguage) {
  const t = sellerText(language);
  if (value === undefined || value === null) return t('Нет значения', 'No value');
  const format = (item: string | number | boolean) => typeof item === 'boolean' ? item ? t('Да', 'Yes') : t('Нет', 'No') : String(item);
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

export function DraftReview({ draft, currentDescription, currentSpecifications, currentPhoto, busy, stale, onApply, onDiscard, language }: {
  draft: CatalogAssistantDraft; currentDescription: string | null; currentSpecifications: CatalogSpecifications;
  currentPhoto?: Photo; language: SellerLanguage; busy: boolean; stale: boolean; onApply: (changes: CatalogAssistantChanges) => void; onDiscard: () => void;
}) {
  const t = sellerText(language);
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
  const imageLabel = draft.action === 'edit' ? t('Обработанная копия фото', 'Edited copy of the photo') : t('Сгенерированная иллюстрация', 'Generated illustration');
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
    <h3 id="catalog-ai-review-title" tabIndex={-1} ref={heading}>{t('Черновик помощника', 'Assistant draft')}</h3>
    <p role="status">{t('Фактический расход', 'Actual usage')} · <strong>{numberLabel(BigInt(draft.tokens), language)}</strong>{' '}
      {draft.action === 'generate' ? t('токенов по квитанции провайдера', 'tokens according to the provider receipt') : t('токенов', 'tokens')}</p>
    {!hasProposal && <p>{t('Помощник не предложил изменений по выбранным данным.', 'The assistant suggested no changes for the selected fields.')}</p>}
    {hasProposal && <p>{t('Отметьте, что нужно перенести в карточку. Текст можно изменить перед применением.', 'Select the changes to apply. You can edit the text first.')}</p>}
    <fieldset disabled={busy || stale} className="catalog-ai-review-fields">
      {draft.description !== null && <div className="catalog-ai-result">
        <label className="catalog-ai-check"><input type="checkbox" checked={keepDescription}
          onChange={event => setKeepDescription(event.target.checked)} />{t('Применить описание', 'Apply description')}</label>
        <div className="catalog-ai-compare">
          <div className="catalog-ai-current"><h4>{t('Текущее описание', 'Current description')}</h4><p>{currentDescription || t('Нет описания', 'No description')}</p></div>
          <label htmlFor={descriptionId}>{t('Предложенное описание', 'Suggested description')}
            <textarea id={descriptionId} aria-label={t('Предложенное описание', 'Suggested description')} rows={5} maxLength={assistantLimits.description}
              value={description} onChange={event => setDescription(event.target.value)} />
          </label>
        </div>
      </div>}
      {specs.length > 0 && <div className="catalog-ai-result">
        <h4>{t('Предложенные характеристики', 'Suggested specifications')}</h4>
        <ul className="catalog-ai-specs">
          {specs.map(({ name, value, selected }, index) => {
            const existing = currentValues.get(name.trim().toLocaleLowerCase('ru'));
            return <li key={index}>
              <label className="catalog-ai-check"><input type="checkbox" checked={selected}
                onChange={event => changeSpec(index, { selected: event.target.checked })} />{name || `${t('Характеристика', 'Specification')} ${index + 1}`}</label>
              <p className="catalog-ai-spec-current">{t('Сейчас', 'Current value')} · {specText(existing, language)}</p>
              <div className="catalog-ai-compare">
                <label>{t('Название', 'Name')}<input value={name} required={selected} maxLength={assistantLimits.specName}
                  onChange={event => changeSpec(index, { name: event.target.value })} /></label>
                <label>{t('Значение', 'Value')}<input value={value} required={selected} maxLength={assistantLimits.specValue}
                  onChange={event => changeSpec(index, { value: event.target.value })} /></label>
              </div>
            </li>;
          })}
        </ul>
      </div>}
      {showOriginalAlt && <div className="catalog-ai-result">
        <label className="catalog-ai-check"><input type="checkbox" checked={keepAlt} onChange={event => setKeepAlt(event.target.checked)} />
          {t('Применить подпись к фото', 'Apply photo caption')}</label>
        <div className="catalog-ai-compare">
          <div className="catalog-ai-current">
            {currentPhoto?.preview_url && <img className="catalog-ai-thumb" src={currentPhoto.preview_url} alt="" referrerPolicy="no-referrer" />}
            <h4>{t('Текущая подпись', 'Current caption')}</h4><p>{currentPhoto?.alt || t('Нет подписи', 'No caption')}</p>
          </div>
          <label>{t('Подпись к фото', 'Photo caption')}<textarea aria-label={t('Подпись к фото', 'Photo caption')} rows={3} value={alt} maxLength={assistantLimits.alt}
            aria-describedby="catalog-ai-caption-hint"
            onChange={event => setAlt(event.target.value)} /></label>
        </div>
      </div>}
      {draft.image_base64 && <div className="catalog-ai-result">
        <div className="catalog-ai-compare catalog-ai-images">
          {currentPhoto?.preview_url && <figure><img src={currentPhoto.preview_url} alt={t('Исходное фото', 'Original photo')} referrerPolicy="no-referrer" />
            <figcaption>{t('Исходное фото', 'Original photo')}</figcaption></figure>}
          <figure><PrivateImage data={draft.image_base64} label={imageLabel} /><figcaption>{imageLabel}</figcaption></figure>
        </div>
        <label className="catalog-ai-check"><input type="checkbox" checked={addImage} onChange={event => setAddImage(event.target.checked)} />
          {t('Добавить изображение в галерею', 'Add image to gallery')}</label>
        <label>{t('Подпись к фото', 'Photo caption')}<textarea aria-label={t('Подпись к фото', 'Photo caption')} rows={2} value={alt} maxLength={assistantLimits.alt}
          aria-describedby="catalog-ai-caption-hint"
          onChange={event => setAlt(event.target.value)} /></label>
      </div>}
      {(showOriginalAlt || draft.image_base64) && <p id="catalog-ai-caption-hint" className="catalog-ai-caption">
        {t('Подпись используется как альтернативный текст и может отображаться на витрине.', 'The caption is used as alt text and may appear on the storefront.')}
      </p>}
    </fieldset>
    <div className="catalog-ai-buttons">
      <button type="submit" className="catalog-ai-primary" disabled={busy || stale || !canApply}>
        {busy ? t('Применяем…', 'Applying…') : t('Применить выбранное', 'Apply selected changes')}
      </button>
      <button type="button" disabled={busy} onClick={onDiscard}>{t('Отменить черновик', 'Discard draft')}</button>
    </div>
  </form>;
}
