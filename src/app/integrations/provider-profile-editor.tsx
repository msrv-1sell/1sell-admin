'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { integrationCopy } from './copy';
import { profileCopy } from './provider-profile-copy';
import { CdekFields, settingsFromForm, YooFields } from './provider-profile-fields';
import { profileLimits, readProfileChange, type ProfileReply, type ProviderProfile } from './provider-profile';
import type { IntegrationLocale } from './registry';

function clearCredentials(form: HTMLFormElement | null) {
  form?.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input => { input.value = ''; });
}

export function ProviderProfileEditor({ initial, endpoint, locale, canReadCatalog }: {
  initial: ProviderProfile; endpoint: string; locale: IntegrationLocale; canReadCatalog: boolean;
}) {
  const copy = profileCopy[locale];
  const common = integrationCopy[locale];
  const [profile, setProfile] = useState<ProviderProfile | null>(initial);
  const [revision, setRevision] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const form = useRef<HTMLFormElement>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    function clear() { clearCredentials(form.current); }
    window.addEventListener('pagehide', clear);
    return () => {
      clear();
      running.current?.abort();
      window.removeEventListener('pagehide', clear);
    };
  }, []);

  function showError(status: number) {
    if (status === 401 || status === 403 || status === 404) {
      setProfile(null);
      setConfirm(false);
    }
    if (status === 409) {
      setStale(true);
      setConfirm(false);
    }
    setNotice({ error: true, text: status === 401 ? common.signedOut : status === 403 ? common.denied
      : status === 404 ? copy.unsupported : status === 409 ? copy.conflict : status === 422 ? copy.invalid
        : status === 413 ? copy.size : status === 429 ? copy.busy : common.serviceError });
  }

  async function send(operation: 'save' | 'check_new' | 'check_saved' | 'disable' | 'reload', data?: FormData,
    credentials?: Record<string, string>) {
    if (running.current || (operation !== 'reload' && (!profile?.can_manage || stale))) return;
    clearCredentials(form.current);
    let body: string | undefined;
    if (operation !== 'reload' && profile) {
      const base = { operation, expected_version: profile.version };
      const change = data ? readProfileChange(profile.provider, {
        ...base, settings: settingsFromForm(profile.provider, data), credentials,
      }) : base;
      if (!change) { showError(422); return; }
      body = JSON.stringify(change);
    }
    const request = new AbortController();
    running.current = request;
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal: request.signal,
        ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'seller-cabinet' }, body } : {}),
      });
      if (!response.ok) {
        if (response.status === 502 && (operation === 'save' || operation === 'disable')) setStale(true);
        showError(response.status);
        return;
      }
      const result: ProfileReply = await response.json();
      setProfile(result.profile);
      if (operation === 'save' || operation === 'disable' || operation === 'reload') {
        setRevision(value => value + 1);
        setStale(false);
        setConfirm(false);
      }
      if (result.check) {
        const status = result.check.status;
        setNotice({ text: copy.checkResults[status], error: status === 'rejected' || status === 'unavailable' });
      } else if (operation === 'save' || operation === 'disable') {
        setNotice({ text: operation === 'save' ? copy.saveDone : copy.disabled });
      }
    } catch {
      if (!request.signal.aborted) {
        if (operation === 'save' || operation === 'disable') setStale(true);
        showError(502);
      }
    } finally {
      running.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const operation = button instanceof HTMLButtonElement && button.value === 'check_new' ? 'check_new' : 'save';
    // Password inputs have no name, so native form submission cannot include credentials.
    const credentials = Object.fromEntries(Array.from(event.currentTarget.querySelectorAll<HTMLInputElement>('input[data-credential]'),
      input => [input.dataset.credential!, input.value]));
    void send(operation, new FormData(event.currentTarget), credentials);
  }

  const editable = Boolean(profile?.can_manage) && !stale;
  return <section className="provider-profile" aria-labelledby="provider-profile-heading" aria-busy={busy}>
    <h2 id="provider-profile-heading">{copy.testProfile}</h2>
    {profile && <>
      <div className="profile-summary">
        <p className="profile-status" data-state={profile.status}>{common.checkoutStatuses[profile.status]}</p>
        <p className="profile-source">{copy.sources[profile.source]}</p>
      </div>
      {!profile.can_manage && <p>{copy.unavailable}</p>}
      {(profile.settings || profile.can_manage) && <form method="post" action={endpoint} autoComplete="off" ref={form} onSubmit={submit}>
        <fieldset className="profile-group" key={revision} disabled={busy || !editable}>
          {profile.provider === 'yookassa' ? <YooFields settings={profile.settings} copy={copy} />
            : <CdekFields settings={profile.settings} copy={copy} endpoint={endpoint} canReadCatalog={canReadCatalog} editable={editable} />}
          {profile.can_manage && <fieldset className="profile-group profile-credentials">
            <legend>{copy.credentials}</legend>
            <p>{copy.credentialsHint}</p>
            {profile.provider === 'yookassa' ? <label>{copy.secretKey}<input type="password" data-credential="secret_key"
              autoComplete="new-password" maxLength={profileLimits.credential} required /></label> : <div className="profile-fields">
              <label>{copy.clientId}<input type="password" data-credential="client_id" autoComplete="new-password" maxLength={profileLimits.credential} required /></label>
              <label>{copy.clientSecret}<input type="password" data-credential="client_secret" autoComplete="new-password" maxLength={profileLimits.credential} required /></label>
            </div>}
          </fieldset>}
          {profile.can_manage && <div className="profile-actions">
            <button className="profile-primary" type="submit" value="save">
              {profile.source === 'none' || profile.status === 'disabled' ? copy.save : copy.replace}
            </button>
            <button type="submit" value="check_new">{copy.checkNew}</button>
          </div>}
        </fieldset>
      </form>}
      {profile.can_manage && profile.source !== 'none' && profile.status !== 'disabled' && <div className="profile-actions">
        <button type="button" disabled={busy || !editable} onClick={() => void send('check_saved')}>{copy.checkSaved}</button>
        <button className="profile-danger" type="button" disabled={busy || !editable || confirm}
          onClick={() => { clearCredentials(form.current); setConfirm(true); }}>
          {copy.disable}
        </button>
      </div>}
      {confirm && <div className="profile-confirmation">
        <p>{copy.disableHint}</p>
        <div className="profile-actions">
          <button className="profile-danger profile-danger-confirm" type="button" disabled={busy || !editable}
            onClick={() => void send('disable')}>{copy.confirmDisable}</button>
          <button type="button" disabled={busy} onClick={() => setConfirm(false)}>{copy.cancel}</button>
        </div>
      </div>}
    </>}
    {(stale || !profile) && <button type="button" disabled={busy} onClick={() => void send('reload')}>{copy.reload}</button>}
    {busy && <p role="status">{copy.loading}</p>}
    {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}
