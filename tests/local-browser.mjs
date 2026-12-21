import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function withLocalBrowser(stub, run) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  const repo = process.cwd();
  const isolatedApp = await mkdtemp(join(tmpdir(), '1sell-admin-browser-'));
  let app;
  let browser;
  try {
    const files = ['src', 'tsconfig.json', 'next-env.d.ts', 'next.config.mjs', 'package.json', 'package-lock.json'];
    await Promise.all(files.map(file => cp(join(repo, file), join(isolatedApp, file), { recursive: true })));
    await symlink(join(repo, 'node_modules'), join(isolatedApp, 'node_modules'), 'dir');
    stub.listen(0, '127.0.0.1');
    await once(stub, 'listening');
    app = spawn(process.execPath, [join(repo, 'node_modules/next/dist/bin/next'), 'dev', isolatedApp,
      '--webpack', '--hostname', '127.0.0.1', '--port', '0'], {
      cwd: isolatedApp,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', CORE_BASE_URL: 'http://127.0.0.1:' + stub.address().port },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const base = await new Promise((resolve, reject) => {
      let output = '';
      app.once('error', reject);
      app.once('exit', code => reject(new Error('Next exited with ' + code)));
      app.stdout.on('data', chunk => {
        process.stdout.write(chunk);
        output += chunk;
        const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
        if (match && output.includes('Ready')) resolve(match[0]);
      });
    });
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH });
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const signIn = value => context.addCookies([{ name: '1sell-access', value, url: base, httpOnly: true }]);
    const open = async (path, options) => {
      const navigation = { waitUntil: 'networkidle', timeout: 90_000, ...options };
      const response = await page.goto(base + path, navigation);
      // Explicit visits must re-read fixtures even when only the fragment changed.
      return response ?? page.reload(navigation);
    };
    await run({ page, signIn, open, appDirectory: isolatedApp });
  } finally {
    await browser?.close();
    if (app?.pid && app.exitCode === null && app.signalCode === null) {
      const exited = once(app, 'exit');
      app.kill('SIGTERM');
      await exited;
    }
    stub.close();
    await rm(isolatedApp, { recursive: true, force: true });
  }
}
