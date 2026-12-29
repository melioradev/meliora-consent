// Browser tests for Meliora Consent.
// Every page is served with a strict CSP; CSP violations and page errors fail the test.
const {test, expect} = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const fs = require('node:fs');
const path = require('node:path');

const {version: VERSION} = require('../package.json');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const LANGS = ['en', 'ar', 'zh', 'fr', 'de', 'he', 'it', 'ru', 'es', 'uk'];
const GATED = /\/demo\/(analytics|analytics-init|marketing|functional)\.js|\/demo\/embed\.html/;
const PANEL = '/tests/fixtures/panel.html';
const banner = page => page.locator('.mc-banner');
const dialog = page => page.locator('#mc-dialog');
const ran = page => page.evaluate(() => window.__demoRan || []);
const cookieNames = async page => (await page.context().cookies()).map(c => c.name).sort();
const dataLayer = page => page.evaluate(() => (window.dataLayer || []).map(e => (e && typeof e === 'object' && !Array.isArray(e) && 'length' in e ? Array.from(e) : e)));
const record = page => page.evaluate(() => JSON.parse(localStorage.getItem('meliora.consent')));
const ALL_ON = ['analytics', 'analytics-init', 'marketing', 'functional'];

async function axe(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))));
  const result = await new AxeBuilder({page}).withTags(TAGS).analyze();
  expect(result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
}
function trackGated(page) {
  const hits = [];
  page.on('request', request => { if (GATED.test(request.url())) hits.push(new URL(request.url()).pathname); });
  return hits;
}
const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI} ${e.target && e.target.nodeName}`));
  });
  page.__errors = [];
  page.on('pageerror', error => page.__errors.push(String(error)));
});
// WebKit reports a style-src-attr violation for every <select> under a strict CSP, even one written in plain HTML with no
// script on the page (WebKit 27.2; Chromium and Firefox don't). The accessibility panel's language menu is a <select>.
const webkitSelect = (browserName, report) => browserName === 'webkit' && report === 'style-src-attr inline SELECT';
test.afterEach(async ({page, browserName}) => {
  expect(page.__errors).toEqual([]);
  const csp = await page.evaluate(() => window.__csp || []).catch(() => []);
  expect(csp.filter(report => !webkitSelect(browserName, report))).toEqual([]);
});

/* ---------- nothing before a choice ---------- */

test('nothing optional loads before a choice, or after Reject all and a reload', async ({page}) => {
  const hits = trackGated(page);
  await page.goto('/');
  await expect(banner(page)).toBeVisible();
  await expect(page.locator('.mc-embed')).toBeVisible();
  await page.waitForTimeout(300);
  expect(hits).toEqual([]);
  expect(await ran(page)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.dataset.consent)).toBe('');
  await banner(page).getByRole('button', {name: 'Reject all'}).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator('.mc-status')).toHaveText('Cookie choices saved');
  expect(await record(page)).toMatchObject({v: 1, policy: '2026-11-15', method: 'reject-all', gpc: false, choices: {functional: false, analytics: false, marketing: false}});
  await page.reload();
  await page.waitForTimeout(300);
  await expect(banner(page)).toHaveCount(0);
  expect(hits).toEqual([]);
  expect(await cookieNames(page)).toEqual([]);
});

test('no optional categories configured: no banner, no extra markup, the footer button stays hidden', async ({page}) => {
  await page.goto('/tests/fixtures/none.html');
  await page.waitForLoadState('load');
  expect(await page.locator('.mc').count()).toBe(0);
  await expect(page.locator('[data-consent-open]')).toBeHidden();
  expect(await page.evaluate(() => [typeof window.MelioraConsent, typeof window.dataLayer, 'consent' in document.documentElement.dataset])).toEqual(['undefined', 'undefined', false]);
});

/* ---------- accepting ---------- */

test('Accept all releases the tags in document order, after the Consent Mode default', async ({page}) => {
  await page.goto('/');
  const initial = await dataLayer(page);
  expect(initial[0]).toEqual(['consent', 'default', {
    functionality_storage: 'denied', personalization_storage: 'denied', analytics_storage: 'denied',
    ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', security_storage: 'granted', wait_for_update: 500,
  }]);
  expect(initial[1]).toEqual(['set', 'ads_data_redaction', true]);
  expect(initial.some(e => Array.isArray(e) && e[1] === 'update')).toBe(false);

  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  const after = await dataLayer(page);
  expect(after).toContainEqual(['consent', 'update', {
    functionality_storage: 'granted', personalization_storage: 'granted', analytics_storage: 'granted',
    ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted',
  }]);
  expect(after).toContainEqual({event: 'meliora_consent_update', meliora_consent: {functional: true, analytics: true, marketing: true}});
  expect(await page.evaluate(() => document.documentElement.dataset.consent)).toBe('functional analytics marketing');
  await expect(page.frameLocator('iframe[title="Product demo video"]').locator('body')).toContainText('Embedded content loaded');
  await expect(page.locator('.mc-embed')).toHaveCount(0);
  expect(await record(page)).toMatchObject({method: 'accept-all', choices: {functional: true, analytics: true, marketing: true}});

  // On the next page the stored choice applies before any tag: default first, then update, then the tags.
  await page.reload();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  const reloaded = await dataLayer(page);
  expect(reloaded[0][1]).toBe('default');
  expect(reloaded.findIndex(e => Array.isArray(e) && e[1] === 'update')).toBeGreaterThan(0);
  await expect(banner(page)).toHaveCount(0);
});

test('every cookie set after Accept all is declared in the config', async ({page}) => {
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  const declared = await page.evaluate(() => {
    const c = window.MelioraConsentConfig;
    return [...(c.necessary?.cookies || []), ...Object.values(c.categories).flatMap(x => x.cookies || [])].flatMap(x => x.name.split(/\s*,\s*/));
  });
  const names = await cookieNames(page);
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter(n => !declared.some(d => (d.endsWith('*') ? n.startsWith(d.slice(0, -1)) : n === d)))).toEqual([]);
});

/* ---------- choosing and withdrawing ---------- */

test('Choose cookies: switches start off, Save stores only what was turned on', async ({page}) => {
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Choose cookies'}).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#mc-dialog-title')).toBeFocused();
  for (const name of ['Functional', 'Analytics', 'Marketing']) await expect(dialog(page).getByRole('button', {name, exact: true})).toHaveAttribute('aria-pressed', 'false');
  await expect(dialog(page).getByText('Always on')).toBeVisible();
  await dialog(page).getByRole('button', {name: 'Analytics', exact: true}).click();
  await dialog(page).getByRole('button', {name: 'Save choices'}).click();
  await expect(dialog(page)).toBeHidden();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();
  await expect.poll(() => ran(page)).toEqual(['analytics', 'analytics-init']);
  expect(await record(page)).toMatchObject({method: 'custom', choices: {functional: false, analytics: true, marketing: false}});
});

test('withdrawing reloads the page, deletes declared cookies and storage, and the tags stay off', async ({page}) => {
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  expect(await cookieNames(page)).toEqual(['_demo_ads', '_demo_ga', '_demo_ga_A1B2']);
  expect(await page.evaluate(() => localStorage.getItem('demo.chat'))).toBe('open');

  await page.locator('footer [data-consent-open]').click();
  for (const name of ['Analytics', 'Functional']) {
    const toggle = dialog(page).getByRole('button', {name, exact: true});
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  }
  await page.evaluate(() => { window.__beforeReload = true; });
  await dialog(page).getByRole('button', {name: 'Save choices'}).click();
  // Wait for the reload itself (the marker is gone), then for the remaining tag.
  await expect.poll(() => page.evaluate(() => !window.__beforeReload && (window.__demoRan || []).join()).catch(() => false)).toBe('marketing');
  await page.waitForLoadState('load');
  expect(await cookieNames(page)).toEqual(['_demo_ads']);
  expect(await page.evaluate(() => localStorage.getItem('demo.chat'))).toBeNull();
  expect(await record(page)).toMatchObject({method: 'custom', choices: {functional: false, analytics: false, marketing: true}});
});

test('Esc and the close button close the dialog without saving; focus returns to the opener', async ({page}) => {
  await page.goto('/');
  const footerButton = page.locator('footer [data-consent-open]');
  await expect(footerButton).toBeVisible();
  await footerButton.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#mc-dialog-title')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog(page).getByRole('button', {name: 'Close'})).toBeFocused();
  await dialog(page).getByRole('button', {name: 'Analytics', exact: true}).click();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(footerButton).toBeFocused();
  await expect(banner(page)).toBeVisible();
  expect(await record(page)).toBeNull();
  await footerButton.click();
  await expect(dialog(page).getByRole('button', {name: 'Analytics', exact: true})).toHaveAttribute('aria-pressed', 'false');
  await dialog(page).getByRole('button', {name: 'Close'}).click();
  await expect(dialog(page)).toBeHidden();
  await expect(footerButton).toBeFocused();
});

test('an embed placeholder loads the embed after consent for its category only', async ({page}) => {
  await page.goto('/');
  const box = page.locator('.mc-embed');
  await expect(box).toHaveAttribute('aria-label', 'Product demo video');
  await expect(box).toContainText('This content is from Example Video. Showing it allows marketing cookies.');
  await box.getByRole('button', {name: 'Allow marketing cookies and show'}).click();
  await expect(page.frameLocator('iframe[title="Product demo video"]').locator('body')).toContainText('Embedded content loaded');
  await expect(banner(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.MelioraConsent.get())).toEqual({functional: false, analytics: false, marketing: true});
  expect(await record(page)).toMatchObject({method: 'embed'});
  await expect.poll(() => ran(page)).toEqual(['marketing']);
});

/* ---------- signals, storage and renewal ---------- */

test('Global Privacy Control keeps marketing off after Accept all; its own switch can still turn it on', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', {get: () => true, configurable: true}));
  await page.goto('/');
  await expect(banner(page).locator('.mc-gpc')).toHaveText('Your browser asked sites not to sell or share your data, so marketing cookies are off.');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(['analytics', 'analytics-init', 'functional']);
  expect(await record(page)).toMatchObject({method: 'accept-all', gpc: true, choices: {functional: true, analytics: true, marketing: false}});
  await expect(page.locator('.mc-embed')).toBeVisible();

  await page.locator('footer [data-consent-open]').click();
  const marketing = dialog(page).getByRole('button', {name: 'Marketing', exact: true});
  await expect(marketing).toHaveAttribute('aria-pressed', 'false');
  await marketing.click();
  await dialog(page).getByRole('button', {name: 'Save choices'}).click();
  await expect.poll(() => ran(page)).toEqual(['analytics', 'analytics-init', 'functional', 'marketing']);
});

test('storage blocked: no errors, and the banner comes back on the next page', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Blocked', 'SecurityError'); }, configurable: true}));
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  await expect(banner(page)).toHaveCount(0);
  await page.reload();
  await expect(banner(page)).toBeVisible();
  await page.waitForTimeout(200);
  expect(await ran(page)).toEqual([]);
});

test('the banner asks again after a policy change or when the choice is too old', async ({page}) => {
  const stored = (policy, daysAgo) => page.addInitScript(([p, d]) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('meliora.consent', JSON.stringify({v: 1, id: 'x', policy: p, ts: new Date(Date.now() - d * 864e5).toISOString(), method: 'accept-all', gpc: false, choices: {functional: true, analytics: true, marketing: true}}));
  }, [policy, daysAgo]);
  await stored('2026-01-01', 1);
  await page.goto('/');
  await expect(banner(page)).toBeVisible();
  expect(await ran(page)).toEqual([]);

  const old = await page.context().newPage();
  old.__errors = [];
  await old.addInitScript(() => localStorage.setItem('meliora.consent', JSON.stringify({v: 1, id: 'y', policy: '2026-11-15', ts: new Date(Date.now() - 400 * 864e5).toISOString(), method: 'accept-all', gpc: false, choices: {functional: true, analytics: true, marketing: true}})));
  await old.goto('/');
  await expect(old.locator('.mc-banner')).toBeVisible();

  const fresh = await page.context().newPage();
  await fresh.addInitScript(() => localStorage.setItem('meliora.consent', JSON.stringify({v: 1, id: 'z', policy: '2026-11-15', ts: new Date().toISOString(), method: 'reject-all', gpc: false, choices: {functional: false, analytics: false, marketing: false}})));
  await fresh.goto('/');
  await fresh.waitForTimeout(200);
  await expect(fresh.locator('.mc-banner')).toHaveCount(0);
});

test('the optional consent log receives the choice without IP address or user agent', async ({page}) => {
  await page.goto('/tests/fixtures/log.html');
  await banner(page).getByRole('button', {name: 'Reject all'}).click();
  await expect.poll(async () => (await page.request.get('/api/consent')).json()).toMatchObject({method: 'reject-all', policy: '2026-11-15', gpc: false});
  const logged = await (await page.request.get('/api/consent')).json();
  expect(Object.keys(logged).sort()).toEqual(['choices', 'gpc', 'id', 'method', 'policy', 'ts']);
});

test('API: get, has, open and reset', async ({page}) => {
  await page.goto('/');
  expect(await page.evaluate(() => [window.MelioraConsent.get(), window.MelioraConsent.has('analytics')])).toEqual([null, false]);
  await page.evaluate(() => window.MelioraConsent.open());
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', {name: 'Accept all'}).click();
  expect(await page.evaluate(() => [window.MelioraConsent.has('analytics'), window.MelioraConsent.get()])).toEqual([true, {functional: true, analytics: true, marketing: true}]);
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => window.MelioraConsent.reset())]);
  await expect(banner(page)).toBeVisible();
  expect(await cookieNames(page)).toEqual([]);
  expect(await ran(page)).toEqual([]);
});

/* ---------- a "no" holds: leftovers, other tabs, subdomains, mistakes in the tags ---------- */

const YES = {functional: true, analytics: true, marketing: true};
const seed = (page, values) => page.addInitScript(v => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.setItem('meliora.consent', JSON.stringify({v: 1, id: 'x', policy: '2026-11-15', ts: new Date().toISOString(), method: 'accept-all', gpc: false, ...v}));
}, values);

test('asked again after a policy change, Reject all removes the cookies the earlier yes left behind', async ({page}) => {
  await page.context().addCookies([
    {name: '_demo_ga', value: '1', url: 'http://127.0.0.1:8790'}, {name: '_demo_ga_X', value: '1', url: 'http://127.0.0.1:8790'},
    {name: 'session', value: '1', url: 'http://127.0.0.1:8790'},
  ]);
  await seed(page, {policy: 'older', choices: YES});
  await page.addInitScript(() => localStorage.setItem('demo.chat', 'open'));
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Reject all'}).click();
  await expect(banner(page)).toHaveCount(0);
  expect(await cookieNames(page)).toEqual(['session']);
  expect(await page.evaluate(() => localStorage.getItem('demo.chat'))).toBeNull();
});

test('a category added to the config asks again, and nothing runs meanwhile', async ({page}) => {
  await seed(page, {choices: {analytics: true, marketing: true}});
  const hits = trackGated(page);
  await page.goto('/');
  await expect(banner(page)).toBeVisible();
  expect(await page.evaluate(() => [window.MelioraConsent.get(), document.documentElement.dataset.consent])).toEqual([null, '']);
  expect(hits).toEqual([]);
});

test('withdrawing tells Google’s tags first, and a cookie written while the page unloads is gone too', async ({page}) => {
  await seed(page, {choices: YES});
  await page.addInitScript(() => {
    if (sessionStorage.getItem('withdrawn')) return;
    addEventListener('pagehide', () => { document.cookie = '_demo_ga=late; path=/'; });
    document.addEventListener('meliora-consent', () => sessionStorage.setItem('withdrawn', JSON.stringify([...window.dataLayer].map(e => (e.length ? [...e] : e)))));
  });
  await page.goto('/');
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  await page.locator('footer [data-consent-open]').click();
  await Promise.all([page.waitForEvent('load'), dialog(page).getByRole('button', {name: 'Reject all'}).click()]);
  const sent = JSON.parse(await page.evaluate(() => sessionStorage.getItem('withdrawn')));
  expect(sent.at(-2).slice(0, 2)).toEqual(['consent', 'update']);
  expect(Object.values(sent.at(-2)[2])).toEqual(Array(6).fill('denied'));
  expect(sent.at(-1)).toEqual({event: 'meliora_consent_update', meliora_consent: {functional: false, analytics: false, marketing: false}});
  expect(await cookieNames(page)).toEqual([]);
  expect(await ran(page)).toEqual([]);
});

test('a cookie that is also necessary, or in a category that stays on, is kept', async ({page}) => {
  await page.route('**/demo/config.js', route => route.fulfill({contentType: 'text/javascript', body: `window.MelioraConsentConfig = {
    necessary: {cookies: [{name: 'basket'}]},
    categories: {analytics: {cookies: [{name: 'shared, own_a'}]}, marketing: {cookies: [{name: 'basket, shared, own_m*'}]}}};`}));
  await page.context().addCookies(['basket', 'shared', 'own_a', 'own_m1'].map(name => ({name, value: '1', url: 'http://127.0.0.1:8790'})));
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Choose cookies'}).click();
  await dialog(page).getByRole('button', {name: 'Analytics', exact: true}).click();
  await dialog(page).getByRole('button', {name: 'Save choices'}).click();
  await expect(banner(page)).toHaveCount(0);
  expect((await cookieNames(page)).filter(n => !n.startsWith('_demo'))).toEqual(['basket', 'own_a', 'shared']);
});

test('two tabs: a choice in one applies in the other, and so does withdrawing it', async ({page}) => {
  await page.goto('/');
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(other.locator('.mc-banner')).toBeVisible();
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect(other.locator('.mc-banner')).toHaveCount(0);
  await expect.poll(() => ran(other)).toEqual(ALL_ON);
  expect(await other.evaluate(() => window.MelioraConsent.get())).toEqual(YES);

  await other.evaluate(() => { window.__beforeReload = true; });
  await page.locator('footer [data-consent-open]').click();
  await dialog(page).getByRole('button', {name: 'Reject all'}).click();
  await expect.poll(() => other.evaluate(() => !window.__beforeReload && document.readyState).catch(() => false)).toBe('complete');
  await expect(other.locator('.mc-embed')).toBeVisible();
  expect(await ran(other)).toEqual([]);
  await page.waitForFunction(() => window.MelioraConsent);
  expect(await cookieNames(page)).toEqual([]);
});

test('two tabs: withdrawing in one doesn’t reload the other while it has unsaved input', async ({page}) => {
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(ALL_ON);
  const other = await page.context().newPage();
  const form = '/tests/fixtures/form.html';
  const YES_AGAIN = () => page.evaluate(() => { // a new yes, saved by the first tab
    const old = JSON.parse(localStorage.getItem('meliora.consent'));
    localStorage.setItem('meliora.consent', JSON.stringify({...old, ts: new Date().toISOString(), choices: {functional: true, analytics: true, marketing: true}}));
  });
  const withdraw = () => page.evaluate(() => {
    const old = JSON.parse(localStorage.getItem('meliora.consent'));
    localStorage.setItem('meliora.consent', JSON.stringify({...old, ts: new Date().toISOString(), choices: {functional: true, analytics: false, marketing: false}}));
  });
  const cases = {
    'nothing': [async () => {}, true],
    'text': [() => other.fill('#text', 'half a message'), false],
    'a textarea': [() => other.fill('#area', 'half a message'), false],
    'a select': [() => other.selectOption('#choice', 'b'), false],
    'a checkbox': [() => other.check('#check'), false],
    'a radio button': [() => other.check('#radio'), false],
    'editable content': [() => other.locator('#rich').pressSequentially('hi'), false],
    'a framework that moves the default along': [async () => { await other.fill('#text', 'typed'); await other.evaluate(() => { document.querySelector('#text').defaultValue = 'typed'; }); }, false],
    'text the browser put back': [() => other.evaluate(() => { document.querySelector('#text').value = 'restored'; }), false],
    'a select the browser put back': [() => other.evaluate(() => { document.querySelector('#choice').selectedIndex = 2; }), false],
    'a sent form': [async () => { await other.fill('#text', 'typed'); await other.evaluate(() => { document.querySelector('#text').defaultValue = 'typed'; addEventListener('submit', e => e.preventDefault()); }); await other.click('#send'); }, true],
  };
  for (const [name, [edit, reloads]] of Object.entries(cases)) {
    await YES_AGAIN();
    await other.goto(form);
    await expect.poll(() => ran(other), name).toEqual(['analytics']);
    await edit();
    const before = await other.evaluate(() => { window.__samePage = true; return [document.querySelector('#text').value, document.querySelector('#rich').textContent]; });
    await withdraw();
    await expect.poll(() => other.evaluate(() => window.MelioraConsent?.has('analytics')).catch(() => null), name).toBe(false);
    await other.waitForTimeout(250);
    expect(await other.evaluate(() => !window.__samePage), `${name}: reloaded`).toBe(reloads);
    expect(await cookieNames(page), name).toEqual([]);
    expect(await other.evaluate(() => document.documentElement.dataset.consent), name).toBe('functional');
    if (reloads) { expect(await ran(other), name).toEqual([]); continue; }
    expect(await other.evaluate(() => [document.querySelector('#text').value, document.querySelector('#rich').textContent]), name).toEqual(before);
    expect(await other.evaluate(() => window.dataLayer.filter(e => e[0] === 'consent').at(-1)[2].analytics_storage), name).toBe('denied');
    await other.reload();
    await other.waitForFunction(() => window.MelioraConsent);
    expect(await ran(other), `${name}: clean on the next load`).toEqual([]);
  }
});

test('back from the back/forward cache: the page follows the choice made meanwhile', async ({page}) => {
  await page.goto('/');
  await expect(banner(page)).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('meliora.consent', JSON.stringify({v: 1, id: 'x', policy: '2026-11-15', ts: new Date().toISOString(), method: 'custom', gpc: false, choices: {functional: false, analytics: true, marketing: false}}));
    dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
  });
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => ran(page)).toEqual(['analytics', 'analytics-init']);
});

test('with cookieDomain, withdrawing on one subdomain wins over an older yes on another', async ({page}) => {
  await page.route('http://*.example.test/**', async route => {
    const {pathname, search} = new URL(route.request().url());
    await route.fulfill({response: await page.request.get(`${pathname}${search}`)});
  });
  await page.goto('http://shop.example.test/tests/fixtures/shared.html');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(['analytics']);
  await page.goto('http://blog.example.test/tests/fixtures/shared.html');
  await expect.poll(() => ran(page)).toEqual(['analytics']); // the choice is shared
  await expect(banner(page)).toHaveCount(0);
  await page.locator('footer [data-consent-open]').click();
  await Promise.all([page.waitForEvent('load'), dialog(page).getByRole('button', {name: 'Reject all'}).click()]);
  await page.goto('http://shop.example.test/tests/fixtures/shared.html');
  await page.waitForFunction(() => window.MelioraConsent);
  expect(await page.evaluate(() => window.MelioraConsent.get())).toEqual({analytics: false});
  expect(await ran(page)).toEqual([]);
  await expect(banner(page)).toHaveCount(0);
});

test('a tag without a category, or with one that isn’t configured, stays blocked and never takes the visitor’s choice', async ({page}) => {
  const hits = trackGated(page);
  const warnings = [];
  page.on('console', message => { if (message.type() === 'warning' && message.text().startsWith('Meliora Consent')) warnings.push(message.text()); });
  await page.goto('/tests/fixtures/mistakes.html');
  await expect(banner(page)).toBeVisible();
  expect(hits).toEqual([]);
  expect(warnings).toHaveLength(5);
  const box = page.locator('.mc-embed').first();
  await expect(box).toContainText('Showing it allows marketing cookies.');
  await expect(box.getByRole('button')).toHaveText(['Cookie settings']);
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect(banner(page)).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(hits).toEqual([]);
  expect(await ran(page)).toEqual([]);
});

test('storage and cookies both blocked (a sandboxed frame): a choice still works for the page view', async ({page}) => {
  await page.route('**/tests/fixtures/sandbox.html', route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sandbox</title></head><body><iframe sandbox="allow-scripts" title="Site" src="/tests/fixtures/shared.html" width="900" height="600"></iframe></body></html>'}));
  await page.goto('/tests/fixtures/sandbox.html');
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', {name: 'Reject all'}).click();
  await expect(frame.locator('.mc-banner')).toHaveCount(0);
  await expect(frame.locator('.mc-status')).toHaveText('Cookie choices saved');
});

test('Global Privacy Control: Accept all doesn’t undo marketing that its own switch turned on', async ({page}) => {
  await page.goto('/?gpc=1');
  await banner(page).getByRole('button', {name: 'Choose cookies'}).click();
  await expect(dialog(page).locator('.mc-gpc')).toBeVisible();
  await dialog(page).getByRole('button', {name: 'Marketing', exact: true}).click();
  await dialog(page).getByRole('button', {name: 'Save choices'}).click();
  await expect.poll(() => ran(page)).toEqual(['marketing']);
  await page.locator('footer [data-consent-open]').click();
  await expect(dialog(page).locator('.mc-gpc')).toBeHidden(); // "marketing cookies are off" would be wrong now
  await dialog(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(['marketing', 'analytics', 'analytics-init', 'functional']);
  expect(await page.evaluate(() => window.MelioraConsent.get())).toEqual(YES);
});

test('a Content-Security-Policy with nonces: the stylesheet and inline tags get the script’s nonce', async ({page}) => {
  await page.route('**/tests/fixtures/nonce.html', route => route.fulfill({
    contentType: 'text/html', headers: {'Content-Security-Policy': "default-src 'none'; script-src 'nonce-abc'; style-src 'nonce-abc'; img-src 'self'"},
    body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nonce</title><script nonce="abc" src="/dist/meliora-consent.js" data-categories="analytics"></script>'
      + '<script nonce="abc" type="text/plain" data-consent="analytics">window.__demoRan = ["inline"];</script></head><body><main id="main"><h1>Nonce</h1></main></body></html>',
  }));
  await page.goto('/tests/fixtures/nonce.html');
  await expect(banner(page)).toHaveCSS('position', 'fixed');
  expect(await ran(page)).toEqual([]);
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect.poll(() => ran(page)).toEqual(['inline']);
});

test('the example consent-log Worker stores a good record and refuses the rest', async () => {
  const {handleConsentLog} = await import('../examples/consent-log-worker.mjs');
  const stored = [];
  const env = {CONSENT_DB: {prepare: () => ({bind: (...values) => ({run: async () => { stored.push(values); }})})}};
  const good = {id: '5f0c0000-0000-4000-8000-000000000000', policy: '1', ts: '2026-11-15T12:00:00.000Z', method: 'custom', gpc: false, choices: {analytics: true}};
  const post = (body, headers = {}) => handleConsentLog(new Request('https://example.test/api/consent', {method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers}), env).then(r => r.status);
  expect(await post(good, {Origin: 'https://example.test'})).toBe(204);
  expect(stored).toEqual([[good.id, '1', good.ts, 'custom', '{"analytics":true}', 0]]);
  expect(await post(good, {Origin: 'https://other.test'})).toBe(403);
  expect(await post({...good, extra: 'x'.repeat(3000)})).toBe(413); // no Content-Length on this request
  for (const bad of ['{', 'null', {...good, id: 'me'}, {...good, method: 'other'}, {...good, choices: []}, {...good, choices: {ads: true}}, {...good, ts: 'never'}]) expect(await post(bad)).toBe(400);
  expect((await handleConsentLog(new Request('https://example.test/api/consent'), env)).status).toBe(405);
  expect(stored).toHaveLength(1);
});

/* ---------- accessibility ---------- */

for (const [where, scheme] of [['/', 'light'], ['/?lang=he', 'light'], ['/', 'dark'], ['/?lang=ar', 'dark'], ['/he/', 'light'], ['/he/', 'dark']]) {
  test(`axe: page, banner and dialog have no WCAG 2.1 AA violations (${where}, ${scheme})`, async ({page}) => {
    await page.emulateMedia({colorScheme: scheme});
    await page.goto(where);
    await expect(banner(page)).toBeVisible();
    await axe(page);
    await banner(page).locator('[data-mc="choose"]').click();
    await expect(dialog(page)).toBeVisible();
    await page.evaluate(() => document.querySelectorAll('#mc-dialog details').forEach(d => { d.open = true; }));
    await axe(page);
    await dialog(page).locator('[data-mc="accept"]').click();
    await expect.poll(() => ran(page)).toEqual(ALL_ON);
    await expect(page.locator('.mc-status')).toBeEmpty();
    await axe(page);
  });
}

test('the credit: “Made by Meliora” in every language, with one link, on the name', async ({page}) => {
  for (const lang of LANGS) {
    await page.goto(`/?lang=${lang}`);
    await page.evaluate(() => window.MelioraConsent.open());
    const credit = dialog(page).locator('.mc-credit');
    await expect(credit).toBeVisible();
    await expect(credit).toContainText('Meliora');
    if (lang === 'en') await expect(credit).toHaveText('Made by Meliora');
    expect(await credit.locator('a').evaluateAll(links => links.map(a => [a.textContent, a.getAttribute('href'), a.lang])), lang).toEqual([['Meliora', 'https://melioranovotech.com', 'en']]);
    await expect(dialog(page)).not.toContainText(/Novotech/i);
  }
});

test('every language has every string, with the same placeholders', () => {
  const window = {};
  new Function('window', fs.readFileSync(path.resolve(__dirname, '../src/meliora-consent-i18n.js'), 'utf8'))(window);
  const {order, ...strings} = window.MelioraConsentI18n;
  expect(order).toEqual(LANGS);
  expect(Object.keys(strings).sort()).toEqual([...LANGS].sort());
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${at}${k}.`) : [[at + k, v]]));
  const shape = lang => Object.fromEntries(flat(strings[lang]).filter(([k]) => k !== 'dir').map(([k, v]) => [k, (v.match(/\{\w+\}/g) || []).sort()]));
  for (const lang of LANGS) {
    expect(shape(lang), lang).toEqual(shape('en'));
    for (const [key, value] of flat(strings[lang])) expect(value.trim(), `${lang} ${key}`).not.toBe('');
    expect(strings[lang].dir).toBe(['ar', 'he'].includes(lang) ? 'rtl' : 'ltr');
  }
});

