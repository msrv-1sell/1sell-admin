'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { axes, capabilityLabels, pinKey, projectMetrics, projectPackaging, type Adapter, type Box, type CurrencyScale, type Field, type Metrics, type PackagingState, type Profiles } from './checkout-adapter-data';
import type { SellerLanguage } from '../seller-language';

export async function adapterPost(endpoint: string, body: object, key?: string) {
  const result = await fetch(endpoint, { method: 'POST', cache: 'no-store', headers: {
    'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet', ...(key ? { 'Idempotency-Key': key } : {}),
  }, body: JSON.stringify(body) });
  if (!result.ok) throw result.status;
  return result.json();
}

export function adapterMessage(error: unknown, lang: SellerLanguage) {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
  if (error === 409) return t('Данные изменились. Обновите страницу и проверьте настройки.', 'The data changed. Reload the page and review the settings.');
  if (error === 401 || error === 403 || error === 404) return t('Действие недоступно для этого магазина.', 'This action is unavailable for this shop.');
  if (error === 422) return t('Проверьте значения полей.', 'Check the field values.');
  return t('Ответ не получен или сервис недоступен. Проверьте текущее состояние.', 'The service did not confirm the action. Check its current status.');
}

type Notice = { text: string; error?: boolean };

function SettingField({ field, value, lang }: { field: Field; value?: string | number | boolean; lang: SellerLanguage }) {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
  if (field.type === 'secret') return <label>{field.title}
    <input type="password" data-secret={field.id} autoComplete="new-password" maxLength={512} required={field.required} />
  </label>;
  if (field.type === 'select' || field.type === 'boolean') return <label>{field.title}
    <select name={'setting.' + field.id} required={field.required} defaultValue={value === undefined ? '' : String(value)}>
      <option value="">{t('Выберите значение', 'Select a value')}</option>
      {field.type === 'boolean' ? <>
        <option value="true">{t('Да', 'Yes')}</option><option value="false">{t('Нет', 'No')}</option>
      </> : field.values.map(option => <option key={option} value={option}>{option}</option>)}
    </select>
  </label>;
  return <label>{field.title}
    <input name={'setting.' + field.id} type={field.type === 'integer' ? 'number' : 'text'} required={field.required}
      min={field.type === 'integer' ? -(2 ** 31) : undefined} max={field.type === 'integer' ? 2 ** 31 - 1 : undefined}
      maxLength={512} defaultValue={typeof value === 'boolean' ? undefined : value} />
  </label>;
}

function ProfileCurrency({ currencies, initial, scales, lang }: {
  currencies: string[]; initial?: string; scales?: Record<string, CurrencyScale>; lang: SellerLanguage;
}) {
  const [currency, setCurrency] = useState(initial ?? currencies[0]);
  const scale = scales?.[currency];
  const label = lang === 'ru' ? 'Валюта' : 'Currency';
  return <div>
    <label>{label} <select name="currency" value={currency} onChange={event => setCurrency(event.target.value)}
      aria-describedby={scale === undefined ? undefined : 'checkout-profile-currency-scale'}>
      {currencies.map(code => <option key={code}>{code}</option>)}
    </select></label>
    {scale !== undefined && <small id="checkout-profile-currency-scale" aria-live="polite">
      {lang === 'ru'
        ? `1 ${currency} = ${10 ** scale} мин. ед.`
        : `1 ${currency} = ${10 ** scale} minor ${scale === 0 ? 'unit' : 'units'}.`}
    </small>}
  </div>;
}

