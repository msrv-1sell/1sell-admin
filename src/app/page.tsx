import { FiscalRefundRecoveryCleanup } from './fiscal-refund-recovery-cleanup';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { ActionForm } from './action-form';
import { acceptInvitation, createShop, emailCode, login, loginForEnrollment, logout, registerSeller, requestShopCode } from './actions';
import { accessCookie, core, failure, seller, sellerOnboarding, shopHref, type Shop } from './core';
import { SellerLegalLinks } from './seller-legal-links';
import { isOnPremInstallation } from './installation-mode';
import { RequiredShopForm } from './required-shop-form';
import { SellerServiceRights } from './seller-service-rights';
import { sellerLanguage, sellerLanguagePath, sellerText } from './seller-language';
import { matchesSellerNotices, readSellerOnboardingLegal, sellerLegalPolicy } from './seller-onboarding-legal';

export default async function HomePage({ searchParams }: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const language = sellerLanguage((await searchParams).lang);
  const t = sellerText(language);
  const token = (await cookies()).get(accessCookie)?.value;
  let shops: Shop[] | undefined;
  let mode: string | undefined;
  let error: string | undefined;
  const selfService = isOnPremInstallation() ? null : core<{ domain: string | null }>(sellerOnboarding).catch(() => null);
  try {
    if (token) shops = await core<Shop[]>(seller, { token });
    else mode = (await core<{ auth_mode: string }>('/meta/auth-config')).auth_mode;
  } catch (reason) {
    error = failure(reason, language);
  }
  const domain = (await selfService)?.domain;
  const policy = sellerLegalPolicy();
  const legal = token && shops && domain && policy.mode === 'required' && policy.allowed
    ? await readSellerOnboardingLegal(token) : undefined;
  const manifest = legal?.manifest;
  const receipt = legal?.receipt;

  return (
    <main key={language} className="seller-entry" lang={language}>
      {!token && <FiscalRefundRecoveryCleanup scope={null} />}
      <header className="seller-entry-header">
        <h1>{t('Кабинет продавца 1sell', '1sell seller dashboard')}</h1>
        <nav className="seller-entry-languages" aria-label={t('Язык интерфейса', 'Interface language')}>
          <Link href="/?lang=ru" hrefLang="ru" lang="ru" aria-current={language === 'ru' ? 'page' : undefined}>Русский</Link>
          <Link href="/?lang=en" hrefLang="en" lang="en" aria-current={language === 'en' ? 'page' : undefined}>English</Link>
        </nav>
      </header>
      <SellerLegalLinks language={language} />
      {error && <p role="alert">{error}</p>}
      {!token && !policy.allowed && <p role="status">
        {policy.mode === 'required' ? t('Новая регистрация недоступна до настройки документов сервиса.', 'New registrations are unavailable until the service documents are configured.') :
          t('Регистрация и получение нового кода недоступны до настройки документов сервиса.', 'Registration and requesting a new code are unavailable until the service documents are configured.')}
      </p>}
      {token && <form action={logout}>
        <input type="hidden" name="display_language" value={language} />
        <button type="submit">{t('Выйти', 'Sign out')}</button>
      </form>}
      {shops && <>
        <Link href={sellerLanguagePath('/me', language)} prefetch={false}>{t('Мой профиль', 'My profile')}</Link>
        <h2>{t('Ваши магазины', 'Your shops')}</h2>
        {shops.length ? <ul>{shops.map(({ tenant_id, name, role }) => (
          <li key={tenant_id}><Link href={sellerLanguagePath(shopHref(tenant_id), language)}>{name}</Link> · {role === 'owner' ? t('Владелец', 'Owner') : t('Сотрудник', 'Staff')}</li>
        ))}</ul> : <p>{t('У вашей учётной записи пока нет доступа к магазинам.', 'Your account does not have access to any shops yet.')}</p>}
        {domain && <section aria-labelledby="create-shop">
          <h2 id="create-shop">{t('Создать магазин', 'Create a shop')}</h2>
          <p>{t('Один магазин на тарифе Free на учётную запись.', 'Each account can create one shop on the Free plan.')}</p>
          {policy.mode === 'pilot' ? <>
          <ActionForm language={language} action={requestShopCode} submit={t('Получить код для создания магазина', 'Request a shop creation code')}>{null}</ActionForm>
          <ActionForm language={language} action={createShop} submit={t('Создать магазин', 'Create shop')}>
            <label>{t('Название магазина', 'Shop name')} <input name="name" required maxLength={120} /></label>
            <label>{t('Имя поддомена', 'Subdomain')} .{domain} <input name="slug" required minLength={3} maxLength={63}
              pattern={'[a-z0-9][a-z0-9\\-]{1,61}[a-z0-9]'} autoCapitalize="none" /></label>
            <label>{t('Код для создания магазина', 'Shop creation code')} <input name="code" required inputMode="numeric" pattern="[0-9]{4}"
              autoComplete="one-time-code" /></label>
          </ActionForm>
          </> : receipt && shops.some(shop => shop.tenant_id === receipt.tenant_id && shop.role === 'owner') ?
            <p><Link href={sellerLanguagePath(shopHref(receipt.tenant_id) + '/legal-receipt', language)} prefetch={false}>{t('Квитанция подключения магазина', 'Shop onboarding receipt')}</Link></p> :
            <RequiredShopForm key={language} language={language} manifest={manifest && manifest.hostname === `${manifest.slug}.${domain}` &&
              matchesSellerNotices(manifest, policy.notices) ? manifest : undefined} />}
        </section>}
        <h2>{t('Принять приглашение', 'Accept an invitation')}</h2>
        <ActionForm language={language} action={acceptInvitation} submit={t('Принять', 'Accept invitation')}>
          <label>{t('Идентификатор магазина', 'Shop ID')} <input name="tenant" required maxLength={128} /></label>
          <label>{t('Токен приглашения', 'Invitation token')} <input type="password" name="invitation" required minLength={43} maxLength={43} autoComplete="off" /></label>
        </ActionForm>
      </>}
      {token && shops && policy.mode === 'required' && <SellerServiceRights language={language} />}
      {(mode === 'otp' || mode === 'otp+password') && <>
        <h2>{t('Вход по коду из письма', 'Sign in with an email code')}</h2>
        {(policy.allowed || policy.mode === 'required') && <ActionForm language={language} action={emailCode.bind(null, 'send')}
          submit={policy.mode === 'required' ? t('Запросить код для входа', 'Request a sign-in code') : t('Запросить код', 'Request code')}>
          <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
        </ActionForm>}
        <ActionForm language={language} action={login} submit={t('Войти по коду', 'Sign in with a code')}>
          <input type="hidden" name="mode" value="otp" />
          <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
          <label>{t('Код', 'Code')} <input name="credential" inputMode="numeric" pattern="[0-9]{4}" autoComplete="one-time-code" required /></label>
        </ActionForm>
        {policy.mode === 'pilot' && <details>
          <summary>{t('Подтвердить почту для приглашения', 'Confirm your email for an invitation')}</summary>
          <ActionForm language={language} action={emailCode.bind(null, 'confirm')} submit={t('Подтвердить почту', 'Confirm email')}>
            <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
            <label>{t('Код из письма', 'Code from your email')} <input name="code" inputMode="numeric" pattern="[0-9]{4}" required /></label>
          </ActionForm>
        </details>}
        {policy.mode === 'required' && policy.allowed && <details>
          <summary>{t('Регистрация и первый вход по коду', 'Registration and first sign-in by code')}</summary>
          <p>{t('Если вы открываете первый магазин или получили приглашение, запросите код в этом разделе.', 'Request a code here if you are opening your first shop or accepting an invitation.')}</p>
          <ActionForm language={language} action={emailCode.bind(null, 'enroll')} submit={t('Запросить код для первого входа', 'Request a first sign-in code')}>
            <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
          </ActionForm>
          <ActionForm language={language} action={loginForEnrollment} submit={t('Продолжить первый вход', 'Continue first sign-in')}>
            <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
            <label>{t('Код для первого входа', 'First sign-in code')} <input name="credential" inputMode="numeric" pattern="[0-9]{4}"
              autoComplete="one-time-code" required /></label>
          </ActionForm>
        </details>}
      </>}
      {(mode === 'password' || mode === 'otp+password') && <>
        <h2>{t('Вход по паролю', 'Sign in with a password')}</h2>
        <ActionForm language={language} action={login} submit={t('Войти по паролю', 'Sign in with password')}>
          <input type="hidden" name="mode" value="password" />
          <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required /></label>
          <label>{t('Пароль', 'Password')} <input type="password" name="credential" autoComplete="current-password" required /></label>
        </ActionForm>
        {domain && policy.allowed && <details>
          <summary>{t('Зарегистрироваться', 'Register')}</summary>
          <ActionForm language={language} action={registerSeller} submit={t('Создать учётную запись', 'Create an account')}>
            <label>{t('Почта', 'Email')} <input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
            <label>{t('Пароль', 'Password')} <input type="password" name="password" autoComplete="new-password" required minLength={8} maxLength={1024} /></label>
          </ActionForm>
        </details>}
      </>}
    </main>
  );
}