test('Tab and Shift+Tab in the dialog never leave the focus hidden behind its head', async ({page}) => {
  for (const size of [{width: 1280, height: 700}, {width: 320, height: 640}, {width: 320, height: 256}]) {
    await page.setViewportSize(size);
    await page.goto('/');
    await page.evaluate(() => window.MelioraConsent.open());
    await page.evaluate(() => document.querySelectorAll('#mc-dialog details').forEach(d => { d.open = true; }));
    for (const key of ['Shift+Tab', 'Tab']) {
      for (let i = 0; i < 16; i++) {
        await page.keyboard.press(key);
        const hidden = await page.evaluate(async () => {
          const el = document.activeElement;
          if (!el.closest('.mc-body')) return null;
          // Where it is once the dialog has stopped scrolling: WebKit scrolls to the focused element a moment later.
          for (let y = NaN, still = 0; still < 8;) { await new Promise(r => requestAnimationFrame(r)); const {top} = el.getBoundingClientRect(); if (top === y) still++; else { y = top; still = 0; } }
          // At least half of it is on screen, and nothing covers that part. (Firefox doesn't scroll a control that is partly visible.)
          const r = el.getBoundingClientRect(), area = document.querySelector('#mc-dialog').getBoundingClientRect();
          const top = Math.max(r.top, area.top), bottom = Math.min(r.bottom, area.bottom);
          const points = [top + 3, (top + bottom) / 2, bottom - 3].map(y => document.elementFromPoint(r.left + r.width / 2, y));
          return bottom - top >= r.height / 2 && points.every(x => x && (el === x || el.contains(x))) ? null : `${el.textContent.trim()} at ${Math.round(r.top)}`;
        });
        expect(hidden, `${key} at ${size.width}×${size.height}`).toBeNull();
      }
    }
  }
});

