import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

const target = 'wasm32-unknown-unknown';
const cargo = (args: string[]) => execFileSync('cargo', args, { encoding: 'utf8' });
const { target_directory } = JSON.parse(
  cargo(['metadata', '--locked', '--no-deps', '--format-version', '1']),
);
execFileSync(
  'cargo',
  ['build', '--locked', '--target', target, '--release', '-p', 'diffround-browser'],
  { stdio: 'inherit' },
);
copyFileSync(join(target_directory, target, 'release', 'diffround_browser.wasm'), 'engine.wasm');
