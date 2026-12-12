import { readFile, writeFile } from 'node:fs/promises';
const read = f=>readFile(new URL(f,import.meta.url),'utf8');
const [template,baseStyle,feedStyle,...scripts] = await Promise.all(['template.html','style.css','feed.css','engine.mjs','sources.mjs','demo.mjs','context.mjs','workspace.mjs','trophies.mjs','agents.mjs','theme.js','app.js'].map(read));
const style=baseStyle+'\n'+feedStyle;
const script=scripts.map(source=>source.replace(/^import [^\n]+\n/gm,'').replace(/^export /gm,'')).join('\n');
if (/<\/script/i.test(script) || /<\/style/i.test(style)) throw new Error('Bundle inválido para embed no HTML.');
await writeFile(new URL('demo.html',import.meta.url),template.replace('/* STYLE */',()=>style).replace('/* BUNDLE */',()=>script));
