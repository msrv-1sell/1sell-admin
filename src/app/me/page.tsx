import Link from 'next/link';
import { logout } from '../actions';
import { core, CoreError, failure, sellerToken } from '../core';
import { sellerLanguage, sellerLanguagePath, sellerText } from '../seller-language';

type Profile = { email: string; is_confirmed?: boolean };

export default async function ProfilePage({ searchParams }: {
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const language = sellerLanguage((await searchParams).lang);
  const t = sellerText(language);
  const home = sellerLanguagePath('/', language);
  let hasSession = false;
  let profile: Profile | undefined;
  let error: string | undefined;
  let expired = false;
  try {
    const token = await sellerToken();
    hasSession = true;
    const account = await core<Profile>('/auth/me', { token });
    if (typeof account?.email !== 'string' || !account.email.trim()) throw new CoreError(502);
    profile = account;
  } catch (reason) {
    expired = hasSession && reason instanceof CoreError && reason.status === 401;
    error = !hasSession ? t('Войдите, чтобы открыть профиль.', 'Sign in to view your profile.')
      : expired ? t('Срок действия сеанса истёк.', 'Your session has expired.') : failure(reason, language);
  }

  return <main className="seller-entry" lang={language}>
    <header className="seller-entry-header">
      <h1>{t('Мой профиль', 'My profile')}</h1>
      <nav className="seller-entry-languages" aria-label={t('Язык интерфейса', 'Interface language')}>
        {(['ru', 'en'] as const).map(lang => <Link key={lang} href={'/me?lang=' + lang} prefetch={false}
          hrefLang={lang} lang={lang} aria-current={language === lang ? 'page' : undefined}>
          {lang === 'ru' ? 'Русский' : 'English'}
        </Link>)}
      </nav>
    </header>
    {profile && <section>
      <h2>{t('Электронная почта', 'Email address')}</h2>
      <p className="profile-email">{profile.email}</p>
      <p>{profile.is_confirmed === true ? t('Почта подтверждена', 'Email verified')
        : profile.is_confirmed === false ? t('Почта не подтверждена', 'Email not verified')
        : t('Нет данных о подтверждении почты', 'Email verification status unavailable')}</p>
    </section>}
    {error && <p role="alert">{error}</p>}
    <nav aria-label={t('Учётная запись', 'Account')}>
      {!expired && <Link href={home} prefetch={false}>
        {hasSession ? t('Мои магазины', 'My shops') : t('Войти', 'Sign in')}
      </Link>}
      {hasSession && <form action={logout}>
        <input type="hidden" name="display_language" value={language} />
        <button type="submit">{expired ? t('Войти снова', 'Sign in again') : t('Выйти', 'Sign out')}</button>
      </form>}
    </nav>
  </main>;
}
