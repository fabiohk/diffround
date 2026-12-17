import { fileURLToPath } from "node:url";
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { githubConnector } from '../../connectors/github.mjs';

const cases = [{ queries: ['', 'atlas/api', '#84', 'zzzzzz'] }];
if (process.argv.includes('--public')) {
  const repos = ['sveltejs/svelte', 'vitejs/vite'];
  const snapshot = await githubConnector({ repos, publicViewer: 'diffround-test', maxOpen: 3 }).read();
  for (const repo of repos) assert(snapshot.prs.some(p => p.identity.project === repo), repo);
  cases.push({ snapshot, queries: ['', 'svelte', 'vite', 'zzzzzz'] });
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
const native = process.env.DIFFROUND_DASHBOARD_URL;
let server;
try {
  if (!native) server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  const urls = ['http://127.0.0.1/demo.html', native ?? server.resolvedUrls.local[0]];
  const errors = [];
  let count = 0;
  for (const { snapshot, queries } of cases) {
    for (const width of [1280, 360]) {
      const pages = await Promise.all(urls.map(async url => {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        page.on('pageerror', error => errors.push(error.message));
        if (url === urls[0]) await page.route(url, route => route.fulfill({
          path: fileURLToPath(new URL('../../demo.html', import.meta.url)), contentType: 'text/html; charset=utf-8'
        }));
        const rust = native && url === native;
        const ready = rust && page.waitForResponse(r => r.url().endsWith('/api/rows'));
        await page.goto(url);
        if (rust) {
          assert.equal((await ready).status(), 200);
          await page.locator('#feed [data-key]').first().waitFor();
        }
        if (snapshot) {
          const imported = rust && page.waitForResponse(r => r.url().endsWith('/api/import'));
          await page.setInputFiles('#snapshot', {
            name: 'public.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(snapshot))
          });
          if (rust) {
            assert.equal((await imported).status(), 200);
            await page.locator('#feed [data-key*="github.com/"]').first().waitFor();
          } else await page.getByText('Snapshot local', { exact: true }).first().waitFor({ state: 'attached' });
        }
        return page;
      }));
      for (const query of queries) {
        for (const page of pages) await page.fill('#search', query);
        for (const section of ['now', 'watch', 'archive']) {
          const results = await Promise.all(pages.map(async page => {
            await page.click('[data-view=' + section + ']');
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
            return page.locator('#feed [data-key]').evaluateAll(rows =>
              rows.map(row => [row.dataset.key, row.querySelector('.entry-title').textContent]));
          }));
          assert.deepEqual(results[1], results[0], [width, query, section].join(' '));
          if (!query && section === 'now') assert(results[0].length);
          count++;
        }
      }
      for (const page of pages) await page.close();
    }
  }
  assert.deepEqual(errors, []);
  console.log(count, 'comparações passaram');
} finally {
  await browser.close();
  await server?.close();
}
