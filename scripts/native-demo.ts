// Run the compiled executable with an empty profile and no inherited access tokens.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const binary =
  process.env.DIFFROUND_BIN ||
  join(root, 'target', 'debug', process.platform === 'win32' ? 'diffround.exe' : 'diffround');

export function profile() {
  const dir = mkdtempSync(join(tmpdir(), 'diffround-demo-'));
  return {
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      DIFFROUND_CONFIG_DIR: dir,
      LANG: 'C.UTF-8',
      TZ: 'UTC',
      NO_COLOR: '1',
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export async function dashboard() {
  const { chromium } = createRequire(new URL('../apps/dashboard/package.json', import.meta.url))(
    'playwright-core',
  );
  const { env, cleanup } = profile();
  const server = spawn(binary, ['serve', '--demo', '--port', '0'], { env, cwd: root });
  const exited = once(server, 'close').catch(() => {});
  let browser: import('../apps/dashboard/node_modules/playwright-core').Browser | undefined;
  const close = async () => {
    try {
      await browser?.close();
    } finally {
      server.kill();
      await exited;
      cleanup();
    }
  };
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Dashboard startup timed out')), 15000);
      let output = '';
      const read = (chunk: Buffer) => {
        output += chunk;
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\/|\s)/);
        if (address) {
          clearTimeout(timer);
          resolve(address[0]);
        }
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.once('error', reject);
      server.once('close', () => {
        clearTimeout(timer);
        reject(new Error(output || 'Dashboard exited'));
      });
    });
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    });
    return { url, browser: browser!, close };
  } catch (error) {
    await close();
    throw error;
  }
}
