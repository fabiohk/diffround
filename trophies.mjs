// Trophies, counted only on this computer from what DiffRound already sees: the rounds that reach Agora,
// the reviews you start here and the approvals the provider shows from you. Nothing is sent anywhere.
import { inboxSection } from './workspace.mjs';

export const trophyList = [
  {id: 'primeira-rodada', name: 'Primeira rodada', description: 'Começou a primeira revisão pelo DiffRound.', goal: 1},
  {id: 'volta-rapida', name: 'Volta rápida', description: 'Revisou em menos de 1 hora um PR que voltou pra você.', goal: 1},
  {id: 'fila-zerada', name: 'Fila zerada', description: 'Deixou o Agora sem nenhuma revisão esperando.', goal: 1},
  {id: 'sequencia', name: 'Sequência', description: 'Revisou em 5 dias úteis seguidos.', goal: 5},
  {id: 'desbloqueador', name: 'Desbloqueador', description: 'Aprovou 10 PRs de outras pessoas.', goal: 10}
];
const trophyQuickMs = 3_600_000;
const trophyCaps = {seen: 400, takes: 200, days: 60, approved: 200};
const trophyIso = at => new Date(at).toISOString();
// The calendar day on this computer, as YYYY-MM-DD.
const trophyDay = at => { const d = new Date(at); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const trophyToken = p => p.key + '@' + (p.head || '?');

export function trophyEmpty() { return {v: 1, seen: {}, takes: [], days: [], approved: [], unlocked: {}}; }
// Keeps only well-formed parts of a saved state, so a damaged file starts over instead of failing.
export function trophyClean(raw) {
  const s = trophyEmpty();
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return s;
  const text = v => typeof v === 'string' && v.length <= 700;
  const when = v => text(v) && !Number.isNaN(Date.parse(v));
  if (raw.seen && typeof raw.seen === 'object') for (const [k, v] of Object.entries(raw.seen).slice(-trophyCaps.seen)) if (text(k) && when(v)) s.seen[k] = v;
  if (Array.isArray(raw.takes)) s.takes = raw.takes.filter(t => t && text(t.key) && when(t.at)).slice(-trophyCaps.takes)
    .map(t => ({key: t.key, at: t.at, quick: t.quick === true}));
  if (Array.isArray(raw.days)) s.days = [...new Set(raw.days.filter(d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d)))].sort().slice(-trophyCaps.days);
  if (Array.isArray(raw.approved)) s.approved = [...new Set(raw.approved.filter(text))].slice(-trophyCaps.approved);
  if (raw.unlocked && typeof raw.unlocked === 'object') for (const t of trophyList) if (when(raw.unlocked[t.id])) s.unlocked[t.id] = raw.unlocked[t.id];
  return s;
}
// The longest run of business days with a review; weekends neither count nor break a run.
export function trophyStreak(days) {
  let best = 0, run = 0, last = null;
  for (const day of [...new Set(days)].sort()) {
    const d = new Date(day + 'T12:00:00Z'), wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    let expected = null;
    if (last) { const n = new Date(last); n.setUTCDate(n.getUTCDate() + (n.getUTCDay() === 5 ? 3 : 1)); expected = n.toISOString().slice(0, 10); }
    run = expected === day ? run + 1 : 1;
    last = d.getTime();
    best = Math.max(best, run);
  }
  return best;
}
function trophyProgress(s) {
  return {
    'primeira-rodada': Math.min(s.takes.length, 1),
    'volta-rapida': s.takes.some(t => t.quick) ? 1 : 0,
    'fila-zerada': s.unlocked['fila-zerada'] ? 1 : 0,
    sequencia: trophyStreak(s.days),
    desbloqueador: s.approved.length
  };
}
// Records what one look at the queue shows and, when you start a review, that review. Returns the new state
// and the trophies unlocked by this call.
export function trophyRecord(state, {rows = [], at = Date.now(), took = null} = {}) {
  const s = trophyClean(state), iso = trophyIso(at);
  for (const p of rows) {
    if (inboxSection(p) === 'now' && !p.yours && !Object.hasOwn(s.seen, trophyToken(p))) s.seen[trophyToken(p)] = iso;
    if (p.last?.state === 'APPROVED' && !p.own && !s.approved.includes(p.key)) s.approved.push(p.key);
  }
  if (took) {
    const first = s.seen[trophyToken(took)];
    s.takes.push({key: took.key, at: iso, quick: took.lane === 'again' && !!first && at - Date.parse(first) <= trophyQuickMs});
    if (!s.days.includes(trophyDay(at))) s.days.push(trophyDay(at));
  }
  const waiting = rows.some(p => inboxSection(p) === 'now' && !p.yours && !(took && p.key === took.key));
  const fresh = [];
  const progress = trophyProgress(s);
  if (rows.length && !waiting && s.takes.length) progress['fila-zerada'] = 1;
  for (const t of trophyList) if (!s.unlocked[t.id] && progress[t.id] >= t.goal) { s.unlocked[t.id] = iso; fresh.push(t); }
  const keep = (list, n) => list.slice(-n);
  s.seen = Object.fromEntries(Object.entries(s.seen).slice(-trophyCaps.seen));
  s.takes = keep(s.takes, trophyCaps.takes); s.days = keep(s.days.sort(), trophyCaps.days); s.approved = keep(s.approved, trophyCaps.approved);
  return {state: s, unlocked: fresh};
}
export function trophyView(state) {
  const s = trophyClean(state), progress = trophyProgress(s);
  return trophyList.map(t => ({id: t.id, name: t.name, description: t.description, goal: t.goal,
    value: s.unlocked[t.id] ? t.goal : Math.min(progress[t.id], t.goal), unlocked: !!s.unlocked[t.id], at: s.unlocked[t.id] ?? null}));
}
