// Compare Svelte backed by the compiled Rust service against the expected API and queue contracts.
import { readFileSync } from 'node:fs';
import { evaluate, initialize } from '../apps/dashboard/src/wasm.ts';
import assert from 'node:assert/strict';
import { dashboard } from './native-demo.ts';

const service = await dashboard();
try {
  const { url } = service;
  const headers = { 'X-DiffRound-Request': '1', 'Content-Type': 'application/json', Origin: url };
  const post = (path: string, body: unknown, origin = url) =>
    fetch(url + '/api/' + path, {
      method: 'POST',
      headers: { ...headers, Origin: origin },
      body: JSON.stringify(body),
    });
  assert.equal((await fetch(url + '/api/rows')).status, 403);
  assert.equal((await post('refresh', {}, 'https://example.invalid')).status, 403);
  assert.equal((await post('connections/read', {})).status, 400);
  assert.equal((await post('import', {})).status, 400);
  const initial = await (await fetch(url + '/api/rows', { headers })).json();
  const wasm = initialize(
    readFileSync(new URL('../apps/dashboard/engine.wasm', import.meta.url), 'base64'),
  );
  const demoSnapshot = JSON.parse(
    readFileSync(new URL('../crates/cli/demo.json', import.meta.url), 'utf8'),
  );
  const offline = evaluate(wasm, { op: 'rows', snapshot: demoSnapshot, marks: {}, history: {} });
  assert.deepEqual(initial.rows, offline.rows);
  const key = initial.rows.find((r: { pending: boolean }) => r.pending).key;
  for (const [action, section] of [
    ['take', 'watch'],
    ['return', 'now'],
    ['hide', 'archive'],
    ['restore', 'now'],
  ]) {
    const res = await post('mark', { key, action });
    assert.equal(res.status, 200);
    assert.equal(
      (await res.json()).rows.find((r: { key: string }) => r.key === key).section,
      section,
    );
  }
  const context = await (await post('context', { key })).json();
  assert.equal(context.policy.allowRemoteWrites, false);
  assert.equal((await post('terminal', { key, target: 'codex', folder: '/tmp' })).status, 400);
  const snapshot = await (await post('export', {})).json();
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.prs.length, initial.rows.length);
  const simulated = await (await post('simulate', {})).json();
  assert.equal(
    simulated.rows.find(
      (r: { repo: string; number: number }) => r.repo === 'atlas/infra' && r.number === 16,
    ).section,
    'now',
  );
  assert.equal((await post('refresh', {})).status, 200);
  await checkBackgroundRefresh(initial);
  process.env.DIFFROUND_DASHBOARD_URL = url;
  await import('../apps/dashboard/parity.ts');

  // No reviews and missing history have different wire representations.
  for (const reviews of [[], null]) {
    const change = {
      ...demoSnapshot.prs[0],
      capabilities: { reviews: true },
      reviewsComplete: true,
      reviews,
    };
    const input = { ...demoSnapshot, prs: [change] };
    const embedded = await (await post('import', input)).json();
    const standalone = evaluate(wasm, { op: 'rows', snapshot: input, marks: {}, history: {} });
    assert.deepEqual(embedded.rows, standalone.rows);
    for (const field of ['last', 'seenHead']) {
      if (reviews === null) assert.equal(embedded.rows[0][field], null);
      else assert.equal(Object.hasOwn(embedded.rows[0], field), false);
    }
  }
} finally {
  await service.close();
}

// Hold a refresh open while the user reviews a PR. Release it only after
// the mark succeeds, so the test never depends on provider or machine speed.
async function checkBackgroundRefresh(initial: import('../apps/dashboard/src/dashboard').Payload) {
  const page = await service.browser.newPage({ locale: 'en-US' });
  const cached = { ...initial, mode: 'Conectores · Só leitura', revision: 1 };
  const marked = { ...cached, rows: cached.rows.slice(1), revision: 4 };
  let startupFinished = false;
  let polled = false;
  await page.route('**/api/rows', (route) => {
    if (!startupFinished) return route.fulfill({ json: { ...cached, refreshing: true } });
    const json = polled ? marked : { ...cached, revision: 2 };
    polled = true;
    return route.fulfill({ json });
  });
  let finishRefresh!: () => void;
  const pending = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  await page.route('**/api/refresh', async (route) => {
    await pending;
    await route.fulfill({ json: { ...cached, revision: 3 } });
  });
  await page.route('**/api/mark', (route) => route.fulfill({ json: marked }));
  const status = page.locator('.sync-status[role=status]');
  const first = page.locator('#feed [data-key]').first();
  await page.goto(service.url);
  await status.getByText('Refreshing the queue…').waitFor();
  await page.focus('#search');
  startupFinished = true;
  await page.locator('#refresh').waitFor();
  assert.ok(polled);
  assert.equal(await page.locator('#search:focus').count(), 1);
  const refresh = page.waitForRequest('**/api/refresh');
  await page.click('#refresh');
  await refresh;
  const key = await first.getAttribute('data-key');
  await page.click('#inspector [data-action=take]');
  await page.locator(`#feed [data-key="${key}"]`).waitFor({ state: 'detached' });
  await page.focus('#search');
  finishRefresh();
  await page.locator('#refresh').waitFor();
  assert.notEqual(await first.getAttribute('data-key'), key);
  assert.equal(await page.locator('#search:focus').count(), 1);

  // Cancel must notify the server and preserve the latest visible queue.
  await page.route('**/api/refresh', () => {});
  let finishCancel!: () => void;
  const cancelling = new Promise<void>((resolve) => {
    finishCancel = resolve;
  });
  await page.route('**/api/cancel-refresh', async (route) => {
    await cancelling;
    await route.fulfill({ json: { ...marked, revision: 6 } });
  });
  const cancelled = page.waitForResponse('**/api/cancel-refresh');
  await page.focus('#refresh');
  await page.keyboard.press('Enter');
  await status.getByText('Refreshing the queue…').waitFor();
  assert.equal(await page.locator('#cancel-refresh:focus').count(), 1);
  await page.keyboard.press('Enter');
  await status.getByText('Cancelling refresh…').waitFor();
  assert.equal(await page.locator('#cancel-refresh:focus[aria-disabled=true]').count(), 1);
  finishCancel();
  await cancelled;
  await page.locator('#refresh').waitFor();
  assert.equal(await page.locator('#refresh:focus').count(), 1);
  assert.equal((await status.textContent())?.trim(), '');
  assert.notEqual(await first.getAttribute('data-key'), key);
  for (const [revision, state, notice] of [
    [7, { partial: true }, 'Some sources did not respond.'],
    [8, { syncFailed: true }, 'Could not refresh the queue.'],
  ] as const) {
    await page.route('**/api/refresh', (route) =>
      route.fulfill({ json: { ...marked, revision, ...state } }),
    );
    await page.click('#refresh');
    await status.getByText(notice).waitFor();
    assert.notEqual(await first.getAttribute('data-key'), key);
  }
  await page.close();
}
