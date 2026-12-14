'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { FormResult } from '../../../actions';
import type { CatalogGallery as Gallery } from '../../../core';
import { CATALOG_UPLOAD_LIMITS } from '../../../catalog-media';

type GalleryAction = (state: FormResult, data: FormData) => Promise<FormResult>;

export function CatalogGalleryEditor({ initial, label, externalId, offerId, editable = true, upload, save }: {
  initial: Gallery;
  label: string;
  externalId: string;
  offerId?: string;
  editable?: boolean;
  upload: GalleryAction;
  save: GalleryAction;
}) {
  const router = useRouter();
  const [gallery, setGallery] = useState(initial);
  const [loadedGallery, setLoadedGallery] = useState(initial);
  const [items, setItems] = useState(initial.items);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const dirty = gallery.items.length !== items.length || items.some((item, index) => gallery.items[index]?.id !== item.id);
  if (initial !== loadedGallery) {
    setLoadedGallery(initial);
    if (!dirty) {
      setGallery(initial);
      setItems(initial.items);
    } else if (gallery.items.every((item, index) => initial.items[index]?.id === item.id)) {
      const latest = new Map(initial.items.map(item => [item.id, item]));
      setGallery(initial);
      setItems([...items.map(item => latest.get(item.id) ?? item), ...initial.items.slice(gallery.items.length)]);
    }
  }

  function payload() {
    const data = new FormData();
    data.set('external_id', externalId);
    if (offerId !== undefined) data.set('offer_id', offerId);
    return data;
  }

  function apply(next: Gallery) {
    setGallery(next);
    setItems(next.items);
  }

  function move(from: number, to: number) {
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setItems(next);
  }

  async function addFiles(event: FormEvent<HTMLFormElement>, type: 'photo' | 'video') {
    event.preventDefault();
    const form = event.currentTarget;
    const files = new FormData(form).getAll(type).filter((item): item is File => item instanceof File && item.size > 0);
    const video = type === 'video';
    const label = video ? 'видео' : 'фото';
    if (files.length === 0 || files.some(file => file.size > CATALOG_UPLOAD_LIMITS[type])) {
      setNotice(video ? 'Выберите видео размером до 10 МБ каждое.' : 'Выберите фото размером до 900 КБ каждое.');
      return;
    }
    setBusy(true);
    setNotice(`Загрузка ${label}…`);
    let completed = 0;
    try {
      for (const file of files) {
        const data = payload();
        data.set(type, file);
        const result = await upload({ message: '' }, data);
        if (!result.gallery) {
          setNotice(`Обработано ${completed} из ${files.length}. ${result.message}`);
          return;
        }
        apply(result.gallery);
        completed += 1;
      }
      form.reset();
      setNotice(`Обработано ${completed} ${label}.`);
    } catch {
      setNotice(`Обработано ${completed} из ${files.length}. Загрузка прервалась.`);
    } finally {
      if (completed) router.refresh();
      setBusy(false);
    }
  }

  async function saveGallery() {
    setBusy(true);
    setNotice('Сохранение галереи…');
    const data = payload();
    data.set('version', gallery.version);
    for (const item of items) data.append('media_id', item.id);
    try {
      const result = await save({ message: '' }, data);
      setNotice(result.message);
      setConflict(Boolean(result.galleryConflict));
      if (result.gallery) {
        apply(result.gallery);
        router.refresh();
      }
    } catch {
      setNotice('Не удалось сохранить галерею. Повторите попытку.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="catalog-gallery" aria-label={label} role="group">
    <ol aria-label="Порядок фото и видео">
      {items.map((item, index) => {
        const type = item.kind === 'video' ? 'видео' : 'фото';
        const ordinal = `${type} ${index + 1}`;
        return <li key={item.id}>
        {item.preview_url && (item.kind === 'video'
          ? <video className="variant-photo" src={item.preview_url} aria-label={`Видео ${index + 1}`}
            width={96} height={64} controls playsInline preload="none" />
          : <img className="variant-photo" src={item.preview_url} alt={item.alt || `Фото ${index + 1}`}
            width={64} height={64} loading="lazy" referrerPolicy="no-referrer" />)}
        <div>
          <div>{index + 1}. {index === 0 ? `Основное ${type}` : type === 'видео' ? 'Видео' : 'Фото'}</div>
          {item.kind === 'image' && item.alt && <p className="catalog-ai-caption">{item.alt}</p>}
          {editable && <div className="catalog-gallery-controls">
            <button type="button" disabled={busy || index === 0} onClick={() => move(index, index - 1)}
              aria-label={`Переместить ${ordinal} выше`}>Выше</button>
            <button type="button" disabled={busy || index === items.length - 1} onClick={() => move(index, index + 1)}
              aria-label={`Переместить ${ordinal} ниже`}>Ниже</button>
            {index > 0 && <button type="button" disabled={busy} onClick={() => move(index, 0)}
              aria-label={`Сделать ${ordinal} основным`}>Сделать основным</button>}
            <button type="button" disabled={busy} onClick={() => setItems(items.filter(entry => entry.id !== item.id))}
              aria-label={`Удалить ${ordinal}`}>Удалить</button>
          </div>}
        </div>
      </li>;
      })}
    </ol>
    {items.length === 0 && <p>Фото и видео пока нет.</p>}
    {editable && dirty && <div className="catalog-gallery-controls">
      <button type="button" disabled={busy || conflict} onClick={saveGallery}>Сохранить галерею</button>
      <button type="button" disabled={busy} onClick={() => setItems(gallery.items)}>Отменить изменения</button>
    </div>}
    {editable && <>
      <form onSubmit={event => addFiles(event, 'photo')}>
        <fieldset disabled={busy || dirty || conflict}>
          <label>Фото галереи <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" multiple required /></label>
          <button type="submit">Загрузить фото</button>
        </fieldset>
      </form>
      <form onSubmit={event => addFiles(event, 'video')}>
        <fieldset disabled={busy || dirty || conflict}>
          <label>Видео галереи <input name="video" type="file" accept="video/mp4,.mp4" multiple required /></label>
          <small>MP4 (H.264), до 10 МБ и 2 минут на видео.</small>
          <button type="submit">Загрузить видео</button>
        </fieldset>
      </form>
    </>}
    {conflict && <button type="button" onClick={() => window.location.reload()}>Обновить галерею</button>}
    <div role="status">{notice}</div>
  </div>;
}
