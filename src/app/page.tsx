import Link from 'next/link';
import { cookies } from 'next/headers';
import { ActionForm } from './action-form';
import { acceptInvitation, createShop, emailCode, login, loginForEnrollment, logout, registerSeller, requestShopCode } from './actions';
import { accessCookie, core, failure, seller, sellerOnboarding, shopHref, type Shop } from './core';
import { SellerLegalLinks } from './seller-legal-links';
import { isOnPremInstallation } from './installation-mode';
import { RequiredShopForm } from './required-shop-form';
import { SellerServiceRights } from './seller-service-rights';
import { matchesSellerNotices, readSellerOnboardingLegal, sellerLegalPolicy } from './seller-onboarding-legal';

export default async function HomePage() {
  const token = (await cookies()).get(accessCookie)?.value;
  let shops: Shop[] | undefined;
  let mode: string | undefined;
  let error: string | undefined;
  const selfService = isOnPremInstallation() ? null : core<{ domain: string | null }>(sellerOnboarding).catch(() => null);
  try {
    if (token) shops = await core<Shop[]>(seller, { token });
    else mode = (await core<{ auth_mode: string }>('/meta/auth-config')).auth_mode;
  } catch (reason) {
    error = failure(reason);
  }
  const domain = (await selfService)?.domain;
  const policy = sellerLegalPolicy();
  const legal = token && shops && domain && policy.mode === 'required' && policy.allowed
    ? await readSellerOnboardingLegal(token) : undefined;
  const manifest = legal?.manifest;
  const receipt = legal?.receipt;

  return (
    <main>
      <h1>Кабинет продавца 1sell</h1>
      <SellerLegalLinks />
      {error && <p role="alert">{error}</p>}
      {!token && !policy.allowed && <p role="status">
        {policy.mode === 'required' ? 'Новая регистрация недоступна до настройки документов сервиса.' :
          'Регистрация и получение нового кода недоступны до настройки документов сервиса.'}
      </p>}
      {token && <form action={logout}><button>Выйти</button></form>}
      {shops && <>
        <h2>Ваши магазины</h2>
        {shops.length ? <ul>{shops.map(({ tenant_id, name, role }) => (
          <li key={tenant_id}><Link href={shopHref(tenant_id)}>{name}</Link> · {role === 'owner' ? 'Владелец' : 'Сотрудник'}</li>
        ))}</ul> : <p>У вашей учётной записи пока нет доступа к магазинам.</p>}
        {domain && <section aria-labelledby="create-shop">
          <h2 id="create-shop">Создать магазин</h2>
          <p>Один магазин на тарифе Free на учётную запись.</p>
          {policy.mode === 'pilot' ? <>
          <ActionForm action={requestShopCode} submit="Получить код для создания магазина">{null}</ActionForm>
          <ActionForm action={createShop} submit="Создать магазин">
            <label>Название магазина <input name="name" required maxLength={120} /></label>
            <label>Имя поддомена .{domain} <input name="slug" required minLength={3} maxLength={63}
              pattern={'[a-z0-9][a-z0-9\\-]{1,61}[a-z0-9]'} autoCapitalize="none" /></label>
            <label>Код для создания магазина <input name="code" required inputMode="numeric" pattern="[0-9]{4}"
              autoComplete="one-time-code" /></label>
          </ActionForm>
          </> : receipt && shops.some(shop => shop.tenant_id === receipt.tenant_id && shop.role === 'owner') ?
            <p><Link href={shopHref(receipt.tenant_id) + '/legal-receipt'} prefetch={false}>Квитанция подключения магазина</Link></p> :
            <RequiredShopForm manifest={manifest && manifest.hostname === `${manifest.slug}.${domain}` &&
              matchesSellerNotices(manifest, policy.notices) ? manifest : undefined} />}
        </section>}
        <h2>Принять приглашение</h2>
        <ActionForm action={acceptInvitation} submit="Принять">
          <label>Идентификатор магазина <input name="tenant" required maxLength={128} /></label>
          <label>Токен приглашения <input type="password" name="invitation" required minLength={43} maxLength={43} autoComplete="off" /></label>
        </ActionForm>
      </>}
      {token && shops && policy.mode === 'required' && <SellerServiceRights />}
      {(mode === 'otp' || mode === 'otp+password') && <>
        <h2>Вход по коду из письма</h2>
        {(policy.allowed || policy.mode === 'required') && <ActionForm action={emailCode.bind(null, 'send')}
          submit={policy.mode === 'required' ? 'Запросить код для входа' : 'Запросить код'}>
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
        </ActionForm>}
        <ActionForm action={login} submit="Войти по коду">
          <input type="hidden" name="mode" value="otp" />
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
          <label>Код <input name="credential" inputMode="numeric" pattern="[0-9]{4}" autoComplete="one-time-code" required /></label>
        </ActionForm>
        {policy.mode === 'pilot' && <details>
          <summary>Подтвердить почту для приглашения</summary>
          <ActionForm action={emailCode.bind(null, 'confirm')} submit="Подтвердить почту">
            <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
            <label>Код из письма <input name="code" inputMode="numeric" pattern="[0-9]{4}" required /></label>
          </ActionForm>
        </details>}
        {policy.mode === 'required' && policy.allowed && <details>
          <summary>Регистрация и первый вход по коду</summary>
          <p>Если вы открываете первый магазин или получили приглашение, запросите код в этом разделе.</p>
          <ActionForm action={emailCode.bind(null, 'enroll')} submit="Запросить код для первого входа">
            <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
          </ActionForm>
          <ActionForm action={loginForEnrollment} submit="Продолжить первый вход">
            <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
            <label>Код для первого входа <input name="credential" inputMode="numeric" pattern="[0-9]{4}"
              autoComplete="one-time-code" required /></label>
          </ActionForm>
        </details>}
      </>}
      {(mode === 'password' || mode === 'otp+password') && <>
        <h2>Вход по паролю</h2>
        <ActionForm action={login} submit="Войти по паролю">
          <input type="hidden" name="mode" value="password" />
          <label>Почта <input type="email" name="email" autoComplete="email" required /></label>
          <label>Пароль <input type="password" name="credential" autoComplete="current-password" required /></label>
        </ActionForm>
        {domain && policy.allowed && <details>
          <summary>Зарегистрироваться</summary>
          <ActionForm action={registerSeller} submit="Создать учётную запись">
            <label>Почта <input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
            <label>Пароль <input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={1024} /></label>
          </ActionForm>
        </details>}
      </>}
    </main>
  );
}
