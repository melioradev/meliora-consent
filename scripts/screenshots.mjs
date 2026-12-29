// Takes the pictures in docs/screenshots/ again, from the demo page: npm run screenshots
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from '@playwright/test';

const PORT = 8796;
const root = new URL('..', import.meta.url);
const server = spawn(process.execPath, ['tests/server.mjs'], {cwd: root, env: {...process.env, PORT: String(PORT)}, stdio: ['ignore', 'pipe', 'inherit']});
const shots = [
  {name: 'banner-light', width: 1280, height: 720, scheme: 'light', path: '/'},
  {name: 'banner-dark-he', width: 1280, height: 720, scheme: 'dark', path: '/he/'},
  // The whole dialog, down to the "Made by Meliora" credit, with one category turned on.
  {name: 'dialog-light', width: 1280, height: 900, scheme: 'light', path: '/', dialog: 'analytics'},
  // With the accessibility button of Meliora Accessibility, which moves above the banner.
  {name: 'banner-mobile', width: 390, height: 760, scheme: 'light', path: '/', accessibility: true},
];
let browser;
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error(`The demo server stopped. Is port ${PORT} in use?`); })]);
  browser = await chromium.launch();
  for (const shot of shots) {
    const page = await browser.newPage({viewport: {width: shot.width, height: shot.height}, colorScheme: shot.scheme, reducedMotion: 'reduce'});
    await page.goto(`http://127.0.0.1:${PORT}${shot.path}`);
    await page.locator('.mc-banner').waitFor();
    if (shot.dialog) {
      await page.locator('.mc-banner [data-mc="choose"]').click();
      await page.locator(`#mc-dialog [data-cat="${shot.dialog}"]`).click();
      await page.mouse.move(0, 0);
      const credit = await page.locator('.mc-credit').boundingBox();
      if (credit.y + credit.height > shot.height) throw new Error('The credit is outside the picture of the dialog');
    }
    if (shot.accessibility) {
      await page.addScriptTag({url: '/panel-dist/meliora-a11y.js'});
      await page.locator('.a11y-trigger').waitFor();
    }
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(300);
    await page.screenshot({path: new URL(`docs/screenshots/${shot.name}.png`, root).pathname});
    await page.close();
    console.log(`docs/screenshots/${shot.name}.png`);
  }
} finally {
  await browser?.close();
  server.kill();
}
