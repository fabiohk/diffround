import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { siteFiles } from './site.mjs';

test('the public site holds only the demo page, with a CSP that allows its own script and no network',async()=>{
  const html=await readFile(new URL('demo.html',import.meta.url),'utf8');
  const files=siteFiles(html);
  assert.deepEqual(Object.keys(files),['index.html','_headers']);
  assert.equal(files['index.html'],html);
  const script=html.match(/<script>([\s\S]+?)<\/script>/)[1];
  const hash=createHash('sha256').update(script).digest('base64');
  assert.match(files._headers,new RegExp("script-src 'sha256-"+hash.replace(/[+/]/g,'\\$&')+"'"));
  assert.match(files._headers,/connect-src 'none'/);
  assert.throws(()=>siteFiles(html.replace('</head>','<meta name="diffround-local" content="enabled">\n</head>')),/demo/);
});
