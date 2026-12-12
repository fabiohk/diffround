// Waiting for the next review round: polls the same read-only source as the inbox and reports each change
// that enters Agora, once per head commit. Nothing here writes to a provider or to the local queue.
import { setTimeout as watchDelay } from 'node:timers/promises';
import { inboxSection, inboxGroup } from './workspace.mjs';

export const watchLabels = {returning: 'Voltou pra você', first: 'Revisão nova pra você', mine: 'Seu PR pede você'};
// The same change counts again only when a new commit arrives, or your own PR reaches another step.
export const roundToken = p => p.key + '@' + (p.head || '?') + (p.yours ? ':' + p.step.kind : '');
export function currentRounds(rows, {reviews = false} = {}) {
  return rows.filter(p => inboxSection(p) === 'now' && !(reviews && p.yours))
    .map(p => ({token: roundToken(p), group: inboxGroup(p, 'now'), p}));
}
// "90", "90s", "5m" or "2h" in milliseconds; null when it isn't one of those.
export function watchDuration(text) {
  const m = /^(\d{1,6})([smh]?)$/.exec(String(text ?? '').trim());
  return m ? Number(m[1]) * {'': 1, s: 1, m: 60, h: 3600}[m[2]] * 1000 : null;
}
const watchSleep = (ms, signal) => watchDelay(ms, undefined, {signal}).catch(() => {});

export async function watchRounds({read, onRound = () => {}, onError = () => {}, intervalMs, timeoutMs = 0, once = false, fresh = false,
  reviews = false, skip = [], signal, sleep = watchSleep, now = Date.now}) {
  const seen = new Set(skip), start = now();
  let baseline = fresh, failures = 0;
  while (!signal?.aborted) {
    try {
      const rounds = currentRounds(await read(), {reviews});
      failures = 0;
      for (const round of rounds) {
        if (seen.has(round.token)) continue;
        seen.add(round.token);
        if (baseline) continue;
        await onRound(round);
        if (once) return {status: 'round', round};
      }
      baseline = false;
    } catch (error) {
      failures++;
      await onError(error, failures);
    }
    // After a failed read, wait longer each time (up to 8x, at most 15 minutes) so a limit or an outage can recover.
    const wait = Math.min(intervalMs * 2 ** Math.min(failures, 3), 15 * 60_000);
    const left = timeoutMs ? timeoutMs - (now() - start) : Infinity;
    if (left <= 0) return {status: 'timeout'};
    await sleep(Math.min(wait, left), signal);
  }
  return {status: 'stopped'};
}
