// The public demo site: only the demo page, with fictional data, and the same strict headers as the local dashboard.
// `pnpm run site` writes it to site/. Nothing else from the repository goes there.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

export function siteFiles(html: string) {
  const script = html.match(/<script(?: type="module")?>([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error('Compile o painel antes de gerar o site.');
  if (/<meta name="diffround-local"/.test(html)) throw new Error('O site público só leva a demo.');
  const hash = createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  const csp = `default-src 'none'; script-src 'wasm-unsafe-eval' 'sha256-${hash}'; worker-src blob:; style-src 'unsafe-inline'; connect-src 'none'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
  // Cloudflare Pages and Netlify both read this _headers format.
  const headers = [
    '/*',
    '  Content-Security-Policy: ' + csp,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Cross-Origin-Resource-Policy: same-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '',
  ].join('\n');
  return { 'index.html': html, _headers: headers };
}

export async function buildSite(dir = new URL('site/', import.meta.url)) {
  const dist = new URL('apps/dashboard/dist/', import.meta.url);
  const template = await readFile(new URL('index.html', dist), 'utf8');
  const script = template.match(/<script [^>]*src="(\.\/assets\/[\w.-]+\.js)"[^>]*><\/script>/);
  const link = template.match(/<link [^>]*href="(\.\/assets\/[\w.-]+\.css)"[^>]*>/);
  if (!script || !link) throw new Error('Build do dashboard incompleto.');
  const js = await readFile(new URL(script[1], dist), 'utf8');
  const css = await readFile(new URL(link[1], dist), 'utf8');
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error('Bundle inválido.');
  const files = siteFiles(
    template
      .replace(script[0], () => '<script type="module">' + js + '</script>')
      .replace(link[0], () => '<style>' + css + '</style>'),
  );
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(new URL(name, dir), content);
  return Object.keys(files);
}

if (import.meta.main) console.log((await buildSite()).map((f) => 'site/' + f).join('\n'));
