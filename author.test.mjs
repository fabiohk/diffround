import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoSnapshot } from './sources.mjs';
import { workspaceRows, inboxSection, inboxGroup, nextInboxChange } from './workspace.mjs';

const mine = (changes={}) => ({number:7, repo:'atlas/api', title:'Meu PR', author:'dev-demo', approvalsRequired:1, state:'OPEN',
  draft:false, ci:'passed', head:'b', linearCommits:['a','b'], reviews:[], reviewsComplete:true,
  readyAt:'2026-12-06T12:00:00Z', createdAt:'2026-12-06T11:00:00Z', ...changes});
const review = (by, state, commit='b') => ({by, state, commit, actorType:'human', at:'2026-12-07T12:00:00Z'});
const row = changes => workspaceRows(demoSnapshot({viewer:'dev-demo', asOf:'2026-12-08T12:00:00Z', prs:[mine(changes)]}))[0];

test('each blocker on your own PR says whose move it is', () => {
  const cases = [
    [{merge:'conflict'}, 'conflict', true],
    [{ci:'failed', reviews:[review('rui','APPROVED')]}, 'ci', true],
    [{reviews:[review('rui','CHANGES_REQUESTED')]}, 'changes', true],
    [{reviews:[review('rui','CHANGES_REQUESTED','a')]}, 'waiting', false],
    [{reviews:[review('rui','APPROVED')]}, 'ready', true],
    [{reviews:[review('rui','APPROVED','a')]}, 'waiting', false],
    [{approvalsRequired:2, reviews:[review('rui','APPROVED')]}, 'waiting', false],
    [{ci:'pending', reviews:[review('rui','APPROVED')]}, 'waiting', false],
    [{}, 'waiting', false],
  ];
  for (const [changes, kind, yours] of cases) {
    const p = row(changes);
    assert.equal(p.step.kind, kind, JSON.stringify(changes));
    assert.equal(p.yours, yours, JSON.stringify(changes));
    assert.equal(inboxSection(p), yours ? 'now' : 'watch');
    assert.equal(inboxGroup(p, inboxSection(p)), yours ? 'mine' : 'authored');
    assert.ok(p.reason.length > 10);
  }
  assert.match(row({reviews:[review('rui','CHANGES_REQUESTED')]}).reason, /^rui pediu mudanças/);
  assert.match(row({reviews:[review('rui','CHANGES_REQUESTED','a')]}).reason, /Falta nova revisão/);
  assert.match(row({reviews:[review('rui','APPROVED','a')]}).reason, /rui foi num commit anterior/);
  assert.equal(row({}).reason, 'Esperando a primeira revisão.');
});

test('drafts, closed PRs and other people\'s PRs get no author step', () => {
  assert.equal(row({draft:true}).step, null);
  assert.equal(row({state:'MERGED'}).step, null);
  assert.equal(row({author:'rui'}).step, null);
});

test('a provider merge state adds blockers but never makes your own PR ready by itself', () => {
  assert.equal(row({merge:'ready'}).step.kind, 'waiting');
  assert.equal(row({merge:'ready'}).reason, 'Esperando a primeira revisão.');
  assert.equal(row({merge:'ready'}).yours, false);
  assert.equal(row({reviewsComplete:false, merge:'ready'}).step.kind, 'waiting');
  assert.match(row({reviewsComplete:false}).reason, /Não consegui ler/);
  assert.equal(row({reviewsComplete:false, merge:'changes'}).step.kind, 'changes');
  assert.equal(row({reviewsComplete:false, merge:'approvals'}).step.kind, 'waiting');
  assert.equal(row({reviewsComplete:false}).step.kind, 'waiting');
});

test('taking the next change never picks your own PR', () => {
  const p = row({merge:'conflict'});
  assert.equal(nextInboxChange([p]), undefined);
});

test('the dashboard has a place for every inbox group', async () => {
  const {readFile} = await import('node:fs/promises');
  const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
  for (const group of ['returning','mine','first','owned','waiting','authored','release','reviewing','approved','hidden','outside'])
    assert.match(app, new RegExp("\\['" + group + "',"), group);
});
