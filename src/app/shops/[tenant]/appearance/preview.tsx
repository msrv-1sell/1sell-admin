'use client';

import { useState, type CSSProperties } from 'react';
import type { Appearance } from '../../../appearance-data';

export function AppearancePreview({ settings, mediaOrigin }: { settings: Appearance; mediaOrigin: string | null }) {
  const [mobile, setMobile] = useState(false);
  const style = {
    '--appearance-accent': settings.accent,
    '--appearance-surface': settings.theme === 'soft' ? '#f4f7fb' : '#fff',
  } as CSSProperties;
  return <>
    <div className="appearance-preview-modes" role="group" aria-label="Ширина предпросмотра">
      <button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)}>Настольный</button>
      <button type="button" aria-pressed={mobile} onClick={() => setMobile(true)}>Мобильный</button>
    </div>
    <div className={`appearance-preview${mobile ? ' appearance-preview-mobile' : ''}`} style={style} aria-label="Предпросмотр витрины">
      <div className="appearance-preview-header">
        {mediaOrigin && settings.logo_url && <img src={mediaOrigin + settings.logo_url} alt="" />}
        <strong>{settings.brand ?? '1sell'}</strong>
        {settings.navigation.map(link => <span key={link.target}>{link.label}</span>)}
      </div>
      <div className="appearance-preview-banner">
        <div>
          {settings.headline && <strong>{settings.headline}</strong>}
          {settings.description && <p>{settings.description}</p>}
        </div>
        {mediaOrigin && settings.cover_url && <img src={mediaOrigin + settings.cover_url} alt="" />}
      </div>
    </div>
  </>;
}
