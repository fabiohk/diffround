// Compare both implementations on the exact same normalized inputs.
import { demo } from '../../../demo.mjs';
import { demoSnapshot, normalizeSnapshot } from '../../../sources.mjs';
import { getQueue } from '../../../engine.mjs';
import { readFileSync } from 'node:fs';

const data = demoSnapshot(demo);
const base = data.prs[0];
const review = { by: data.viewer.toUpperCase(), actorType: 'human', state: 'COMMENTED',
  at: data.asOf, commit: 'a' };
const cases = [
  { draft: null }, { author: '' }, { state: 'MERGED' }, { draft: true },
  { author: data.viewer }, { reviewsComplete: false }, { reviews: [] },
  { reviews: [review], reviewers: [data.viewer] },
  { reviews: [review], head: 'b', linearCommits: [] },
  { reviews: [review], head: 'b', linearCommits: ['a', 'b'] },
  { reviews: [review] }, { reviews: [{ ...review, state: 'CHANGES_REQUESTED' }] },
  { reviews: [{ ...review, by: 'another' }] },
  { reviews: [{ ...review, actorType: 'bot' }] },
  { reviews: [review, { ...review, state: 'DISMISSED', at: '2027-01-01T00:00:00Z' }] },
  { reviews: [review, { ...review, state: 'DISMISSED' }] },
  { reviews: [review], viewer: 'another' },
  { reviews: [review], readyAt: '', createdAt: '' }
];
const edge = { viewer: data.viewer, prs: cases.map((changes, i) => ({
  ...base, reviewers: [], head: 'a', ...changes, number: i + 1
})) };
// Same timestamps force the project, number and provider tie breakers.
const tied = { viewer: data.viewer, prs: [
  'org/api', 'org/API', 'org/a-pi', 'org/a_pi', 'org/a.pi', 'org/Api', 'org/api'
].map((repo, i) => ({ ...base, repo, instance: i ? 'github@a.example' : 'gitlab@b.example' })) };
const inputs = [data, edge, tied];
if (process.argv[2]) inputs.push(normalizeSnapshot(JSON.parse(readFileSync(process.argv[2]))));
const contracts = inputs.flatMap(input => [
  {}, { query: ' ATLAS ' }, { query: '#84' }, { lane: 'again' },
  { stack: 'TypeScript' }, { repo: input.prs[0].repo }, { origin: input.prs[0].instance }
].map(filters => ({
  input, filters, expected: getQueue(input, filters).map(({instance, repo, number, lane, reason}) =>
    [instance, repo, number, lane, reason])
})));
console.log(JSON.stringify(contracts));
