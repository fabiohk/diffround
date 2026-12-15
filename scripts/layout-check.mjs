// Opens demo.html at common screen widths, visits each view and dialog, and fails if something spills out of its box
// or the page scrolls sideways. Saves a picture of every state in layout-shots/ so the layout can be looked over.
// Needs Playwright with Chromium; the "Demos" workflow installs it. Not a runtime dependency.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const url = pathToFileURL(join(root, 'demo.html')).href;
const shots = join(root, 'layout-shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const widths = [1440, 1280, 1060, 1024, 900, 860, 768, 560, 430, 390, 360];
const problems = [], warnings = [];

// Runs in the page: every visible child must stay inside its button, link or panel.
function measure() {
  const found = [], soft = [];
  const name = el => el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const label = el => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const shown = el => {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    return r.width > 2 && r.height > 2 && style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[hidden]');
  };
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth + 1) found.push(`a página rola para o lado: ${page.scrollWidth}px em ${innerWidth}px`);
  const boxes = document.querySelectorAll('button, a, select, .nav-item, .rail-link, .entry, .sheet, .inspector, .queue, .worktop, .rail, .group, .chip');
  for (const box of boxes) {
    if (!shown(box)) continue;
    const b = box.getBoundingClientRect();
    for (const child of box.querySelectorAll(':scope > *')) {
      if (!shown(child)) continue;
      const c = child.getBoundingClientRect();
      const over = Math.max(c.right - b.right, b.left - c.left);
      if (over > 1) found.push(`${name(child)} "${label(child)}" sai de ${name(box)} "${label(box)}" por ${Math.round(over)}px`);
    }
  }
  for (const text of document.querySelectorAll('.nav-item .label, .rail-link .rail-text')) {
    if (shown(text) && text.scrollWidth > text.clientWidth + 1) soft.push(`"${label(text)}" aparece cortado com reticências`);
  }
  return { found, soft };
}

const browser = await chromium.launch();
try {
  for (const width of widths) {
    for (const scheme of width === 1280 || width === 390 ? ['light', 'dark'] : ['light']) {
      const phone = width <= 430;
      const context = await browser.newContext({
        viewport: { width, height: phone ? 844 : 860 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone,
        colorScheme: scheme, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo',
      });
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForSelector('#feed [data-key]');
      const check = async state => {
        await page.waitForTimeout(250);
        const tag = `${width}-${scheme}-${state}`;
        await page.screenshot({ path: join(shots, tag + '.png'), fullPage: true });
        const { found, soft } = await page.evaluate(measure);
        for (const f of found) problems.push(`${tag}: ${f}`);
        // Width alone decides whether a name fits; the narrow layouts may shorten a name, the wide ones should not.
        if (width >= 1024) for (const s of soft) warnings.push(`${tag}: ${s}`);
      };
      const close = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
      const views = await page.locator('#nav [data-view]').count();
      for (let i = 0; i < views; i++) {
        await page.locator('#nav [data-view]').nth(i).click();
        await check('view' + i);
      }
      await page.locator('#nav [data-view]').first().click();
      await page.locator('#feed [data-key]').first().click();
      await check('open-change');
      if (await page.locator('dialog[open]').count()) await close();
      await page.locator('#filters').click();
      await check('filters');
      await page.locator('#filters').click();
      for (const id of ['connections', 'trophies', 'source']) {
        await page.locator('#' + id).click();
        await check(id);
        await close();
      }
      const packet = page.locator('[data-action="packet"]:visible').first();
      if (await packet.count()) {
        await packet.click();
        await check('packet');
        await close();
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
}

for (const w of warnings) console.log('aviso: ' + w);
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problema(s) de layout. Fotos em layout-shots/.`);
  process.exit(1);
}
console.log(`Layout ok em ${widths.length} larguras. Fotos em layout-shots/.`);
