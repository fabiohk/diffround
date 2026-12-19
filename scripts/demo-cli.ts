// Renders the CLI demo pictures in docs/demo from the built-in fictional data.
// Runs with an empty config directory, so it never reads your connections or tokens.
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

import { join } from 'node:path';
import { root, binary, profile } from './native-demo.ts';
const out = join(root, 'docs', 'demo');
const scenes = [
  {
    file: 'cli-inbox.svg',
    title: 'Ready for review',
    commands: [
      ['inbox', 'now'],
      ['list', '--lane', 'again'],
    ],
  },
  {
    file: 'cli-agent.svg',
    title: 'Hand off the next review to an agent',
    commands: [
      ['inbox', 'next'],
      ['explain', 'next'],
    ],
  },
  {
    file: 'cli-open.svg',
    title: 'Wait for the next review and open it in your agent',
    commands: [
      ['watch', '--once', '--reviews'],
      ['open', 'next', '--agent', 'codex', '--dir', '/home/alex/code/api'],
    ],
  },
  {
    file: 'cli-releases.svg',
    title: 'Releases and metrics',
    commands: [['releases'], ['metrics']],
  },
];

const { env, cleanup } = profile();
const run = (args: string[]) =>
  execFileSync(binary, args, { env, cwd: root, timeout: 15000, encoding: 'utf8' }).trimEnd();

const esc = (s: string) =>
  s.replace(
    /[&<>]/g,
    (c) => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }) as Record<string, string>)[c],
  );
const MAX = 92;
function wrap(line: string) {
  const parts = [];
  let rest = line;
  while ([...rest].length > MAX) {
    const chars = [...rest];
    let cut = chars.slice(0, MAX).join('').lastIndexOf(' ');
    if (cut < MAX / 2) cut = chars.slice(0, MAX).join('').length;
    parts.push(rest.slice(0, cut));
    rest = '  ' + rest.slice(cut).trimStart();
  }
  parts.push(rest);
  return parts;
}

function svg(title: string, blocks: { args: string[]; text: string }[]) {
  const lines = [];
  for (const [i, { args, text }] of blocks.entries()) {
    if (i) lines.push({ kind: 'out', text: '' });
    lines.push({ kind: 'cmd', text: 'diffround ' + args.join(' ') });
    for (const line of text.split('\n'))
      for (const part of wrap(line)) lines.push({ kind: 'out', text: part });
  }
  const cw = 8.4,
    lh = 20,
    pad = 22,
    top = 46;
  const cols = Math.max(48, ...lines.map((l) => [...l.text].length + (l.kind === 'cmd' ? 2 : 0)));
  const w = Math.ceil(pad * 2 + cols * cw),
    h = top + pad + lines.length * lh;
  const rows = lines
    .map((l, i) => {
      const y = top + 14 + i * lh;
      return l.kind === 'cmd'
        ? `<text x="${pad}" y="${y}"><tspan class="p">$ </tspan><tspan class="c">${esc(l.text)}</tspan></text>`
        : `<text x="${pad}" y="${y}" class="o">${esc(l.text) || ' '}</text>`;
    })
    .join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
  <title>${esc(title)}</title>
  <style>text{font:14px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}.o{fill:#d6deeb}.p{fill:#7fdbca}.c{fill:#ffffff;font-weight:600}.t{font:13px ui-sans-serif,system-ui,sans-serif;fill:#8b98a9}</style>
  <rect width="${w}" height="${h}" rx="10" fill="#0f1a2b"/>
  <circle cx="20" cy="20" r="6" fill="#ff5f57"/><circle cx="40" cy="20" r="6" fill="#febc2e"/><circle cx="60" cy="20" r="6" fill="#28c840"/>
  <text x="${w / 2}" y="24" text-anchor="middle" class="t">${esc(title)}</text>
  ${rows}
</svg>
`;
}

try {
  mkdirSync(out, { recursive: true });
  for (const scene of scenes) {
    const blocks = scene.commands.map((command) => {
      const args = [...command, '--demo'];
      return { args, text: run(args) };
    });
    writeFileSync(join(out, scene.file), svg(scene.title, blocks));
    console.log('docs/demo/' + scene.file);
  }
} finally {
  cleanup();
}
