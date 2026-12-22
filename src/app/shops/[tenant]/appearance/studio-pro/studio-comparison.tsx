import type { SellerLanguage } from '../../../../seller-language';
import type { StudioDesign } from '../../../../studio-design';
import { studioProCopy } from '../../../../studio-pro-copy';
import { studioDiff, studioRecord } from '../../../../studio-pro-data';

function Summary({ value, locale }: { value: unknown; locale: SellerLanguage }) {
  if (value === null) return studioProCopy[locale].blank;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.length > 0
    ? <ul>{value.map((item, index) => <li key={index}><Summary value={item} locale={locale} /></li>)}</ul>
    : studioProCopy[locale].blank;
  const row = studioRecord(value);
  if (!row) return studioProCopy[locale].blank;
  if (typeof row[locale] === 'string') return row[locale];
  return <ul>{Object.entries(row).filter(([key]) => key !== 'id').map(([key, child]) =>
    <li key={key}><Summary value={child} locale={locale} /></li>)}</ul>;
}

export function StudioComparison({ draft, published, locale, headingId = 'studio-comparison' }: { draft: StudioDesign | null; published: StudioDesign | null; locale: SellerLanguage; headingId?: string }) {
  const copy = studioProCopy[locale];
  const edits = draft && studioDiff(draft, published);
  return <section className="studio-admin-section" aria-labelledby={headingId}>
    <h2 id={headingId}>{copy.diff}</h2>
    {!edits ? <p>{copy.noDraft}</p> : edits.length === 0 ? <p>{copy.nothingChanged}</p> : <dl className="studio-diff">
      {edits.map(({ field, before, after }) => <div key={field}>
        <dt>{copy.fields[field]}</dt>
        <dd>
          <div><strong>{copy.current}</strong><Summary value={before} locale={locale} /></div>
          <div><strong>{copy.proposed}</strong><Summary value={after} locale={locale} /></div>
        </dd>
      </div>)}
    </dl>}
  </section>;
}
