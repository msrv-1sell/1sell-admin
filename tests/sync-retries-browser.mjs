import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { withLocalBrowser } from './local-browser.mjs';

const enabled = { a: ['catalog'], b: ['catalog', 'sync', 'sync_retry'] };
const proposals = { a: [], b: [] };
const calls = [];
const grantId = 'c15aa272-bc4e-4e42-9ba7-aba0cd75bbc7';
const grant = { id: grantId, blocks: ['sync', 'sync_retry'], expires_at: '2026-12-13T12:05:00Z' };
let grantActive = false;
let queued = 0;
let nextId = 0;
let newerSync = false;
function makeProposal(channel, source = 'cabinet', state = 'pending') {
  return { id: `001ccf49-a440-4e38-b3b7-${String(++nextId).padStart(12, '0')}`, channel, source, state,
    since: '2026-12-13T04:00:00.123456Z', until: '2026-12-13T04:01:00Z', created_at: '2026-12-13T04:05:00Z',
    expires_at: '2026-12-13T04:15:00Z', confirmed_at: null };
}
proposals.b.push(makeProposal('yandex-market-test', 'cabinet', 'expired'));

const stub = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
  const match = /^\/api\/v1\/seller\/shops\/(a|b)(\/.*)$/.exec(pathname);
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(data === undefined ? undefined : JSON.stringify(data));
  };
  if (!match) return send(404, {});
  const [, tenant, path] = match;
  const token = req.headers.authorization?.replace('Bearer ', '');
  const owner = token === 'owner';
  const role = owner ? 'owner' : 'staff';
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
  calls.push({ tenant, path, method: req.method, query: Object.fromEntries(searchParams), body, token });
  const operations = ['catalog.read', ...(owner ? ['integrations.manage'] : [])];
  const available = () => enabled[tenant].filter(block => owner || block === 'catalog');
  const settings = () => ({ enabled: owner ? enabled[tenant] : available(), available: available(), can_manage: owner,
    can_ask: false, can_suggest_appearance: false });
  if (path === '/access') {
    const operation = searchParams.get('operation');
    return operation && !operations.includes(operation) ? send(403, {}) :
      send(200, { tenant_id: tenant, name: 'Магазин ' + tenant, role, operations });
  }
  if (path === '/catalog' || path === '/catalog/categories') return send(200, []);
  const summary = { block: 'sync', records: [], one_c_configured: false };
  if (path === '/synchronizations' || path === '/assistant/report/sync') return send(owner ? 200 : 403, owner ? summary : {});
  if (path === '/assistant') {
    if (req.method === 'PUT') {
      if (!owner || (body.blocks.includes('sync_retry') && !body.blocks.includes('sync'))) return send(403, {});
      enabled[tenant] = body.blocks;
    }
    return send(200, settings());
  }
  const permitted = owner && enabled[tenant].includes('sync') && enabled[tenant].includes('sync_retry');
  if (path === '/assistant/mcp-grants') {
    if (req.method === 'POST') {
      if (!permitted || !['sync', 'sync_retry'].every(block => body.blocks.includes(block))) return send(403, {});
      grantActive = true;
      return send(201, { ...grant, token: 'synthetic-preview-grant' });
    }
    return send(200, tenant === 'a' && grantActive ? [grant] : []);
  }
  if (path === `/assistant/mcp-grants/${grantId}` && req.method === 'DELETE' && owner && tenant === 'a') {
    grantActive = false;
    return send(204);
  }
  if (!path.startsWith('/assistant/sync-retries')) return send(404, {});
  if (!permitted) return send(403, {});
  if (path === '/assistant/sync-retries' && req.method === 'GET') {
    return send(200, { records: proposals[tenant].map(row => ({ ...row, external_id: 'private-external-id',
      token: 'private-source-token', payload: 'private-source-payload' })) });
  }
  if (path === '/assistant/sync-retries/preview' && req.method === 'POST') {
    if (body.channel !== 'ozon-sandbox') return send(409, {});
    const existing = proposals[tenant].find(row => row.channel === body.channel);
    if (existing) return send(200, existing);
    const row = makeProposal(body.channel);
    proposals[tenant].unshift(row);
    return send(200, row);
  }
  const confirm = /^\/assistant\/sync-retries\/([^/]+)\/confirm$/.exec(path);
  if (!confirm || req.method !== 'POST' || body !== undefined) return send(400, {});
  const row = proposals[tenant].find(proposal => proposal.id === confirm[1]);
  if (!row) return send(404, {});
  if (row.source === 'mcp' && !grantActive) {
    row.state = 'stale';
    return send(403, {});
  }
  if (newerSync || row.state === 'expired') {
    if (newerSync) row.state = 'stale';
    return send(409, {});
  }
  if (row.state === 'pending') {
    row.state = 'queued';
    row.confirmed_at = '2026-12-13T04:06:00Z';
    queued += 1;
  }
  return send(200, row);
});

