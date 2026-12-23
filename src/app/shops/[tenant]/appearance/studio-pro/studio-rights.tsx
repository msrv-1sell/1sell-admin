'use client';

import { useEffect, useState } from 'react';
import type { SellerLanguage } from '../../../../seller-language';
import { studioProCopy } from '../../../../studio-pro-copy';
import { shownStudioStatus, type StudioLicense } from '../../../../studio-pro-data';

export function StudioRights({ locale, license, publishedRelease, latestRelease, latestLicense, observedAt, onPrem }: {
  locale: SellerLanguage; license: StudioLicense | null; publishedRelease: string | null;
  latestRelease: string | null; latestLicense: StudioLicense | null; observedAt: number; onPrem: boolean;
}) {
  const [now, setNow] = useState(observedAt);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const next = [license?.access_ends_at, license?.display_until, license?.updates_until, license?.confirmation_expires_at,
      latestLicense?.access_ends_at, latestLicense?.confirmation_expires_at]
      .flatMap(value => value && Date.parse(value) > now ? [Date.parse(value)] : [])
      .sort((left, right) => left - right)[0];
    const timer = next ? window.setTimeout(update, Math.min(2_147_483_647, Math.max(0, next - Date.now()))) : undefined;
    window.addEventListener('focus', update);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', update);
    };
  }, [license, latestLicense, now]);

  const copy = studioProCopy[locale];
  const status = shownStudioStatus(license, now);
  const note = { confirmed: copy.eligible, publish_only: copy.awaitingDisplay, display_grace: copy.grace, cached_display: copy.cached,
    unavailable: copy.unavailable, revoked: copy.revoked, expired: copy.expired }[status];
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const updates = license?.updates_until;
  const shownRelease = publishedRelease ?? license?.version;
  const latestStatus = shownStudioStatus(latestLicense, now);
  const latestAvailable = latestStatus === 'confirmed' || latestStatus === 'publish_only';
  return <section className="studio-admin-section" aria-labelledby="studio-rights">
    <h2 id="studio-rights">{copy.access}</h2>
    <p className="studio-admin-notice" role="status">{note}</p>
    <dl className="studio-license">
      {shownRelease && <><dt>{publishedRelease ? copy.installedVersion : copy.updatedVersion}</dt><dd>{shownRelease}</dd></>}
      {license && status !== 'unavailable' && <>
        {license.source === 'continuity' && <dd className="studio-license-perpetual">{copy.continuity}</dd>}
        {(status === 'confirmed' || status === 'publish_only') && license.kind === 'perpetual' && <dd className="studio-license-perpetual">{copy.perpetual}</dd>}
        {(status === 'confirmed' || status === 'publish_only') && license.access_ends_at && <><dt>{copy.showUntil}</dt>
          <dd><time dateTime={license.access_ends_at}>{date.format(new Date(license.access_ends_at))} UTC</time></dd></>}
        {license.kind === 'term' && license.display_until && license.access_ends_at &&
          Date.parse(license.display_until) > Date.parse(license.access_ends_at) &&
          (status === 'confirmed' || status === 'publish_only' || status === 'display_grace') && <>
            <dt>{copy.graceUntil}</dt><dd><time dateTime={license.display_until}>
              {date.format(new Date(license.display_until))} UTC
            </time></dd>
          </>}
        {updates && (status === 'confirmed' || status === 'publish_only' || status === 'display_grace') && <>
          <dt>{copy.updatesUntil}</dt>
          <dd><time dateTime={updates}>{date.format(new Date(updates))} UTC</time>
            {Date.parse(updates) <= now && <span className="studio-license-note">{copy.updatesEnded}</span>}</dd>
        </>}
      </>}
      {latestRelease && latestRelease !== shownRelease && <>
        <dt>{copy.latestVersion}</dt><dd>{latestRelease}</dd>
        <dd className="studio-license-perpetual">{latestAvailable ? copy.latestAvailable : copy.latestUnavailable}</dd>
      </>}
    </dl>
    {onPrem && status === 'unavailable' && <p>{copy.ownServer}</p>}
  </section>;
}
