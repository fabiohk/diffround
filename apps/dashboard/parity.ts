// Preserve the original review order independently of the engine under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { buildSite } from '../../site.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

type Change = { number: number; title: string; identity: {provider:string;host:string;project:string;id:string} };
const demo: {prs: Change[]} = JSON.parse(readFileSync(new URL('../../crates/cli/demo.json', import.meta.url), 'utf8'));
const order = {
  now: [83,49,47,86,43,79,84,51,17],
  watch: [16,90],
  archive: [63,14,12,82,50]
};
function expected(pr: Change) {
  const id = pr.identity;
  return [`${id.provider}@${id.host}/${id.project}#${id.id}`, pr.title];
}
const native = process.env.DIFFROUND_DASHBOARD_URL;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const dir = pathToFileURL(mkdtempSync(join(tmpdir(), 'diffround-')) + '/');
try {
  const url = native ?? 'https://demo.invalid/';
  const context = await browser.newContext();
  if (!native) {
    await buildSite(dir);
    const headers = readFileSync(new URL('_headers', dir), 'utf8');
    const csp = headers.match(/Content-Security-Policy: (.+)/)?.[1];
    assert(csp);
    const body = readFileSync(new URL('index.html', dir));
    await context.route('**/*', route => route.request().url() === url
      ? route.fulfill({body, contentType:'text/html; charset=utf-8', headers:{'Content-Security-Policy':csp}})
      : route.abort());
  }
  const errors:string[] = [];
  let count = 0;
  for (const width of [1280, 360]) {
    const page = await context.newPage();
    await page.setViewportSize({width, height:850});
    page.on('pageerror', error => errors.push(error.message));
    const ready = native && page.waitForResponse(r => r.url().endsWith('/api/rows'));
    await page.goto(url);
    if (ready) assert.equal((await ready).status(), 200);
    const rows = page.locator('#feed [data-key]');
    await rows.first().waitFor();
    const read = () => rows.evaluateAll(items => items.map(item =>
      [item.getAttribute('data-key'), item.querySelector('.entry-title')?.textContent]));
    for (const query of ['', 'atlas/api', '#84', 'zzzzzz']) {
      await page.fill('#search', query);
      for (const [section, numbers] of Object.entries(order)) {
        await page.click('[data-view=' + section + ']');
        const wanted = numbers.map(n => expected(demo.prs.find(p => p.number === n)!))
          .filter(([key]) => key.includes(query));
        assert.deepEqual(await read(), wanted, [width,query,section].join(' '));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        count++;
      }
    }
    await page.fill('#search', '');
    await page.click('[data-view=now]');
    await rows.first().click();
    await page.locator('[data-action="packet"]:visible').first().click();
    const prompt = page.getByLabel('Instrução', {exact:true});
    assert.match(await prompt.inputValue(), /^Revise .*#/s);
    await page.getByLabel('Objetivo').selectOption('explain');
    assert.match(await prompt.inputValue(), /^Explique .*somente leitura/s);
    count++;
    await page.close();
  }
  // Import the same optional public snapshot in both modes, without credentials.
  if (process.env.DIFFROUND_PUBLIC_SNAPSHOT) {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.locator('#feed [data-key]').first().waitFor();
    const buffer = readFileSync(process.env.DIFFROUND_PUBLIC_SNAPSHOT);
    const snapshot: {prs: Change[]} = JSON.parse(buffer.toString());
    assert(snapshot.prs.length);
    const imported = native && page.waitForResponse(r => r.url().endsWith('/api/import'));
    await page.setInputFiles('#snapshot', {name:'public.json',mimeType:'application/json',buffer});
    if (imported) assert.equal((await imported).status(), 200);
    await page.getByText('Snapshot local',{exact:true}).first().waitFor({state:'attached'});
    const items = [];
    for (const section of Object.keys(order)) {
      await page.click('[data-view=' + section + ']');
      items.push(...await page.locator('#feed [data-key]').evaluateAll(rows =>
        rows.map(row => [row.getAttribute('data-key'),row.querySelector('.entry-title')?.textContent])));
    }
    assert.deepEqual(items.sort(),snapshot.prs.map(expected).sort());
    count++;
  }
  assert.deepEqual(errors, []);
  console.log(count, 'comparações passaram');
} finally {
  await browser.close();
  rmSync(dir, {recursive:true, force:true});
}