await withLocalBrowser(stub, async ({ page, open, signIn }) => {
  const assistant = page.locator('#seller-assistant');
  const panel = assistant.getByRole('region', { name: 'Повтор сверки статусов' });
  const settings = assistant.locator('details').filter({ hasText: 'Доступ ИИ' });
  const mcp = assistant.locator('details').filter({ hasText: 'Подключение MCP' });
  const retryBox = scope => scope.getByRole('checkbox', { name: 'Подготовка повтора сверки', exact: true });
  const syncBox = scope => scope.getByRole('checkbox', { name: 'Синхронизации с 1С и маркетплейсами', exact: true });
  const shown = locator => locator.waitFor({ state: 'visible' });
  const hidden = locator => locator.waitFor({ state: 'hidden' });
  const table = panel.getByRole('table', { name: 'Журнал предложений' });
  const row = channel => table.getByRole('row').filter({ hasText: channel });
  const button = name => panel.getByRole('button', { name, exact: true });
  const alert = text => panel.getByRole('alert').filter({ hasText: text });
  const refresh = () => button('Обновить журнал').click();
  const preview = async channel => {
    await panel.locator('select[name="channel"]').selectOption(channel);
    await button('Подготовить предложение').click();
  };
  const confirm = channel => row(channel).getByRole('button', { name: 'Подтвердить повтор', exact: true }).click();

  await signIn('owner');
  await open('/shops/a#seller-assistant');
  await hidden(panel);
  await settings.getByText('Доступ ИИ', { exact: true }).click();
  assert.equal(await retryBox(settings).isDisabled(), true);
  assert.equal(await retryBox(settings).isChecked(), false);
  await syncBox(settings).check();
  await retryBox(settings).check();
  await syncBox(settings).uncheck();
  assert.equal(await retryBox(settings).isChecked(), false);
  await syncBox(settings).check();
  await retryBox(settings).check();
  await settings.getByRole('button', { name: 'Сохранить доступ ИИ' }).click();
  await shown(panel.getByText('Предложений повтора пока нет.'));
  assert.ok(['sync', 'sync_retry'].every(block => enabled.a.includes(block)));
  assert.equal(await assistant.getByRole('option', { name: 'Подготовка повтора сверки', exact: true }).count(), 0);
  await assistant.locator('select[name="block"]').selectOption('sync');
  await assistant.getByRole('button', { name: 'Показать данные', exact: true }).click();
  await shown(assistant.getByRole('heading', { name: 'Обмен с 1С', exact: true }));

  await preview('ozon-sandbox');
  await shown(row('Ozon · песочница').getByRole('button', { name: 'Подтвердить повтор' }));
  assert.match(await row('Ozon · песочница').innerText(), /04:00:00\.123456 UTC.*04:01:00 UTC/s);
  assert.match(await row('Ozon · песочница').innerText(), /04:15:00 UTC.*Кабинет продавца.*Ожидает подтверждения/s);
  assert.match(await panel.innerText(), /может обновить статусы заказов магазина/);
  assert.doesNotMatch(await page.content(), /private-external-id|private-source-/);
  const previewRow = row('Ozon · песочница');
  const since = previewRow.locator('time[datetime="2026-12-13T04:00:00.123456Z"]');
  assert.match(await since.innerText(), /^С\s13 декабря 2026\s+04:00:00\.123456 UTC$/);
  assert.equal(await since.locator('.sync-retry-clock').innerText(), '04:00:00.123456 UTC');
  const verifyUnbroken = async () => {
    const channelWord = await previewRow.getByRole('rowheader').evaluate(header => {
      const word = 'песочница';
      const text = header.firstChild;
      const start = text.textContent.indexOf(word);
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + word.length);
      return new Set([...range.getClientRects()].map(rect => rect.top)).size;
    });
    assert.equal(channelWord, 1);
    const clockLines = await since.locator('.sync-retry-clock').evaluate(clock => {
      const range = document.createRange();
      range.selectNodeContents(clock);
      return new Set([...range.getClientRects()].map(rect => rect.top)).size;
    });
    assert.equal(clockLines, 1);
  };
  const scroller = panel.getByRole('region', { name: 'Журнал предложений' });
  const refreshBox = await button('Обновить журнал').boundingBox();
  const messageBox = await panel.getByRole('status').boundingBox();
  assert.ok(messageBox.y - (refreshBox.y + refreshBox.height) >= 10);
  await verifyUnbroken();
  assert.ok(await scroller.evaluate(element => element.scrollWidth <= element.clientWidth));
  const screenshotStyle = 'nextjs-portal { display: none; }';
  if (process.argv[2]) await panel.screenshot({ path: process.argv[2], style: screenshotStyle });

  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await verifyUnbroken();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const horizontalScroll = await scroller.evaluate(element => {
    element.scrollLeft = element.scrollWidth;
    const offset = element.scrollLeft;
    element.scrollLeft = 0;
    return offset;
  });
  assert.ok(horizontalScroll > 0);
  if (process.argv[3]) await panel.screenshot({ path: process.argv[3], style: screenshotStyle });
  await page.setViewportSize(desktopViewport);

  await preview('ozon-sandbox');
  await shown(row('Ozon · песочница').getByRole('button', { name: 'Подтвердить повтор' }));
  assert.equal(await row('Ozon · песочница').count(), 1);
  assert.equal(queued, 0);
  assert.deepEqual(calls.findLast(call => call.path.endsWith('/preview')).body, { channel: 'ozon-sandbox' });
  await confirm('Ozon · песочница');
  await shown(row('Ozon · песочница').getByText('В очереди', { exact: false }));
  assert.equal(queued, 1);
  assert.equal(calls.findLast(call => call.path.endsWith('/confirm')).body, undefined);
  await hidden(row('Ozon · песочница').getByRole('button'));

  await mcp.getByText('Подключение MCP', { exact: true }).click();
  assert.equal(await retryBox(mcp).isDisabled(), true);
  await syncBox(mcp).check();
  await retryBox(mcp).check();
  await mcp.getByRole('button', { name: 'Выдать токен MCP' }).click();
  await shown(mcp.getByRole('button', { name: 'Отозвать токен MCP' }));
  assert.deepEqual(calls.findLast(call => call.path.endsWith('/mcp-grants') && call.method === 'POST').body,
    { blocks: ['sync', 'sync_retry'] });
  proposals.a.unshift(makeProposal('wildberries', 'mcp'));
  await refresh();
  await shown(row('Wildberries').getByText('MCP', { exact: true }));
  await mcp.getByRole('button', { name: 'Отозвать токен MCP' }).click();
  await hidden(mcp.getByRole('button', { name: 'Отозвать токен MCP' }));
  await confirm('Wildberries');
  await shown(alert('Доступ запрещён.'));
  await hidden(table);
  assert.equal(queued, 1);
  await refresh();
  await shown(row('Wildberries').getByText('Устарело', { exact: true }));

  proposals.a.unshift(makeProposal('wildberries-sandbox', 'cabinet', 'expired'), makeProposal('ozon'));
  await refresh();
  await shown(row('Wildberries · песочница').getByText('Срок истёк', { exact: true }));
  await hidden(row('Wildberries · песочница').getByRole('button'));
  newerSync = true;
  await row('Ozon').filter({ hasNotText: 'песочница' }).getByRole('button', { name: 'Подтвердить повтор' }).click();
  await shown(alert('Предложение больше нельзя подтвердить.'));
  await hidden(table);
  newerSync = false;
  await preview('yandex-market');
  await shown(alert('Сейчас нет подходящей неуспешной сверки для этого канала.'));

  proposals.a.unshift(makeProposal('yandex-market'));
  await refresh();
  await shown(row('Яндекс Маркет').getByRole('button', { name: 'Подтвердить повтор' }));
  enabled.a = ['catalog', 'sync'];
  const beforeDenied = calls.length;
  await confirm('Яндекс Маркет');
  await shown(alert('Доступ запрещён.'));
  await hidden(table);
  assert.ok(!calls.slice(beforeDenied).some(call => call.method === 'POST' && call.path.endsWith('/confirm')));

  await open('/shops/b#seller-assistant');
  await shown(row('Яндекс Маркет · тест').getByText('Срок истёк', { exact: true }));
  assert.equal(await table.getByRole('rowheader').count(), 1);
  assert.doesNotMatch(await table.innerText(), /Ozon|Wildberries/);
  await signIn('staff');
  await open('/shops/b#seller-assistant');
  await hidden(panel);
  assert.equal(await retryBox(assistant).count(), 0);
  assert.equal(queued, 1);
  console.log('Chromium: dependent permissions, preview, UTC, owner confirmation, MCP revocation, conflicts and shop isolation passed');
});
