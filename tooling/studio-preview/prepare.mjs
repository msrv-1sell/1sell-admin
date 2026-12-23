import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const tooling = dirname(fileURLToPath(import.meta.url));
const root = realpathSync(process.cwd());
if (resolve(tooling, '../..') !== root) throw new Error('Run from the root of the disposable build copy');

for (let folder = root; ; folder = dirname(folder)) {
  if (existsSync(join(folder, '.git'))) throw new Error('Use an archive outside a Git working tree');
  if (folder === dirname(folder)) break;
}

const preview = join(root, 'src/app/shops/[tenant]/appearance/studio-pro');
if (realpathSync(preview) !== preview) throw new Error('The preview directory must be local to the build copy');
const entry = join(preview, 'studio-preview.tsx');
const adapter = join(preview, 'studio-preview-private.tsx');
const stylesheet = join(preview, 'studio-preview-style.ts');
if (realpathSync(entry) !== entry ||
    !readFileSync(entry, 'utf8').includes('export { StudioSummaryPreview as StudioPreview }') ||
    existsSync(adapter) || existsSync(stylesheet)) {
  throw new Error('Start with an unmodified public Studio preview');
}

const require = createRequire(import.meta.url);
const postcss = require('postcss');
const minify = require('next/dist/compiled/cssnano-simple');
const source = readFileSync(require.resolve('@1sell/studio-pro/styles.css'), 'utf8');
const css = postcss([minify()]).process(source, { from: undefined, map: false }).css;

writeFileSync(stylesheet, 'export default ' + JSON.stringify(css) + '\n', { flag: 'wx' });
writeFileSync(adapter, readFileSync(join(tooling, 'studio-preview.tsx.in')), { flag: 'wx' });
writeFileSync(entry, readFileSync(join(tooling, 'studio-preview-gate.tsx.in')));
