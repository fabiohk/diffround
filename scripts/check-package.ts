// Exercise the binary extracted from the release archive with an empty profile.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { dashboard, profile } from './native-demo.ts';

const edition = process.argv[2];
assert.ok(edition === 'standard' || edition === 'cli-only');
const executable = resolve(process.env.DIFFROUND_BIN!);
const { env, cleanup } = profile();
try {
  const run = (...args: string[]) =>
    spawnSync(executable, args, { env, encoding: 'utf8', timeout: 15000, cwd: env.HOME });
  const help = run('--help');
  assert.equal(help.status, 0, help.stderr);
  const inbox = run('inbox', 'now', '--demo');
  assert.equal(inbox.status, 0, inbox.stderr);
  assert.match(inbox.stdout, /atlas\/api#83/);
  if (edition === 'cli-only') {
    const disabled = run('serve', '--demo', '--port', '0');
    assert.equal(disabled.status, 1, disabled.stderr);
    assert.match(disabled.stderr, /dashboard/i);
  }
} finally {
  cleanup();
}

if (edition === 'standard') {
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
}