// The system font differs from one computer to the next, so the second round forces wide text everywhere: a monospace font
// with the letter spacing of WCAG 1.4.12, in every script. The elements around the banner, the dialog and the placeholder lose
// their own line breaking there, so that the demo page's CSS can't help the banner's.
for (const wide of [false, true]) {
  test(`320px wide with 200% text${wide ? ' in a wide font' : ''}: nothing is cut off sideways, in every language`, async ({page}) => {
    await page.setViewportSize({width: 320, height: 640});
    const cut = [];
    for (const where of ['/he/', ...LANGS.map(lang => `/?lang=${lang}`)]) {
      await page.goto(where);
      await page.evaluate(wide => {
        document.documentElement.style.fontSize = '200%';
        const sheet = document.styleSheets[0];
        if (wide) for (const rule of ['body, body * { font-family: monospace, monospace !important; letter-spacing: .12em !important; }', ':has(> .mc) { overflow-wrap: normal !important; }']) sheet.insertRule(rule, sheet.cssRules.length);
        document.querySelectorAll('details').forEach(d => { d.open = true; });
      }, wide);
      await expect(banner(page)).toHaveClass(/mc-sheet/);
      await expect(page.locator('.mc-embed')).toBeVisible();
      // The page, and every element of the banner, the dialog and the placeholder: its content is no wider than itself.
      const check = async part => cut.push(...(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.mc, .mc *')]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth)
        .map(el => `${el.className || el.localName} ${el.scrollWidth} > ${el.clientWidth}`))).map(x => `${where} ${part}: ${x}`));
      await check('page');
      await page.evaluate(() => window.MelioraConsent.open());
      await page.evaluate(() => document.querySelectorAll('#mc-dialog details').forEach(d => { d.open = true; }));
      await check('dialog');
    }
    expect(cut).toEqual([]);
  });
}

