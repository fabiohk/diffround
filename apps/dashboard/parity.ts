// Preserve the original review order independently of the engine under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { buildSite } from '../../site.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

type Change = {
  number: number;
  title: string;
  identity: { provider: string; host: string; project: string; id: string };
};
const demo: { prs: Change[] } = JSON.parse(
  readFileSync(new URL('../../crates/cli/demo.json', import.meta.url), 'utf8'),
);
const messages: Record<string, string> = JSON.parse(
  readFileSync(new URL('../../locales/core.json', import.meta.url), 'utf8'),
);
const order = {
  now: [83, 49, 47, 86, 43, 79, 84, 51, 17],
  watch: [16, 90],
  archive: [63, 14, 12, 82, 50],
};
function expected(pr: Change) {
  const id = pr.identity;
  return [`${id.provider}@${id.host}/${id.project}#${id.id}`, pr.title];
}
const native = process.env.DIFFROUND_DASHBOARD_URL;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
});
const dir = pathToFileURL(mkdtempSync(join(tmpdir(), 'diffround-')) + '/');
try {
  const url = native ?? 'https://demo.invalid/';
  const context = await browser.newContext({ locale: 'en-US' });
  if (!native) {
    // The static site must run with only the worker allowed to use WebAssembly.
    await context.addInitScript(() => {
      Object.defineProperty(window, 'WebAssembly', { value: undefined });
    });
    await buildSite(dir);
    const headers = readFileSync(new URL('_headers', dir), 'utf8');
    const csp = headers.match(/Content-Security-Policy: (.+)/)?.[1];
    assert(csp);
    const body = readFileSync(new URL('index.html', dir));
    await context.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({
            body,
            contentType: 'text/html; charset=utf-8',
            headers: { 'Content-Security-Policy': csp },
          })
        : route.abort(),
    );
  }
  const errors: string[] = [];
  let count = 0;
  for (const lang of ['en', 'pt-BR']) {
    const english = lang === 'en';
    for (const width of [1280, 360]) {
      const page = await context.newPage();
      await page.setViewportSize({ width, height: 850 });
      page.on('pageerror', (error) => errors.push(error.message));
      const ready = native && page.waitForResponse((r) => r.url().endsWith('/api/rows'));
      await page.goto(url);
      if (ready) assert.equal((await ready).status(), 200);
      const rows = page.locator('#feed [data-key]');
      await rows.first().waitFor();
      assert.equal(page.workers().length, native ? 0 : 1);
      const selector = page.locator('#language');
      if (width === 1280 && !english) {
        await selector.selectOption(lang);
        await page.reload();
        await rows.first().waitFor();
      }
      assert.equal(await selector.inputValue(), lang);
      assert.equal(await page.getAttribute('html', 'lang'), lang);
      const read = () =>
        rows.evaluateAll((items) =>
          items.map((item) => [
            item.getAttribute('data-key'),
            item.querySelector('.entry-title')?.textContent,
          ]),
        );
      for (const query of ['', 'atlas/api', '#84', 'zzzzzz']) {
        await page.fill('#search', query);
        for (const [section, numbers] of Object.entries(order)) {
          await page.click('[data-view=' + section + ']');
          const wanted = numbers
            .map((n) => expected(demo.prs.find((p) => p.number === n)!))
            .map(([key, title]) => [key, english ? messages[title] : title])
            .filter(([key]) => key.includes(query));
          assert.deepEqual(await read(), wanted, [width, query, section].join(' '));
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          count++;
        }
      }
      await page.fill('#search', '');
      await page.click('[data-view=now]');
      await rows.first().click();
      await page.locator('[data-action="packet"]:visible').first().click();
      const prompt = page.getByLabel(english ? 'Instruction' : 'Instrução', { exact: true });
      assert.match(await prompt.inputValue(), english ? /^Review .*#/s : /^Revise .*#/s);
      await page.getByLabel(english ? 'Goal' : 'Objetivo').selectOption('explain');
      assert.match(
        await prompt.inputValue(),
        english ? /^Explain .*read-only/s : /^Explique .*somente leitura/s,
      );
      count++;
      await page.close();
    }
  }
  if (!native) {
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    const rows = page.locator('#feed [data-key]');
    await rows.first().waitFor();
    const initial = await rows.allTextContents();
    const [engine] = page.workers();
    await page.setInputFiles('#snapshot', {
      name: 'invalid.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{}'),
    });
    await page.getByRole('alert').first().waitFor();
    assert.deepEqual(await rows.allTextContents(), initial);
    count++;

    // The same worker must accept the next request after a validation failure.
    const first = await rows.first().getAttribute('data-key');
    await page.locator('[data-action="take"]:visible').first().click();
    await page.locator(`#feed [data-key="${first}"]`).waitFor({ state: 'detached' });
    await page.click('[data-view=watch]');
    await page.locator(`#feed [data-key="${first}"]`).waitFor();
    assert.equal(page.workers()[0], engine);
    count++;
    await page.close();
  }
  // Identical titles are user content when imported, even if they match demo titles.
  {
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(url);
    await page.locator('#feed [data-key]').first().waitFor();
    const buffer = readFileSync(
      process.env.DIFFROUND_PUBLIC_SNAPSHOT ||
        new URL('../../crates/cli/demo.json', import.meta.url),
    );
    const snapshot: { prs: Change[] } = JSON.parse(buffer.toString());
    assert(snapshot.prs.length);
    const imported = native && page.waitForResponse((r) => r.url().endsWith('/api/import'));
    await page.setInputFiles('#snapshot', {
      name: 'public.json',
      mimeType: 'application/json',
      buffer,
    });
    if (imported) assert.equal((await imported).status(), 200);
    for (const english of [false, true]) {
      await page.locator('#language').selectOption(english ? 'en' : 'pt-BR');
      await page
        .getByText(english ? 'Local snapshot' : 'Snapshot local', { exact: true })
        .first()
        .waitFor({ state: 'attached' });
      const items = [];
      for (const section of Object.keys(order)) {
        await page.click('[data-view=' + section + ']');
        items.push(
          ...(await page
            .locator('#feed [data-key]')
            .evaluateAll((rows) =>
              rows.map((row) => [
                row.getAttribute('data-key'),
                row.querySelector('.entry-title')?.textContent,
              ]),
            )),
        );
      }
      assert.deepEqual(items.sort(), snapshot.prs.map(expected).sort());
      count++;
    }
  }
  assert.deepEqual(errors, []);
  console.log(count, 'checks passed');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
