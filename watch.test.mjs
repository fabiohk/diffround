import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchRounds, watchDuration, roundToken, currentRounds } from './watch.mjs';
import { serveMcp } from './mcp.mjs';
import { workspaceRows } from './workspace.mjs';
import { demoSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';

const row = (key, head, extra = {}) => ({key, head, pending: true, lane: 'again', hidden: false, yours: false, ...extra});
function clock() {
  let t = 0;
  return {now: () => t, sleep: async ms => { t += ms; }, get t() { return t; }};
}

test('a change counts once per commit, and again when a new commit arrives', async () => {
  const pages = [[row('a', '1'), row('b', '1')], [row('a', '1'), row('b', '1')], [row('a', '2')]];
  const seen = [], c = clock();
  const result = await watchRounds({read: async () => pages.shift() ?? [], onRound: r => { seen.push(r.token); },
    intervalMs: 60_000, timeoutMs: 300_000, sleep: c.sleep, now: c.now});
  assert.deepEqual(seen, ['a@1', 'b@1', 'a@2']);
  assert.equal(result.status, 'timeout');
  assert.equal(c.t, 300_000);
});

test('--new ignores what is already waiting; --once stops at the first round; skip and reviews filter', async () => {
  const c = clock(), pages = [[row('a', '1')], [row('a', '1'), row('b', '1')]];
  const fresh = await watchRounds({read: async () => pages.shift(), onRound: () => {}, intervalMs: 1000, once: true, fresh: true, sleep: c.sleep, now: c.now});
  assert.equal(fresh.round.token, 'b@1');
  const mine = row('m', '1', {yours: true, pending: false, step: {kind: 'ci'}});
  assert.equal(roundToken(mine), 'm@1:ci');
  assert.deepEqual(currentRounds([mine, row('a', '1')], {reviews: true}).map(r => r.token), ['a@1']);
  assert.deepEqual(currentRounds([mine]).map(r => r.group), ['mine']);
  const skipped = await watchRounds({read: async () => [row('a', '1'), row('b', '1')], onRound: () => {}, intervalMs: 1000, once: true,
    skip: ['a@1'], sleep: c.sleep, now: c.now});
  assert.equal(skipped.round.token, 'b@1');
});

test('failed reads are reported and wait longer before the next try', async () => {
  const c = clock(), waits = [], errors = [];
  let n = 0;
  const result = await watchRounds({read: async () => { if (n++ < 2) throw new Error('fora'); return [row('a', '1')]; },
    onRound: () => {}, onError: (e, f) => errors.push(f), intervalMs: 1000, once: true,
    sleep: async ms => { waits.push(ms); await c.sleep(ms); }, now: c.now});
  assert.deepEqual(errors, [1, 2]);
  assert.deepEqual(waits, [2000, 4000]);
  assert.equal(result.status, 'round');
});

test('durations accept seconds, minutes and hours', () => {
  assert.equal(watchDuration('90'), 90_000);
  assert.equal(watchDuration('2m'), 120_000);
  assert.equal(watchDuration('1h'), 3_600_000);
  for (const bad of ['', '2d', '-1', '1.5m', 'abc']) assert.equal(watchDuration(bad), null);
});

test('diffround watch prints the waiting round, and a timeout when nothing new arrives', () => {
  const cli = new URL('./cli.mjs', import.meta.url).pathname;
  const env = {...process.env, HOME: mkdtempSync(join(tmpdir(), 'dr-watch-')), XDG_CONFIG_HOME: ''};
  const once = JSON.parse(execFileSync(process.execPath, [cli, 'watch', '--demo', '--once', '--reviews', '--json'], {encoding: 'utf8', env, timeout: 8000}));
  assert.equal(once.event, 'round');
  assert.equal(once.group, 'returning');
  assert.match(once.brief, /somente leitura/);
  const idle = spawnSync(process.execPath, [cli, 'watch', '--demo', '--new', '--timeout', '1s', '--json'], {encoding: 'utf8', env, timeout: 8000});
  assert.equal(idle.status, 2);
  assert.equal(JSON.parse(idle.stdout).event, 'timeout');
  assert.throws(() => execFileSync(process.execPath, [cli, 'watch', '--demo', '--interval', '5s'], {env, stdio: 'pipe'}), /30s/);
  assert.throws(() => execFileSync(process.execPath, [cli, 'list', '--demo', '--once'], {env, stdio: 'pipe'}));
});

test('the MCP wait answers pings meanwhile and returns the round when it arrives', async () => {
  const input = new PassThrough(), lines = [];
  let resolveRound;
  const gotRound = new Promise(r => { resolveRound = r; });
  const output = new Writable({write(chunk, _e, cb) {
    for (const line of chunk.toString().split('\n').filter(Boolean)) { const m = JSON.parse(line); lines.push(m); if (m.id === 5) resolveRound(m); }
    cb();
  }});
  let reads = 0;
  const data = demoSnapshot(demo);
  // The client skips the rounds already waiting; the second read of the wait brings a new commit on that change.
  const readSource = async () => {
    reads++;
    if (reads < 2) return data;
    const copy = structuredClone(data);
    for (const p of copy.prs) if (p.repo === 'atlas/api' && p.number === 83) { p.head = 'novo'; p.linearCommits = [...(p.linearCommits ?? []), 'novo']; }
    return copy;
  };
  const served = serveMcp({input, output, readSource, waitIntervalMs: 20});
  const send = m => input.write(JSON.stringify(m) + '\n');
  send({jsonrpc: '2.0', id: 0, method: 'initialize', params: {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 't', version: '1'}}});
  send({jsonrpc: '2.0', method: 'notifications/initialized'});
  const waiting = currentRounds(workspaceRows(data), {reviews: true}).map(r => r.token);
  send({jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'wait_for_review_round', arguments: {timeoutSeconds: 5, skip: waiting}}});
  send({jsonrpc: '2.0', id: 6, method: 'ping'});
  const round = await gotRound;
  input.end();
  await served;
  assert.ok(lines.findIndex(m => m.id === 6) < lines.findIndex(m => m.id === 5), 'ping answered while waiting');
  const body = round.result.structuredContent;
  assert.equal(body.status, 'round');
  assert.match(body.round, /#83@novo$/);
  assert.match(body.suggestedPrompt, /somente leitura/);
});

test('the MCP wait reports a timeout and closing the input ends it', async () => {
  const input = new PassThrough(), out = [];
  const output = new Writable({write(chunk, _e, cb) { out.push(...chunk.toString().split('\n').filter(Boolean).map(JSON.parse)); cb(); }});
  const served = serveMcp({input, output, readSource: async () => ({...demoSnapshot(demo), prs: []}), waitIntervalMs: 10});
  const send = m => input.write(JSON.stringify(m) + '\n');
  send({jsonrpc: '2.0', id: 0, method: 'initialize', params: {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 't', version: '1'}}});
  send({jsonrpc: '2.0', method: 'notifications/initialized'});
  send({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: 'wait_for_review_round', arguments: {timeoutSeconds: 1}}});
  send({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'wait_for_review_round', arguments: {timeoutSeconds: 600}}});
  send({jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'wait_for_review_round', arguments: {timeoutSeconds: 0}}});
  await new Promise(r => setTimeout(r, 1300));
  input.end();
  await served;
  assert.equal(out.find(m => m.id === 1).result.structuredContent.status, 'timeout');
  assert.equal(out.find(m => m.id === 2), undefined);
  assert.equal(out.find(m => m.id === 3).result.isError, true);
});
