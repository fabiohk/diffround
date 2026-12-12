import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trophyRecord, trophyView, trophyStreak, trophyClean, trophyEmpty, trophyList } from './trophies.mjs';
import { recordTrophies, trophyStatus } from './trophy-store.mjs';
import { workspaceRows, inboxSection } from './workspace.mjs';
import { demoSnapshot } from './sources.mjs';
import { demo } from './demo.mjs';

const H = 3_600_000, t0 = Date.parse('2026-12-07T13:00:00Z'); // a Monday
const row = (key, extra = {}) => ({key, head: 'h1', pending: true, lane: 'again', hidden: false, yours: false, ...extra});
const unlocked = s => trophyView(s).filter(t => t.unlocked).map(t => t.id);

test('the first review and a quick return unlock from a take', () => {
  let {state} = trophyRecord(trophyEmpty(), {rows: [row('a'), row('b')], at: t0});
  const result = trophyRecord(state, {rows: [row('a'), row('b')], at: t0 + 30 * 60_000, took: row('a')});
  assert.deepEqual(result.unlocked.map(t => t.id), ['primeira-rodada', 'volta-rapida']);
  const slow = trophyRecord(state, {rows: [row('a'), row('b')], at: t0 + 2 * H, took: row('a')});
  assert.deepEqual(slow.unlocked.map(t => t.id), ['primeira-rodada']);
  const first = trophyRecord(state, {rows: [row('a', {lane: 'first'}), row('b')], at: t0 + 60_000, took: row('a', {lane: 'first'})});
  assert.ok(!first.unlocked.some(t => t.id === 'volta-rapida'));
});

test('an empty Agora counts only after you have reviewed something here', () => {
  const quiet = trophyRecord(trophyEmpty(), {rows: [row('a', {pending: false, lane: 'first'})], at: t0});
  assert.deepEqual(quiet.unlocked, []);
  const last = trophyRecord(trophyEmpty(), {rows: [row('a')], at: t0, took: row('a')});
  assert.ok(last.unlocked.some(t => t.id === 'fila-zerada'));
  const mine = trophyRecord(last.state, {rows: [row('m', {yours: true, pending: false, step: {kind: 'ci'}})], at: t0 + H});
  assert.ok(unlocked(mine.state).includes('fila-zerada'));
});

test('streaks skip weekends and approvals of other people add up', () => {
  assert.equal(trophyStreak(['2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']), 5);
  assert.equal(trophyStreak(['2026-12-03', '2026-12-05', '2026-12-07']), 1);
  assert.equal(trophyStreak(['2026-12-07', '2026-12-08', '2026-12-10']), 2);
  let state = trophyEmpty();
  for (let d = 0; d < 7; d++) state = trophyRecord(state, {rows: [row('x' + d)], at: t0 + d * 24 * H, took: row('x' + d)}).state;
  assert.ok(unlocked(state).includes('sequencia'));
  const approvals = Array.from({length: 10}, (_, i) => row('p' + i, {pending: false, last: {state: 'APPROVED'}, own: false}));
  const r = trophyRecord(trophyEmpty(), {rows: [...approvals, row('own', {last: {state: 'APPROVED'}, own: true})], at: t0});
  assert.deepEqual(r.unlocked.map(t => t.id), ['desbloqueador']);
  assert.equal(trophyView(r.state).find(t => t.id === 'desbloqueador').value, 10);
});

test('saved state is cleaned and kept small, and unlocks never go away', () => {
  assert.deepEqual(trophyClean({v: 2, takes: [1]}), trophyEmpty());
  const dirty = trophyClean({v: 1, takes: [{key: 'a', at: 'x'}, {key: 'b', at: new Date(t0).toISOString()}], days: ['bad', '2026-12-07'],
    approved: ['a', 'a', 5], unlocked: {'primeira-rodada': new Date(t0).toISOString(), outro: 'x'}, seen: {k: 'nope'}});
  assert.equal(dirty.takes.length, 1);
  assert.deepEqual(dirty.days, ['2026-12-07']);
  assert.deepEqual(dirty.approved, ['a']);
  assert.deepEqual(Object.keys(dirty.unlocked), ['primeira-rodada']);
  assert.deepEqual(dirty.seen, {});
  let state = trophyEmpty();
  for (let i = 0; i < 600; i++) state = trophyRecord(state, {rows: [row('r' + i)], at: t0 + i}).state;
  assert.ok(Object.keys(state.seen).length <= 400);
  assert.equal(trophyView(state).length, trophyList.length);
});

test('the store writes a private file and the demo queue counts like the real one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dr-trophy-'));
  const rows = workspaceRows(demoSnapshot(demo));
  const took = rows.find(p => inboxSection(p) === 'now' && p.lane === 'again');
  const names = (await recordTrophies({rows, took, dir})).map(t => t.name);
  assert.ok(names.includes('Primeira rodada'));
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'trophies.json')).mode & 0o077, 0);
  assert.equal((await trophyStatus({dir})).filter(t => t.unlocked).length, names.length);
  writeFileSync(join(dir, 'trophies.json'), '{oops');
  assert.equal((await trophyStatus({dir})).filter(t => t.unlocked).length, 0);
  assert.ok(JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).files.includes('trophies.mjs'));
});