test('forced colors (Windows contrast themes): a switch that is on looks different from one that is off', async ({page, browserName}) => {
  test.skip(browserName === 'webkit', 'WebKit has no forced colors');
  await page.emulateMedia({forcedColors: 'active'});
  await page.goto('/');
  await page.evaluate(() => window.MelioraConsent.open());
  const toggle = dialog(page).getByRole('button', {name: 'Analytics', exact: true});
  const paint = () => toggle.locator('.mc-switch').evaluate(el => {
    const knob = getComputedStyle(el, '::after');
    return {track: getComputedStyle(el).backgroundColor, knob: knob.backgroundColor, left: knob.left};
  });
  const off = await paint();
  await toggle.click();
  await page.evaluate(() => Promise.all(document.getAnimations({subtree: true}).map(a => a.finished)));
  const on = await paint();
  for (const state of [off, on]) expect(state.knob).not.toBe(state.track);
  expect(on.track).not.toBe(off.track);
  expect(on.left).not.toBe(off.left);
});

test('dragging out of the dialog doesn’t close it; a click on the backdrop does', async ({page}) => {
  await page.goto('/');
  await page.evaluate(() => window.MelioraConsent.open());
  const box = await page.locator('#mc-dialog-title').boundingBox();
  await page.mouse.move(box.x + 5, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(20, 20);
  await page.mouse.up();
  await expect(dialog(page)).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(dialog(page)).toBeHidden();
  expect(await record(page)).toBeNull();
});

test('the banner follows the page language and direction, and stays at the physical left', async ({page}) => {
  await page.goto('/?lang=he');
  await expect(banner(page)).toHaveAttribute('dir', 'rtl');
  await expect(banner(page)).toHaveAttribute('lang', 'he');
  await expect(banner(page).getByRole('heading')).toHaveText('עוגיות באתר הזה');
  await expect(banner(page).getByRole('button', {name: 'דחיית הכול'})).toBeVisible();
  const box = await banner(page).boundingBox();
  expect(Math.round(box.x)).toBe(16);
  await page.goto('/?lang=pt');
  await expect(banner(page)).toHaveAttribute('lang', 'en');
  await expect(banner(page)).toHaveAttribute('dir', 'ltr');
});

test('the demo’s snippet builder writes the one-line install from the form', async ({page}) => {
  await page.goto('/');
  const out = page.locator('#snippet-output');
  await expect(out).toContainText('data-policy="/privacy/"');
  await expect(out).toContainText('data-categories="analytics"');
  await page.getByLabel('Hebrew policy URL').fill('/he/privacy/');
  await page.getByLabel('Marketing').check();
  await page.getByLabel('I use Google tags (Consent Mode v2)').uncheck();
  await expect(out).toContainText('data-policy-he="/he/privacy/"');
  await expect(out).toContainText('data-categories="analytics marketing"');
  await expect(out).toContainText('data-consent-mode="false"');
  await expect(out).toContainText(`npm/meliora-consent@${VERSION}/dist/meliora-consent.min.js`);
});

test('bundled under another file name, the script doesn’t guess a stylesheet URL', async ({page}) => {
  const dist = fs.readFileSync(path.resolve(__dirname, '../dist/meliora-consent.js'), 'utf8');
  await page.route('**/tests/fixtures/app-bundle.js', route => route.fulfill({contentType: 'text/javascript', body: dist}));
  await page.route('**/tests/fixtures/bundled.html', route => route.fulfill({contentType: 'text/html', body:
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bundled</title><script src="/demo/config.js"></script><script src="app-bundle.js"></script></head><body><main id="main"><h1>Bundled</h1></main></body></html>'}));
  const requested = [];
  page.on('request', r => requested.push(new URL(r.url()).pathname));
  await page.goto('/tests/fixtures/bundled.html');
  await expect(banner(page)).toBeAttached();
  expect(await page.locator('link[rel="stylesheet"]').count()).toBe(0);
  expect(requested.filter(p => p.endsWith('.css'))).toEqual([]);
});

test('Accept all and Reject all look identical, at any width and in every language', async ({page}) => {
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({width, height: 800});
    for (const lang of LANGS) {
      await page.goto(`/?lang=${lang}`);
      const [accept, reject, choose] = await banner(page).locator('.mc-btn').evaluateAll(buttons => buttons.map(el => {
        const c = getComputedStyle(el), r = el.getBoundingClientRect();
        return {name: el.dataset.mc, top: Math.round(r.top), width: Math.round(r.width), look: [Math.round(r.height), c.backgroundColor, c.color, c.borderTopWidth, c.borderTopColor, c.fontWeight, c.fontSize]};
      }));
      expect([accept.name, reject.name, choose.name]).toEqual(['accept', 'reject', 'choose']);
      expect(reject.look, `${lang} ${width}px`).toEqual(accept.look);
      expect(choose.look.slice(1), `${lang} ${width}px`).toEqual(accept.look.slice(1));
      expect(Math.abs(reject.width - accept.width), `${lang} ${width}px`).toBeLessThanOrEqual(1);
      expect(reject.top, `${lang} ${width}px: side by side`).toBe(accept.top);
    }
  }
});

/* ---------- the demo pages ---------- */

for (const [where, running, blocked] of [['/', 'Running', 'Blocked'], ['/he/', 'פועל', 'חסום']]) {
  test(`${where} shows what runs before and after a choice, and starts again`, async ({page}) => {
    await page.goto(where);
    const states = page.locator('#demo-live [data-tag]');
    await expect(states).toHaveText(Array(4).fill(blocked));
    await expect(page.locator('#demo-reset')).toBeHidden();
    await page.locator('#demo-live summary').click();
    await expect(page.locator('#demo-signals')).toContainText('analytics_storage: denied');
    await banner(page).locator('[data-mc="accept"]').click();
    await expect(states.first()).toHaveText(running);
    await expect(page.locator('#demo-live .is-on')).toHaveCount(4);
    await expect(page.locator('#demo-cookies')).toContainText('_demo_ga');
    await expect(page.locator('#demo-signals')).toContainText('analytics_storage: granted');
    await page.locator('#demo-reset').click();
    await expect(banner(page)).toBeVisible();
    await expect(states).toHaveText(Array(4).fill(blocked));
    expect(await cookieNames(page)).toEqual([]);
  });
}

test('after a choice, a language link shows the banner again in that language', async ({page}) => {
  await page.goto('/');
  await banner(page).getByRole('button', {name: 'Accept all'}).click();
  await expect(banner(page)).toHaveCount(0);
  await page.getByRole('link', {name: 'Deutsch'}).click();
  await expect(banner(page).getByRole('heading')).toHaveText('Cookies auf dieser Website');
  await expect(page.locator('#demo-cookies')).toHaveText('none');
  await page.locator('.chips').getByRole('link', {name: 'עברית'}).click();
  await expect(page).toHaveURL(/\/he\/$/);
  await expect(banner(page).getByRole('heading')).toHaveText('עוגיות באתר הזה');
});

test('the dark colors button changes the page and the banner', async ({page}) => {
  await page.goto('/');
  const background = () => banner(page).evaluate(el => getComputedStyle(el).backgroundColor);
  const light = await background();
  await page.getByRole('button', {name: 'Dark colors'}).click();
  await expect(page.getByRole('button', {name: 'Dark colors'})).toHaveAttribute('aria-pressed', 'true');
  expect(await background()).not.toBe(light);
});

test('the Hebrew page has the same parts as the English one', async ({page}) => {
  const outline = () => page.locator('main').evaluate(main => [...main.querySelectorAll('h1, h2, h3, li, p, label, input, button, a, iframe, [id]')].map(el => `${el.tagName}${el.id ? `#${el.id}` : ''}`));
  await page.goto('/');
  const english = await outline();
  await page.goto('/he/');
  expect(await outline()).toEqual(english);
});

/* ---------- with the accessibility panel ---------- */

test.describe('with the Meliora accessibility panel', () => {
  test('keyboard: skip link, accessibility button, ×, then the banner; a choice moves focus to main', async ({page}) => {
    await page.goto(PANEL);
    await page.waitForLoadState('load');
    await expect(page.locator('.a11y-trigger')).toBeVisible();
    await expect(banner(page)).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.locator('.skip')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.a11y-trigger')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.a11y-hide')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(banner(page).getByRole('link', {name: 'Cookie policy'})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(banner(page).getByRole('button', {name: 'Accept all'})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(banner(page)).toHaveCount(0);
    await expect(page.locator('main')).toBeFocused();
  });

  test('the banner and the accessibility button never overlap', async ({page}) => {
    test.setTimeout(90000);
    const cases = [];
    for (const width of [1280, 800, 640, 480, 375, 320]) for (const scale of [1, 1.5, 2]) cases.push({width, scale, lang: 'en'});
    for (const lang of LANGS) { cases.push({width: 375, scale: 1, lang}); cases.push({width: 1280, scale: 2, lang}); }
    for (const {width, scale, lang} of cases) {
      await page.setViewportSize({width, height: 800});
      await page.goto(`${PANEL}?lang=${lang}`);
      await page.evaluate(s => { localStorage.setItem('meliora.a11y', JSON.stringify({scale: s})); }, scale);
      await page.reload();
      await expect(banner(page)).toBeVisible();
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(`${16 * scale}px`);
      const [b, fab] = await Promise.all([banner(page).boundingBox(), page.locator('.a11y-fab').boundingBox()]);
      expect(intersects(b, fab), `${width}px, ${scale * 100}% text, ${lang}`).toBe(false);
      expect(b.height, `banner height at ${width}px, ${scale * 100}%`).toBeLessThanOrEqual(800 / 2 + 1);
      await page.evaluate(() => localStorage.clear());
    }
  });

  test('the “saved” message is readable and never covers the accessibility button, in every language', async ({page}) => {
    test.setTimeout(90000);
    await page.addInitScript(() => { try { const scale = Number(new URLSearchParams(location.search).get('scale')); localStorage.setItem('meliora.a11y', JSON.stringify({scale})); } catch {} });
    for (const {width, scale} of [{width: 1280, scale: 1}, {width: 375, scale: 1}, {width: 320, scale: 2}]) {
      await page.setViewportSize({width, height: 640});
      for (const lang of LANGS) {
        const where = `${width}px, ${scale * 100}% text, ${lang}`;
        await page.goto(`${PANEL}?lang=${lang}&scale=${scale}`);
        await banner(page).locator('.mc-btn').first().click();
        await expect(page.locator('.mc-status'), where).not.toBeEmpty();
        // All in one go: the message goes away after 2.5 seconds.
        const seen = await page.evaluate(() => {
          const el = document.querySelector('.mc-status');
          const box = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height}; };
          return {
            rem: getComputedStyle(document.documentElement).fontSize, text: el.textContent, message: box(el), button: box(document.querySelector('.a11y-fab')),
            cut: el.scrollWidth > el.clientWidth,
          };
        });
        expect(seen, where).toMatchObject({rem: `${16 * scale}px`, text: expect.stringMatching(/./), cut: false});
        expect(intersects(seen.message, seen.button), where).toBe(false);
        // Large text on a phone: most of the screen's width, not a column of a few letters per line.
        if (scale === 2) expect(seen.message.width, where).toBeGreaterThan(width * .7);
        await page.evaluate(() => localStorage.clear());
      }
    }
  });

  test('320px at 200% text: links focused with Tab are never hidden behind the banner', async ({page}) => {
    test.setTimeout(60000);
    await page.setViewportSize({width: 320, height: 640});
    await page.addInitScript(() => { if (!localStorage.getItem('meliora.a11y')) localStorage.setItem('meliora.a11y', JSON.stringify({scale: 2})); });
    await page.goto(PANEL);
    await expect(banner(page)).toHaveClass(/mc-sheet/);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
    let links = 0;
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let i = 0; i < 24; i++) {
        await page.keyboard.press(key);
        // Where the link is once the page has stopped scrolling (the demo page scrolls smoothly).
        const place = await page.evaluate(async () => {
          for (let y = -1, still = 0; still < 8;) { await new Promise(r => requestAnimationFrame(r)); if (scrollY === y) still++; else { y = scrollY; still = 0; } }
          const el = document.activeElement;
          if (!el.matches('main a')) return null;
          const a = el.getBoundingClientRect(), b = document.querySelector('.mc-banner').getBoundingClientRect();
          return a.top >= -1 && a.bottom <= b.top + 1 ? 'in view' : `${el.textContent}: ${Math.round(a.top)} to ${Math.round(a.bottom)}, banner from ${Math.round(b.top)}`;
        });
        if (place) { links++; expect(place, key).toBe('in view'); }
      }
    }
    expect(links).toBeGreaterThan(20);
  });

  test('one tag each: settings from data- attributes, and each loads its own stylesheet', async ({page}) => {
    await page.addInitScript(() => {
      localStorage.setItem('meliora.a11y', JSON.stringify({contrast: true}));
      document.addEventListener('DOMContentLoaded', () => { window.__early = document.documentElement.className; }, {capture: true, once: true});
    });
    await page.goto('/tests/fixtures/one-line.html');
    await expect(page.locator('.a11y-trigger')).toBeVisible();
    await expect(banner(page)).toBeVisible();
    // Settings from the attributes; the boot parts ran in <head>, before the page was parsed.
    expect(await page.evaluate(() => window.__early)).toContain('a11y-contrast');
    expect(await page.evaluate(() => window.MelioraA11yConfig.statementUrl)).toEqual({default: '/accessibility/', he: '/accessibility/he/'});
    expect(await page.evaluate(() => [Object.keys(window.MelioraConsentState.config.categories), window.MelioraConsentState.config.policyVersion, typeof window.dataLayer])).toEqual([['analytics', 'marketing'], '7', 'undefined']);
    await expect(banner(page).getByRole('link', {name: 'Cookie policy'})).toHaveAttribute('href', '/privacy/');
    await expect(banner(page)).toContainText('analytics and marketing');
    expect(await page.locator('link[rel="stylesheet"]').evaluateAll(links => links.map(l => new URL(l.href).pathname))).toEqual(['/demo/demo.css', '/panel-dist/meliora-a11y.css', '/dist/meliora-consent.css']);
    await axe(page);
    await banner(page).getByRole('button', {name: 'Accept all'}).click();
    await expect.poll(() => ran(page)).toEqual(['analytics']);
  });

  test('one tag each, in Hebrew: per-language links from the attributes', async ({page}) => {
    await page.goto('/tests/fixtures/one-line.html?lang=he');
    await expect(banner(page).getByRole('link', {name: 'מדיניות העוגיות'})).toHaveAttribute('href', '/he/privacy/');
  });

  test('the accessibility menu offers “Cookie settings” and hands focus back correctly', async ({page}) => {
    await page.goto('/tests/fixtures/one-line.html');
    await page.locator('.a11y-trigger').click();
    const panelDialog = page.locator('#a11y-panel');
    await expect(panelDialog).toBeVisible();
    const cookies = panelDialog.getByRole('button', {name: 'Cookie settings'});
    await expect(cookies).toBeVisible();
    await cookies.click();
    await expect(panelDialog).toBeHidden();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#mc-dialog-title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.a11y-trigger')).toBeFocused();
  });

  test('without the banner, the accessibility menu has no “Cookie settings”', async ({page}) => {
    await page.goto('/tests/fixtures/none.html');
    await page.addScriptTag({url: '/panel-dist/meliora-a11y.js'}).catch(() => {});
    await page.waitForFunction(() => window.MelioraA11y);
    await page.evaluate(() => window.MelioraA11y.open());
    await expect(page.locator('#a11y-panel')).toBeVisible();
    await expect(page.locator('#a11y-panel').getByRole('button', {name: 'Cookie settings'})).toHaveCount(0);
  });

  test('the panel’s High contrast setting applies to the banner and the dialog', async ({page}) => {
    await page.addInitScript(() => localStorage.setItem('meliora.a11y', JSON.stringify({contrast: true})));
    await page.goto(PANEL);
    const colors = loc => loc.evaluate(el => { const c = getComputedStyle(el); return [c.backgroundColor, c.color, c.borderTopWidth, c.borderTopColor]; });
    expect(await colors(banner(page))).toEqual(['rgb(255, 255, 255)', 'rgb(0, 0, 0)', '2px', 'rgb(0, 0, 0)']);
    await banner(page).locator('[data-mc="choose"]').click();
    expect(await colors(dialog(page))).toEqual(['rgb(255, 255, 255)', 'rgb(0, 0, 0)', '2px', 'rgb(0, 0, 0)']);
    await axe(page);
  });
});
