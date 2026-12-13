import Link from 'next/link';
import { ActionForm } from '../../../action-form';
import { changeAppearance } from '../../../actions';
import type { AgentSettings } from '../../../agent-panel-data';
import { defaultAppearance, navigationTargets, type AppearanceEditor, type NavigationTarget } from '../../../appearance-data';
import { core, failure, sellerToken, shopApi, shopHref } from '../../../core';
import { AppearancePreview } from './preview';

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });

export default async function AppearancePage({ params }: { params: Promise<{ tenant: string }> }) {
  const { tenant } = await params;
  const shop = shopApi(tenant);
  const editor = await sellerToken().then(async token => {
    const state = await core<AppearanceEditor>(`${shop}/appearance`, { token });
    const assistant = await core<AgentSettings>(`${shop}/assistant`, { token }).catch(() => undefined);
    return { state, canSuggest: assistant?.can_suggest_appearance };
  }).catch(error => ({ error: failure(error) }));
  const href = shopHref(tenant);
  if ('error' in editor) return <main>
    <nav><Link href={href}>К магазину</Link></nav>
    <h1>Оформление витрины</h1>
    <p role="alert">{editor.error}</p>
  </main>;

  const { state, canSuggest } = editor;
  const current = state.draft ?? state.published ?? defaultAppearance;
  const draftVersion = <input type="hidden" name="draft_version" value={state.draft_version ?? ''} readOnly />;
  const publishedVersion = <input type="hidden" name="published_version" value={state.published_version ?? ''} readOnly />;

  return <main>
    <nav><Link href={href}>К магазину</Link><Link href={`${href}#seller-assistant`}>Доступ ИИ</Link></nav>
    <h1>Оформление витрины</h1>
    <section>
      <h2>Настройки оформления</h2>
      <p>Сначала сохраните черновик. В предпросмотре показывается сохранённая версия.</p>
      <ActionForm action={changeAppearance.bind(null, tenant, 'draft')} submit="Сохранить черновик">
        <div key={state.draft_version ?? 'initial'}>
          {draftVersion}
          <label>Тема <select name="theme" defaultValue={current.theme}>
            <option value="classic">Классическая</option><option value="soft">Мягкая</option>
          </select></label>
          <label>Акцентный цвет <input name="accent" type="color" defaultValue={current.accent} /></label>
          <label>Название магазина <input name="brand" maxLength={100} defaultValue={current.brand ?? ''} /></label>
          <label>Заголовок на главной <input name="headline" maxLength={100} defaultValue={current.headline ?? ''} /></label>
          <label>Описание на главной <textarea name="description" rows={3} maxLength={320} defaultValue={current.description ?? ''} /></label>
          <fieldset>
            <legend>Меню витрины</legend>
            <p>Заполните подпись, чтобы добавить ссылку.</p>
            {(Object.keys(navigationTargets) as NavigationTarget[]).map(target => <label key={target}>
              {navigationTargets[target]} <input name={`navigation_${target}`} maxLength={32}
                defaultValue={current.navigation.find(link => link.target === target)?.label ?? ''} />
            </label>)}
          </fieldset>
          <input type="hidden" name="logo_url" value={current.logo_url ?? ''} readOnly />
          <input type="hidden" name="cover_url" value={current.cover_url ?? ''} readOnly />
          {current.logo_url && <label><input name="remove_logo" type="checkbox" /> Убрать логотип</label>}
          {current.cover_url && <label><input name="remove_cover" type="checkbox" /> Убрать обложку</label>}
        </div>
      </ActionForm>
      <div className="appearance-uploads">
        {([['logo_url', 'Логотип'], ['cover_url', 'Обложка']] as const).map(([kind, label]) =>
          <ActionForm action={changeAppearance.bind(null, tenant, 'image')} submit={kind === 'logo_url' ? 'Загрузить логотип' : 'Загрузить обложку'} key={kind}>
            {draftVersion}
            <input type="hidden" name="kind" value={kind} readOnly />
            <label>{label} <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
          </ActionForm>)}
      </div>
    </section>
    {canSuggest && <section>
      <h2>Предложение помощника</h2>
      <ActionForm action={changeAppearance.bind(null, tenant, 'suggest')} submit="Сохранить предложение в черновик">
        {draftVersion}
        <label>Что изменить <input name="description_for_ai" minLength={2} maxLength={240} required
          placeholder="Например, сделай фон мягче и предложи короткий заголовок" /></label>
      </ActionForm>
    </section>}
    <section>
      <h2>{state.draft ? 'Предпросмотр черновика' : 'Предпросмотр текущего оформления'}</h2>
      <AppearancePreview settings={current} mediaOrigin={state.media_origin} />
    </section>
    <section>
      <h2>Публикация</h2>
      <p>{state.published_version ? 'На витрине действует опубликованная версия.' : 'На витрине действует стандартное оформление.'}</p>
      {state.draft && <ActionForm action={changeAppearance.bind(null, tenant, 'publish')} submit="Опубликовать черновик">
        <div key={`${state.draft_version}:${state.published_version}`}>
          {draftVersion}{publishedVersion}
          <label><input name="confirmed" type="checkbox" required /> Я проверил эту версию в предпросмотре</label>
        </div>
      </ActionForm>}
      {state.published_version && <details>
        <summary>Вернуть оформление</summary>
        <ActionForm action={changeAppearance.bind(null, tenant, 'restore')} submit="Восстановить оформление">
          <div key={state.published_version}>
            {publishedVersion}
            <label>Какую версию вернуть <select name="target_version" defaultValue="" required>
              <option value="" disabled>Выберите версию</option>
              <option value="default">Стандартное оформление</option>
              {state.history.filter(item => item.version !== state.published_version).map(item =>
                <option key={item.version} value={item.version}>{date.format(new Date(item.published_at))} UTC · {item.version.slice(0, 8)}</option>)}
            </select></label>
            <label><input name="confirmed" type="checkbox" required /> Заменить текущее оформление витрины</label>
          </div>
        </ActionForm>
      </details>}
    </section>
  </main>;
}
