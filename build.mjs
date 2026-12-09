import { readFile, writeFile } from 'node:fs/promises';
const read = f=>readFile(new URL(f,import.meta.url),'utf8');
const [template,...scripts] = await Promise.all(['template.html','engine.mjs','sources.mjs','demo.mjs','app.js'].map(read));
const script=scripts.map(source=>source.replace(/^export /gm,'')).join('\n');
if (/<\/script/i.test(script)) throw new Error('Script inválido para embed no HTML.');
await writeFile(new URL('demo.html',import.meta.url),template.replace('/* BUNDLE */',()=>script));
