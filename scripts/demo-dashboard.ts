// Takes the dashboard pictures in docs/demo from the embedded dashboard, which holds only fictional data.
// Needs Playwright with Chromium and ffmpeg; the "Demos" workflow installs both. Not a runtime dependency.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dashboard, root } from './native-demo.ts';

const out = join(root, 'docs', 'demo');
const frames = mkdtempSync(join(tmpdir(), 'diffround-frames-'));
mkdirSync(out, { recursive: true });

const { browser, url, close: stopDashboard } = await dashboard();
try {
  const open = async (
    options: import('../apps/dashboard/node_modules/playwright-core').BrowserContextOptions = {},
  ) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
      locale: 'en-US',
      timezoneId: 'America/Sao_Paulo',
      ...options,
    });
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('#feed [data-key]');
    return { context, page };
  };
  const settle = (page: import('../apps/dashboard/node_modules/playwright-core').Page) =>
    page.waitForTimeout(400);

  // A short walk through the main flow, one frame per step, for the GIF.
  {
    const { context, page } = await open({ deviceScaleFactor: 1 });
    let n = 0;
    const frame = async (hold = 1) => {
      await settle(page);
      for (let i = 0; i < hold; i++)
        await page.screenshot({ path: join(frames, `f${String(n++).padStart(3, '0')}.png`) });
    };
    await frame(3);
    await page.locator('#feed [data-key]').nth(1).click();
    await frame(2);
    await page.locator('#next').click();
    await frame(2);
    await page.locator('#nav [data-view]').nth(1).click();
    await frame(2);
    await page.locator('[data-action="packet"]').first().click();
    await frame(2);
    await page.locator('#agent-folder').fill('/home/voce/code/api');
    await frame(3);
    await page.keyboard.press('Escape');
    await page.locator('#nav [data-view]').nth(0).click();
    await frame(2);
    await context.close();
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-framerate',
      '2',
      '-i',
      join(frames, 'f%03d.png'),
      '-vf',
      'fps=2,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4',
      join(out, 'dashboard.gif'),
    ]);
    console.log('docs/demo/dashboard.gif');
  }

  // Still pictures: the queue, a change open, the agent context, connecting, the dark theme and a phone.
  {
    const { context, page } = await open();
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard.png') });
    await page.locator('[data-action="packet"]').first().click();
    await page.locator('#agent-folder').fill('/home/voce/code/api');
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-agent.png') });
    await page.keyboard.press('Escape');
    // Starting the review that came back unlocks the first trophies.
    await page.locator('#inspector [data-action="take"]').first().click();
    await settle(page);
    await page.locator('#trophies').click();
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-trophies.png') });
    await context.close();
    console.log(
      'docs/demo/dashboard.png\ndocs/demo/dashboard-agent.png\ndocs/demo/dashboard-trophies.png',
    );
  }
  // Connecting without a terminal: only fictional repositories in demo mode.
  {
    const { context, page } = await open();
    await page.locator('#connections').click();
    await page.getByText('Sample repositories').waitFor();
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-connect.png') });
    await context.close();
    console.log('docs/demo/dashboard-connect.png');
  }
  // Entrar com GitHub: the demo shows a pretend code; nothing goes to GitHub.
  {
    const { context, page } = await open();
    await page.locator('#connections').click();
    await page.locator('[data-action="device-start"]').click();
    await page.locator('#device-code').waitFor();
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-github-login.png') });
    await context.close();
    console.log('docs/demo/dashboard-github-login.png');
  }
  {
    const { context, page } = await open({ colorScheme: 'dark' });
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-dark.png') });
    await context.close();
    console.log('docs/demo/dashboard-dark.png');
  }
  {
    const { context, page } = await open({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await settle(page);
    await page.screenshot({ path: join(out, 'dashboard-phone.png') });
    await context.close();
    console.log('docs/demo/dashboard-phone.png');
  }
} finally {
  await stopDashboard();
  rmSync(frames, { recursive: true, force: true });
}