export function AdapterProfilesEditor({ initial, endpoint, lang }: { initial: Profiles; endpoint: string; lang: SellerLanguage }) {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
  const [data, setData] = useState(initial);
  const [choice, setChoice] = useState<{ adapter: string; profile?: string }>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [confirm, setConfirm] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const newProfile = useRef<string>(null);
  const adapter = choice && data.adapters.find(item => pinKey(item) === choice.adapter);
  const profile = choice?.profile && data.profiles.find(item => item.profile_id === choice.profile) || undefined;

  function clearSecrets() {
    form.current?.querySelectorAll<HTMLInputElement>('input[data-secret]').forEach(input => { input.value = ''; });
  }
  useEffect(() => {
    setReady(true);
    window.addEventListener('pagehide', clearSecrets);
    return () => { clearSecrets(); window.removeEventListener('pagehide', clearSecrets); };
  }, []);

  function select(manifest: Adapter, id?: string) {
    clearSecrets();
    newProfile.current = null;
    setConfirm(false);
    setNotice(undefined);
    setChoice({ adapter: pinKey(manifest), profile: id });
  }

  async function change(operation: 'save' | 'check' | 'disable', settings?: object) {
    if (!adapter || stale || inFlight.current || (operation === 'disable' && !confirm)) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(undefined);
    const profileId = profile?.profile_id ?? (newProfile.current ??= crypto.randomUUID());
    try {
      const result = await adapterPost(endpoint, { operation, profile_id: profileId, expected_version: profile?.version ?? null,
        adapter: pinKey(adapter), ...settings });
      if (operation === 'check') {
        const labels = {
          verified: t('Проверка прошла.', 'Check passed.'), format_only: t('Формат проверен.', 'Format checked.'),
          rejected: t('Настройки отклонены.', 'Settings rejected.'), unavailable: t('Проверка недоступна.', 'Check unavailable.'),
        };
        const status = result.status as keyof typeof labels;
        setNotice({ text: labels[status], error: status === 'rejected' || status === 'unavailable' });
        return;
      }
      const fresh = await fetch(endpoint, { cache: 'no-store' });
      if (!fresh.ok) throw fresh.status;
      setData(await fresh.json());
      setChoice({ adapter: pinKey(adapter), profile: profileId });
      setConfirm(false);
      setNotice({ text: operation === 'disable' ? t('Профиль отключён.', 'Profile disabled.') : t('Профиль сохранён.', 'Profile saved.') });
    } catch (error) {
      if ((operation !== 'check' && error !== 422) || [401, 403, 404, 409].some(status => status === error)) setStale(true);
      setNotice({ text: adapterMessage(error, lang), error: true });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adapter || !ready || stale || inFlight.current) return;
    const values = new FormData(event.currentTarget);
    const country = values.get('country');
    const currency = values.get('currency');
    const settings = Object.fromEntries(adapter.fields.flatMap(field => {
      const value = values.get('setting.' + field.id);
      if (field.type === 'secret' || typeof value !== 'string' || value === '') return [];
      return [[field.id, field.type === 'integer' ? Number(value) : field.type === 'boolean' ? value === 'true' : value]];
    }));
    const secrets = Object.fromEntries(Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[data-secret]'))
      .filter(input => input.value).map(input => [input.dataset.secret, input.value]));
    clearSecrets();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    void change(button instanceof HTMLButtonElement && button.value === 'check' ? 'check' : 'save', { country, currency, settings, secrets });
  }

  return <section aria-labelledby="adapter-profiles" aria-busy={busy} className="provider-profile">
    <h2 id="adapter-profiles">{t('Профили оплаты и доставки', 'Payment and delivery profiles')}</h2>
    {!data.adapters.length && <p>{t('Для магазина нет доступных установленных адаптеров.', 'No installed adapters are available for this shop.')}</p>}
    {data.adapters.map(item => <section key={pinKey(item)} className="profile-group">
      <h3>{item.title}</h3>
      <p>{item.kind === 'payment' ? t('Оплата', 'Payment') : t('Доставка', 'Delivery')} · {t('Тестовый режим', 'Test mode')} · {item.adapter_version}</p>
      {item.methods.length > 0 && <p>{t('Способы по манифесту', 'Methods in the manifest')}{' · '}
        {item.methods.map(method => method.title).join(', ')}
      </p>}
      {item.capabilities.length > 0 && <details>
        <summary>{t('Возможности по манифесту', 'Capabilities in the manifest')}</summary>
        <ul>{item.capabilities.map(flag => <li key={flag}>{capabilityLabels[flag][lang === 'ru' ? 0 : 1]}</li>)}</ul>
      </details>}
      <button type="button" disabled={busy || stale} onClick={() => select(item)}>{t('Добавить профиль', 'Add profile')}</button>
      {data.profiles.filter(entry => pinKey(entry) === pinKey(item)).map(entry => <p key={entry.profile_id}>
        {entry.country} · {entry.currency} · {entry.disabled ? t('Выключен', 'Disabled') : t('Включён', 'Enabled')}{' '}
        <button type="button" disabled={busy || stale} onClick={() => select(item, entry.profile_id)}>
          {t('Изменить профиль', 'Edit profile')} · {entry.profile_id.slice(0, 8)}
        </button>
      </p>)}
    </section>)}
    {data.profiles.filter(entry => !data.adapters.some(item => pinKey(item) === pinKey(entry))).map(entry =>
      <p key={entry.profile_id}>{entry.adapter_id} {entry.adapter_version} · {t('Версия адаптера недоступна', 'Adapter version unavailable')}</p>)}
    {adapter && <section className="profile-group" aria-labelledby="adapter-editor">
      <h3 id="adapter-editor">{adapter.title} · {profile ? t('Настройки профиля', 'Profile settings') : t('Новый профиль', 'New profile')}</h3>
      {profile && <p>{t('Ревизия настроек', 'Profile revision')} <code>{profile.version}</code></p>}
      <form method="post" ref={form} onSubmit={submit} key={pinKey(adapter) + (profile?.version ?? '')} autoComplete="off">
        <fieldset disabled={busy || stale || !ready} className="profile-fields">
          <label>{t('Страна', 'Country')} <select name="country" defaultValue={profile?.country}>
            {adapter.countries.map(country => <option key={country}>{country}</option>)}
          </select></label>
          <ProfileCurrency currencies={adapter.currencies} initial={profile?.currency}
            scales={adapter.fields.some(field => field.type === 'integer') ? data.currency_scales : undefined} lang={lang} />
          {adapter.fields.map(field => <SettingField key={field.id} field={field} value={profile?.settings[field.id]} lang={lang} />)}
        </fieldset>
        <div className="profile-actions">
          <button type="submit" className="profile-primary" disabled={busy || stale || !ready}>{t('Сохранить профиль', 'Save profile')}</button>
          <button type="submit" value="check" disabled={busy || stale || !ready}>{t('Проверить введённые настройки', 'Check entered settings')}</button>
          {profile && !profile.disabled && <button type="button" className="profile-danger" disabled={busy || stale || confirm}
            onClick={() => { clearSecrets(); setConfirm(true); }}>{t('Отключить', 'Disable')}</button>}
        </div>
      </form>
      {confirm && <div className="profile-confirmation">
        <p>{t('Отключить этот профиль для новых операций?', 'Disable this profile for new operations?')}</p>
        <button type="button" className="profile-danger-confirm" disabled={busy || stale} onClick={() => void change('disable')}>{t('Подтвердить отключение', 'Confirm disable')}</button>{' '}
        <button type="button" onClick={() => setConfirm(false)}>{t('Назад', 'Back')}</button>
      </div>}
    </section>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

function MeasureFields({ prefix, values, lang }: {
  prefix: string; values?: Partial<Record<typeof axes[number], number>>; lang: SellerLanguage;
}) {
  const labels = lang === 'en' ? ['Length, mm', 'Width, mm', 'Height, mm'] : ['Длина, мм', 'Ширина, мм', 'Высота, мм'];
  return <>{axes.map((axis, index) => <label key={axis}>{labels[index]}<input name={prefix + axis} type="number" min={1}
    max={100_000_000} required defaultValue={values?.[axis]} /></label>)}</>;
}

function measureForm(data: FormData, prefix: string) {
  return Object.fromEntries(axes.map(axis => [axis, Number(data.get(prefix + axis))]));
}

export function PackagingEditor({ initial, endpoint, lang }: { initial: PackagingState; endpoint: string; lang: SellerLanguage }) {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
  const [current, setCurrent] = useState(initial);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const sending = useRef(false);
  const existing = current.version ? current : undefined;
  const [boxes, setBoxes] = useState<{ key: number; box?: Box }[]>(() =>
    existing ? existing.boxes.map((box, key) => ({ box, key })) : [{ key: 0 }]);
  const nextBox = useRef(boxes.length);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || stale) return;
    const fields = new FormData(event.currentTarget);
    const settings = projectPackaging({ origin: fields.get('origin'), warehouse_id: fields.get('warehouse_id'),
      boxes: boxes.map(({ key }) => ({ inner: measureForm(fields, key + '.inner.'), outer: measureForm(fields, key + '.outer.'),
        tare_g: Number(fields.get(key + '.tare_g')), max_gross_g: Number(fields.get(key + '.max_gross_g')) })) });
    if (!settings) { setNotice({ text: adapterMessage(422, lang), error: true }); return; }
    sending.current = true;
    setBusy(true);
    try {
      const updated: PackagingState = await adapterPost(endpoint, { expected_version: current.version, ...settings });
      if (!updated.version) throw 502;
      setCurrent(updated);
      setBoxes(updated.boxes.map((box, key) => ({ box, key })));
      nextBox.current = updated.boxes.length;
      setNotice({ text: t('Параметры упаковки сохранены.', 'Packaging settings saved.') });
    } catch (error) {
      if (error !== 422) setStale(true);
      setNotice({ text: adapterMessage(error, lang), error: true });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <form className="provider-profile profile-group" method="post" onSubmit={save} key={current.version} aria-labelledby="packaging">
    <h2 id="packaging">{t('Склад и упаковка', 'Warehouse and packaging')}</h2>
    <fieldset disabled={busy || stale} className="profile-group">
      <legend>{t('Склад отправления', 'Dispatch warehouse')}</legend>
      <label>{t('Склад', 'Warehouse')} <input name="warehouse_id" defaultValue={existing?.warehouse_id ?? 'main'} required maxLength={63} /></label>
      <label>{t('Место отправления', 'Dispatch location')} <input name="origin" required maxLength={255} defaultValue={existing?.origin} /></label>
    </fieldset>
    {boxes.map(({ key, box }, index) => <fieldset disabled={busy || stale} key={key} className="profile-group">
      <legend>{t('Упаковка', 'Package')} {index + 1}</legend>
      <fieldset className="profile-fields">
        <legend>{t('Внутренние размеры', 'Inner dimensions')}</legend>
        <MeasureFields prefix={key + '.inner.'} values={box?.inner} lang={lang} />
      </fieldset>
      <fieldset className="profile-fields">
        <legend>{t('Внешние размеры', 'Outer dimensions')}</legend>
        <MeasureFields prefix={key + '.outer.'} values={box?.outer} lang={lang} />
        <label>{t('Вес пустой упаковки, г', 'Empty package weight, g')} <input name={key + '.tare_g'} type="number" min={0} required max={100_000_000} defaultValue={box?.tare_g} /></label>
        <label>{t('Предельный вес с товаром, г', 'Maximum packed weight, g')} <input name={key + '.max_gross_g'} type="number" min={1} required max={100_000_000} defaultValue={box?.max_gross_g} /></label>
      </fieldset>
      {boxes.length > 1 && <button type="button" onClick={() => setBoxes(rows => rows.filter(row => row.key !== key))}>
        {t('Удалить упаковку', 'Remove package')}
      </button>}
    </fieldset>)}
    <button type="button" disabled={busy || stale || boxes.length >= 20} onClick={() => {
      const key = nextBox.current++;
      setBoxes(rows => [...rows, { key }]);
    }}>{t('Добавить упаковку', 'Add package')}</button>
    <p><button className="profile-primary" disabled={busy || stale}>{t('Сохранить упаковку', 'Save packaging')}</button></p>
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </form>;
}

export function OfferMetricsEditor({ offer, endpoint, lang, initial }: {
  offer: string; endpoint: string; lang: SellerLanguage; initial?: Metrics;
}) {
  const t = (ru: string, en: string) => lang === 'ru' ? ru : en;
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(initial);
  const [notice, setNotice] = useState<Notice>();
  const sending = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const fields = new FormData(event.currentTarget);
    const metrics = projectMetrics({ ...measureForm(fields, ''), weight_g: Number(fields.get('weight_g')) });
    if (!metrics) { setNotice({ text: adapterMessage(422, lang), error: true }); return; }
    sending.current = true;
    setBusy(true);
    try {
      setCurrent(await adapterPost(endpoint, { offer_id: offer, ...metrics }));
      setNotice({ text: t('Вес и габариты сохранены.', 'Weight and dimensions saved.') });
    } catch (error) {
      setNotice({ text: adapterMessage(error, lang), error: true });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <details>
    <summary>{t('Вес и габариты для доставки', 'Shipping weight and dimensions')}</summary>
    <form className="provider-profile offer-metrics-form" method="post" onSubmit={save}>
      <fieldset disabled={busy} className="profile-group profile-fields">
        <legend>{t('Размер и вес товара без упаковки', 'Unpacked item measurements')}</legend>
        {!current && <p>{t('Сохранение заменит все четыре значения для этого варианта.', 'Saving replaces all four measurements for this variant.')}</p>}
        <MeasureFields prefix="" values={current} lang={lang} />
        <label>{t('Вес, г', 'Weight, g')} <input name="weight_g" type="number" min={1} max={100_000_000} required defaultValue={current?.weight_g} /></label>
      </fieldset>
      <button className="profile-primary" disabled={busy} aria-label={t('Сохранить вес и габариты', 'Save weight and dimensions')}>
        <span className="offer-metrics-save-full" aria-hidden="true">{t('Сохранить вес и габариты', 'Save weight and dimensions')}</span>
        <span className="offer-metrics-save-short" aria-hidden="true">{t('Сохранить', 'Save')}</span>
      </button>
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
    </form>
  </details>;
}
