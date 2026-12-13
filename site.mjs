// The public demo site: only the demo page, with fictional data, and the same strict headers as the local dashboard.
// `npm run site` writes it to site/. Nothing else from the repository goes there.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

export function siteFiles(html){
  const script=html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if(!script)throw new Error('Rode npm run build antes: demo.html não foi compilado.');
  if(/<meta name="diffround-local"/.test(html))throw new Error('O site público só leva a demo.');
  const hash=createHash('sha256').update(script.replace(/\r\n?/g,'\n')).digest('base64');
  const csp=`default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
  // Cloudflare Pages and Netlify both read this _headers format.
  const headers=['/*','  Content-Security-Policy: '+csp,'  X-Content-Type-Options: nosniff','  Referrer-Policy: no-referrer',
    '  Cross-Origin-Resource-Policy: same-origin','  Permissions-Policy: camera=(), microphone=(), geolocation=()',''].join('\n');
  return {'index.html':html,'_headers':headers};
}

export async function buildSite(dir=new URL('site/',import.meta.url)){
  const files=siteFiles(await readFile(new URL('demo.html',import.meta.url),'utf8'));
  await rm(dir,{recursive:true,force:true});
  await mkdir(dir,{recursive:true});
  for(const [name,content] of Object.entries(files))await writeFile(new URL(name,dir),content);
  return Object.keys(files);
}

if(import.meta.url===`file://${process.argv[1]}`)console.log((await buildSite()).map(f=>'site/'+f).join('\n'));
