// Exercise the binary extracted from the release archive with an empty profile.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dashboard, profile } from './native-demo.ts';

const version = process.argv[2];
assert.ok(version, 'Pass the Cargo package version');
const executable = resolve(process.env.DIFFROUND_BIN!);
if (process.platform === 'win32') {
  const runtime = readFileSync(executable, 'latin1').match(/(?:vcruntime|msvcp)\w*\.dll/i);
  assert.equal(runtime, null, `${runtime?.[0]} would need the Visual C++ Redistributable`);
}
const { env, cleanup } = profile();
try {
  const run = (...args: string[]) =>
    spawnSync(executable, args, { env, encoding: 'utf8', timeout: 15000, cwd: env.HOME });
  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  const inbox = run('inbox', 'now', '--demo');
  assert.equal(inbox.status, 0, inbox.stderr);
  assert.match(inbox.stdout, /atlas\/api#83/);
  const reported = run('--version');
  assert.equal(reported.status, 0, reported.stderr);
  assert.equal(reported.stdout.trim(), `diffround ${version}`);
} finally {
  cleanup();
}

const service = await dashboard();
try {
  const page = await service.browser.newPage({ serviceWorkers: 'block' });
  const external: string[] = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === service.url) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  await page.goto(service.url);
  await page.locator('#feed [data-key*="atlas/api#83"]').waitFor();
  assert.deepEqual(external, []);
} finally {
  await service.close();
}
