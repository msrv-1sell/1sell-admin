import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import * as react from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const tooling = new URL('../tooling/studio-preview/', import.meta.url);
const loader = await readFile(new URL('studio-preview-gate.tsx.in', tooling), 'utf8');
const { outputText } = ts.transpileModule(loader, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
});
const summary = () => react.createElement('span', null, 'Layout summary');
const preview = () => react.createElement('span', null, 'Full preview');
const eligible = { design: { schema: 'studio-design-v1' }, products: [{ id: 'fixture' }] };

function loadGate(hooks, privateModule) {
  const modules = {
    'react': hooks,
    'react/jsx-runtime': jsxRuntime,
    './studio-preview-summary': { StudioSummaryPreview: summary },
  };
  const exports = {};
  new Function('require', 'exports', outputText)(name => {
    if (name === './studio-preview-private') return privateModule();
    assert.ok(Object.hasOwn(modules, name), name);
    return modules[name];
  }, exports);
  return exports.StudioPreview;
}

test('Studio preview does not load the renderer on the server or without eligible preview data', () => {
  const Gate = loadGate(react, () => assert.fail('Renderer loaded'));
  for (const props of [{}, { ...eligible, design: null }, { ...eligible, products: [] }, eligible]) {
    assert.match(renderToStaticMarkup(react.createElement(Gate, props)), /Layout summary/);
  }
});

test('Studio preview loads the renderer only in the mounted eligible preview and falls back on failure', async () => {
  for (const shouldFail of [false, true]) {
    let effect;
    let selected = null;
    let imports = 0;
    const Gate = loadGate({
      useState: () => [selected, update => { selected = update(); }],
      useEffect: setup => { effect = setup; },
    }, () => {
      imports += 1;
      if (shouldFail) throw new Error('Chunk unavailable');
      return { StudioPreview: preview };
    });

    assert.equal(Gate({ ...eligible, products: [] }).type, summary);
    assert.equal(effect, undefined);
    const child = Gate(eligible);
    assert.equal(child.type(child.props).type, summary);
    assert.equal(imports, 0);
    const unmount = effect();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(imports, 1);
    assert.equal(child.type(child.props).type, shouldFail ? summary : preview);
    unmount();
  }
});

test('private preview preparation works with a synthetic package only in a clean disposable copy', async () => {
  const work = await mkdtemp(join(tmpdir(), '1sell-preview-tooling-'));
  const previewDir = join(work, 'src/app/shops/[tenant]/appearance/studio-pro');
  const entry = join(previewDir, 'studio-preview.tsx');
  const dependencies = join(work, 'node_modules');
  const packageDir = join(dependencies, '@1sell/studio-pro');
  const require = createRequire(import.meta.url);
  try {
    await mkdir(previewDir, { recursive: true });
    await mkdir(packageDir, { recursive: true });
    await writeFile(entry, "export { StudioSummaryPreview as StudioPreview } from './studio-preview-summary';\n");
    await writeFile(join(packageDir, 'package.json'), JSON.stringify({ exports: { './styles.css': './styles.css' } }));
    await writeFile(join(packageDir, 'styles.css'), '.fixture-preview { color: red; }');
    for (const name of ['next', 'postcss']) {
      await symlink(dirname(require.resolve(name + '/package.json')), join(dependencies, name), 'dir');
    }
    await mkdir(join(work, 'tooling'));
    await cp(tooling, join(work, 'tooling/studio-preview'), { recursive: true });
    const run = () => execFileSync(process.execPath, ['tooling/studio-preview/prepare.mjs'], { cwd: work, stdio: 'pipe' });
    await mkdir(join(work, '.git'));
    assert.throws(run, error => error.stderr.toString().includes('outside a Git working tree'));
    await rm(join(work, '.git'), { recursive: true });
    run();
    assert.match(await readFile(entry, 'utf8'), /import\('\.\/studio-preview-private'\)/);
    assert.match(await readFile(join(previewDir, 'studio-preview-private.tsx'), 'utf8'), /data-studio-preview-sheet/);
    assert.equal(await readFile(join(previewDir, 'studio-preview-style.ts'), 'utf8'), 'export default ".fixture-preview{color:red}"\n');
    assert.throws(run, error => error.stderr.toString().includes('unmodified public Studio preview'));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
