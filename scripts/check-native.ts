// Compare Svelte backed by the compiled Rust service against the expected API and queue contracts.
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
  process.env.DIFFROUND_DASHBOARD_URL = url;
  await import('../apps/dashboard/parity.ts');
} finally {
  await service.close();
}
