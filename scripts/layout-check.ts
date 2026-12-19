// Opens the embedded dashboard at common screen widths, visits each view and dialog, and fails if something spills out of its box
// or the page scrolls sideways. Saves a picture of every state in layout-shots/ so the layout can be looked over.
// Needs Playwright with Chromium; the "Demos" workflow installs it. Not a runtime dependency.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { dashboard, root } from './native-demo.ts';

const shots = join(root, 'layout-shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const widths = [1440, 1280, 1060, 1024, 900, 860, 768, 560, 430, 390, 360];
const problems: string[] = [],
  warnings: string[] = [];

// Runs in the page: every visible child must stay inside its button, link or panel.
function measure() {
  const found = [],
    soft = [];
  const name = (el: Element) =>
    el.id
      ? '#' + el.id
      : el.tagName.toLowerCase() +
        (el.className && typeof el.className === 'string'
          ? '.' + el.className.trim().split(/\s+/).join('.')
          : '');
  const label = (el: Element) => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect(),
      style = getComputedStyle(el);
    return (
      r.width > 2 &&
      r.height > 2 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      !el.closest('[hidden]')
    );
  };
  const page = document.documentElement;
  if (page.scrollWidth > innerWidth + 1)
    found.push(`horizontal overflow: ${page.scrollWidth}px at ${innerWidth}px`);
  const boxes = document.querySelectorAll(
    'button, a, select, .nav-item, .rail-link, .entry, .sheet, .inspector, .queue, .worktop, .rail, .group, .chip',
  );
  for (const box of boxes) {
    if (!shown(box)) continue;
    const b = box.getBoundingClientRect();
    for (const child of box.querySelectorAll(':scope > *')) {
      if (!shown(child)) continue;
      const c = child.getBoundingClientRect();
      const over = Math.max(c.right - b.right, b.left - c.left);
      if (over > 1)
        found.push(
          `${name(child)} "${label(child)}" sai de ${name(box)} "${label(box)}" por ${Math.round(over)}px`,
        );
    }
  }
  for (const text of document.querySelectorAll('.nav-item .label, .rail-link .rail-text')) {
    if (shown(text) && text.scrollWidth > text.clientWidth + 1)
      soft.push(`"${label(text)}" truncated with ellipsis`);
  }
  return { found, soft };
}

const { browser, url, close: stopDashboard } = await dashboard();
try {
  for (const locale of ['en-US', 'pt-BR'])
    for (const width of widths) {
      const schemes: ('light' | 'dark')[] =
        width === 1280 || width === 390 ? ['light', 'dark'] : ['light'];
      for (const scheme of schemes) {
        const phone = width <= 430;
        const context = await browser.newContext({
          viewport: { width, height: phone ? 844 : 860 },
          deviceScaleFactor: 1,
          isMobile: phone,
          hasTouch: phone,
          colorScheme: scheme,
          locale,
          timezoneId: 'America/Sao_Paulo',
        });
        const page = await context.newPage();
        await page.goto(url);
        await page.waitForSelector('#feed [data-key]');
        const check = async (state: string) => {
          await page.waitForTimeout(250);
          const tag = `${locale}-${width}-${scheme}-${state}`;
          await page.screenshot({ path: join(shots, tag + '.png'), fullPage: true });
          const { found, soft } = await page.evaluate(measure);
          for (const f of found) problems.push(`${tag}: ${f}`);
          // A menu name may end in an ellipsis on a narrow screen, never from 1024px up.
          for (const s of soft) (width >= 1024 ? problems : warnings).push(`${tag}: ${s}`);
        };
        const close = async () => {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(150);
        };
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
        for (const id of ['connections', 'trophies', 'source', 'prompts']) {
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
  await stopDashboard();
}

for (const w of warnings) console.log('warning: ' + w);
if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} layout issue(s). Screenshots in layout-shots/.`);
  process.exit(1);
}
console.log(`Both languages passed at ${widths.length} widths. Screenshots in layout-shots/.`);
