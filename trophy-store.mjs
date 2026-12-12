// Saves the trophy state as trophies.json in the DiffRound config directory, readable only by you.
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { configDirectory } from './local-config.mjs';
import { trophyClean, trophyRecord, trophyView } from './trophies.mjs';

const trophyFile = dir => join(dir ?? configDirectory(), 'trophies.json');
export async function readTrophies({dir} = {}) {
  try {
    const text = await readFile(trophyFile(dir), 'utf8');
    return trophyClean(text.length > 512 * 1024 ? null : JSON.parse(text));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return trophyClean(null);
    throw error;
  }
}
async function writeTrophies(state, {dir} = {}) {
  const folder = dir ?? configDirectory(), temp = join(folder, '.' + randomUUID() + '.trophies');
  await mkdir(folder, {mode: 0o700, recursive: true});
  try {
    const handle = await open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(state)); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, trophyFile(dir));
  } finally { await rm(temp, {force: true}).catch(() => {}); }
}
// Records a look at the queue (and a review started, with took). A failure here never stops the command.
export async function recordTrophies({rows, took = null, at = Date.now(), dir} = {}) {
  try {
    const {state, unlocked} = trophyRecord(await readTrophies({dir}), {rows, took, at});
    await writeTrophies(state, {dir});
    return unlocked;
  } catch { return []; }
}
export async function trophyStatus({dir} = {}) { return trophyView(await readTrophies({dir})); }
