'use client';

import { useState, type CSSProperties } from 'react';
import { appearanceCopy } from '../../../appearance-copy';
import type { Appearance, StorefrontLayout } from '../../../appearance-data';
import type { AppearanceLocale } from '../../../storefront-catalog';

export function AppearancePreview({ settings, mediaOrigin, locale, layout, shopName }: {
  settings: Appearance; mediaOrigin: string | null; locale: AppearanceLocale; layout: StorefrontLayout; shopName: string;
}) {
  const [mobile, setMobile] = useState(false);
  const copy = appearanceCopy[locale];
  const style = {
    '--appearance-accent': /^#[0-9a-f]{6}$/i.test(settings.accent) ? settings.accent : '#2563eb',
    '--appearance-surface': settings.theme === 'soft' ? '#f4f7fb' : '#fff',
  } as CSSProperties;
  return <>
    <div className="appearance-preview-modes" role="group" aria-label={copy.previewSize}>
      <button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)}>{copy.desktop}</button>
      <button type="button" aria-pressed={mobile} onClick={() => setMobile(true)}>{copy.mobile}</button>
    </div>
    <div className={`appearance-preview${mobile ? ' appearance-preview-mobile' : ''}`}
      data-layout={layout} style={style} role="group" aria-label={copy.storefrontPreview}>
      <div className="appearance-preview-header">
        {mediaOrigin && settings.logo_url && <img src={mediaOrigin + settings.logo_url} alt="" />}
        <strong>{settings.brand || shopName}</strong>
        {settings.navigation.map(link => <span key={link.target}>{link.label}</span>)}
      </div>
      <div className="appearance-preview-banner">
        <div>
          {settings.headline && <strong>{settings.headline}</strong>}
          {settings.description && <p>{settings.description}</p>}
        </div>
        {mediaOrigin && settings.cover_url && <img src={mediaOrigin + settings.cover_url} alt="" />}
      </div>
      <div className="appearance-preview-catalog">
        <p>{copy.sampleCatalog}</p>
        <div aria-hidden="true"><span /><span /><span /></div>
      </div>
    </div>
  </>;
}
