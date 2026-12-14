import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, writeFile, chmod, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openInTerminal, terminalCommand, terminalScript, TerminalError } from './terminal.mjs';

const hostile = "Revise.\n'; touch /tmp/pwned; echo \"$(id)\" `id` $HOME \\ ";
const fakeRun = calls => (command, args, options) => {
  calls.push({command, args, options});
  const child = new EventEmitter();child.unref = () => {};
  queueMicrotask(() => child.emit('spawn'));
  return child;
};

test('the script hands the instruction to the agent unchanged and removes its files', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'dr-bin-')), out = join(bin, 'out.txt'), work = await mkdtemp(join(tmpdir(), 'dr-work-'));
  for (const name of ['codex', 'opencode']) {
    await writeFile(join(bin, name), '#!/bin/sh\npwd > "' + out + '"\nfor a in "$@"; do printf "[%s]" "$a" >> "' + out + '"; done\n');
    await chmod(join(bin, name), 0o755);
  }
  for (const [target, expect] of [['codex', ['-s', 'read-only', '-a', 'on-request', '--']], ['opencode', ['--agent', 'plan', '--prompt']]]) {
    const home = await mkdtemp(join(tmpdir(), 'dr-run-'));
    await writeFile(join(home, 'prompt.txt'), hostile);
    await writeFile(join(home, 'folder.txt'), work);
    await writeFile(join(home, 'run.sh'), terminalScript(target), {mode: 0o700});
    execFileSync('/bin/sh', [join(home, 'run.sh')], {env: {PATH: bin + ':/usr/bin:/bin', SHELL: '/bin/sh'}, stdio: ['ignore', 'ignore', 'ignore']});
    const text = await readFile(out, 'utf8'), cut = text.indexOf('\n');
    const [cwd, args] = [text.slice(0, cut), text.slice(cut + 1)];
    assert.equal(cwd, work);
    assert.equal(args, [...expect, hostile].map(a => '[' + a + ']').join(''));
    await assert.rejects(readdir(home));
  }
});

test('picks a terminal app, preferring $TERMINAL, and refuses odd script paths', async () => {
  const have = new Set(['xterm', 'kitty']);
  const find = async name => have.has(name);
  assert.deepEqual(await terminalCommand('/tmp/d/run.sh', {platform: 'linux', env: {}, find}), ['kitty', ['/tmp/d/run.sh']]);
  assert.deepEqual(await terminalCommand('/tmp/d/run.sh', {platform: 'linux', env: {TERMINAL: '/usr/bin/xterm'}, find}), ['xterm', ['-e', '/tmp/d/run.sh']]);
  assert.equal(await terminalCommand('/tmp/d/run.sh', {platform: 'linux', env: {}, find: async () => false}), null);
  const mac = await terminalCommand('/var/folders/x/T/d/run.sh', {platform: 'darwin'});
  assert.equal(mac[0], 'osascript');assert.ok(mac[1].includes('do script "/var/folders/x/T/d/run.sh"'));
  await assert.rejects(terminalCommand('/tmp/a b/run.sh', {platform: 'linux'}), TerminalError);
  await assert.rejects(terminalCommand('/tmp/"x/run.sh', {platform: 'darwin'}), TerminalError);
});

test('opens the terminal with the files in a private folder, and refuses what it cannot open', async () => {
  const calls = [], base = await mkdtemp(join(tmpdir(), 'dr-open-'));
  let n = 0;
  const makeDir = async () => {const d = join(base, 'a' + n++);await mkdir(d, {mode: 0o700});return d;};
  const opts = {platform: 'linux', env: {PATH: '/x'}, run: fakeRun(calls), find: async name => name === 'xterm', makeDir};
  assert.deepEqual(await openInTerminal('codex', {...opts, prompt: hostile, dir: base}), {target: 'codex', opened: true});
  const script = calls[0].args.at(-1);
  assert.deepEqual(calls[0].args.slice(0, 1), ['-e']);
  assert.equal(await readFile(script.replace('run.sh', 'prompt.txt'), 'utf8'), hostile);
  assert.equal(await readFile(script.replace('run.sh', 'folder.txt'), 'utf8'), base);
  assert.equal(calls[0].options.detached, true);
  await assert.rejects(openInTerminal('claude-code', {...opts, prompt: 'x'}), /não abre no terminal/);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: ' '}), TerminalError);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: 'a\0b'}), TerminalError);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: 'x', dir: '../etc'}), /caminho completo/);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: 'x', dir: join(base, 'missing')}), /Não encontrei a pasta/);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: 'x', platform: 'win32'}), /Windows/);
  await assert.rejects(openInTerminal('codex', {...opts, prompt: 'x', find: async () => false}), /app de terminal/);
  assert.equal(calls.length, 1);
});

test('the dashboard opens an agent only for its own page and passes only target, instruction and folder', async t => {
  const {createDashboardServer} = await import('./dashboard.mjs');
  const seen = [];
  const launchAgent = async (target, options) => {
    seen.push({target, ...options});
    if (target !== 'codex') throw new TerminalError('Esse agente não abre no terminal.');
    return {target, opened: true};
  };
  const server = createDashboardServer({connector: {id: 'github', read: async () => ({})}, html: await readFile(new URL('demo.html', import.meta.url), 'utf8'), launchAgent,
    queueOptions: {dir: join(tmpdir(), 'unused-queue')}});
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const call = (value, from = origin) => fetch(origin + '/api/agents/open', {method: 'POST',
    headers: {Origin: from, 'X-DiffRound-Request': '1', 'Content-Type': 'application/json'}, body: JSON.stringify(value)});
  assert.equal((await call({target: 'codex', prompt: 'x'}, 'https://example.org')).status, 403);
  assert.equal((await call({target: 'codex', prompt: 'x', extra: 1})).status, 400);
  assert.equal((await call({target: 'codex'})).status, 400);
  assert.equal(seen.length, 0);
  const ok = await call({target: 'codex', prompt: 'Revise', dir: '/srv/api'});
  assert.equal(ok.status, 200);
  assert.deepEqual(seen[0], {target: 'codex', prompt: 'Revise', dir: '/srv/api'});
  const refused = await call({target: 'claude-code', prompt: 'x'});
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /não abre/);
});
