import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { agentTargets, agentFolder, agentLaunch } from './agents.mjs';

const prompt = "Revise o PR.\nNão altere arquivos. Use 'aspas' com cuidado.";

test('Claude Code gets a deep link with the folder, or the GitHub repo, and a plan-mode command', () => {
  const withDir = agentLaunch('claude-code', {prompt, dir: '/home/ana/code/api', repo: 'atlas/api', provider: 'github'});
  const url = new URL(withDir.link);
  assert.equal(url.protocol, 'claude-cli:');
  assert.equal(url.searchParams.get('cwd'), '/home/ana/code/api');
  assert.equal(url.searchParams.get('repo'), null);
  assert.equal(url.searchParams.get('q'), prompt);
  assert.match(withDir.link, /%0A/);
  assert.doesNotMatch(withDir.link, /\+/);
  assert.match(withDir.command, /^cd '\/home\/ana\/code\/api' && claude --permission-mode plan '/);
  const bySlug = new URL(agentLaunch('claude-code', {prompt, repo: 'atlas/api', provider: 'github'}).link);
  assert.equal(bySlug.searchParams.get('repo'), 'atlas/api');
  const gitlab = new URL(agentLaunch('claude-code', {prompt, repo: 'grupo/api', provider: 'gitlab'}).link);
  assert.equal(gitlab.searchParams.get('repo'), null);
});

test('Claude Desktop gets a code link with the folder; Codex and opencode get read-only commands', () => {
  const desktop = new URL(agentLaunch('claude-desktop', {prompt, dir: '/srv/api'}).link);
  assert.equal(desktop.href.startsWith('claude://code/new?'), true);
  assert.equal(desktop.searchParams.get('folder'), '/srv/api');
  assert.equal(desktop.searchParams.get('q'), prompt);
  assert.equal(agentLaunch('claude-desktop', {prompt}).command, null);
  const codex = agentLaunch('codex', {prompt, dir: '/srv/api'});
  assert.equal(codex.link, null);
  const app = new URL(codex.app);
  assert.equal(app.href.startsWith('codex://new?'), true);
  assert.equal(app.searchParams.get('prompt'), prompt);
  assert.equal(app.searchParams.get('path'), '/srv/api');
  assert.equal(agentLaunch('codex', {prompt: 'x'.repeat(9000)}).app, null);
  assert.match(codex.command, /^codex -C '\/srv\/api' -s read-only -a on-request '/);
  assert.match(agentLaunch('opencode', {prompt, dir: '/srv/api'}).command, /^opencode '\/srv\/api' --agent plan --prompt '/);
  assert.match(agentLaunch('opencode', {prompt}).command, /^opencode --agent plan --prompt '/);
});

test('commands quote the instruction so the shell passes it unchanged', () => {
  const hostile = "x'; touch /tmp/pwned; echo '$(id) `id` \\ \"";
  const {command} = agentLaunch('opencode', {prompt: hostile});
  const quoted = command.slice('opencode --agent plan --prompt '.length);
  assert.equal(execFileSync('sh', ['-c', 'printf %s ' + quoted], {encoding: 'utf8'}), hostile);
});

test('only plain absolute folders are used', () => {
  for (const bad of ['', 'code/api', '../x', '/home/../etc', '/a/..', '//server/share', '\\\\server\\share', '/a\nb', '/a\u202eb', 42, null])
    assert.equal(agentFolder(bad), '', String(bad));
  assert.equal(agentFolder(' /home/ana/api '), '/home/ana/api');
  assert.equal(agentFolder('C:\\code\\api'), 'C:\\code\\api');
  assert.equal(agentFolder('/home/ana/..hidden'), '/home/ana/..hidden');
  assert.equal(new URL(agentLaunch('claude-code', {prompt, dir: '../etc'}).link).searchParams.get('cwd'), null);
});

test('links are left out when the instruction passes the app limit', () => {
  const long = 'x'.repeat(agentTargets['claude-code'].limit + 1);
  const code = agentLaunch('claude-code', {prompt: long});
  assert.equal(code.link, null);
  assert.ok(code.command);
  assert.match(code.note, /limite/);
  assert.ok(agentLaunch('claude-desktop', {prompt: long}).link);
  assert.throws(() => agentLaunch('vim', {prompt}), /desconhecido/);
  assert.throws(() => agentLaunch('codex', {prompt: '  '}), /vazia/);
});

test('diffround open prints each agent for a PR and runs nothing', () => {
  const cli = new URL('./cli.mjs', import.meta.url).pathname;
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], {encoding: 'utf8', env: {...process.env, HOME: '/nonexistent-diffround-home'}});
  const all = JSON.parse(run('open', 'next', '--demo', '--json'));
  assert.deepEqual(all.agents.map(a => a.target), Object.keys(agentTargets));
  assert.equal(all.mode, 'review');
  const one = JSON.parse(run('open', 'atlas/api#83', '--demo', '--agent', 'codex', '--dir', '/srv/api', '--explain', '--json'));
  assert.equal(one.mode, 'explain');
  assert.equal(one.agents.length, 1);
  assert.match(one.agents[0].command, /^codex -C '\/srv\/api' -s read-only/);
  assert.match(run('open', 'next', '--demo'), /Nada foi executado/);
  assert.throws(() => run('open', 'next', '--demo', '--agent', 'vim'), /Agente/);
  assert.throws(() => run('open', 'next', '--demo', '--dir', 'relativo'), /--dir/);
  assert.throws(() => run('list', '--demo', '--agent', 'codex'));
});
