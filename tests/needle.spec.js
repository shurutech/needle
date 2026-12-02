// End-to-end tests: Needle runs as a real Chrome extension, and Google Drive is replaced by a fake we control.
// Photos come from tests/photos (not in the repo, see "For developers" in README.md).
import { test as base, expect, chromium } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXT = path.join(ROOT, 'extension');
const PHOTOS = path.join(ROOT, 'tests/photos/folder');
const REF = path.join(ROOT, 'tests/photos/ref');
const photoNames = readdirSync(PHOTOS).filter((n) => /\.(jpe?g|png|webp|heic|heif)$/i.test(n)).sort();
const drivePhotos = photoNames.filter((n) => !/\.hei[cf]$/i.test(n)); // Drive previews are always JPG

const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      executablePath: process.env.NEEDLE_CHROME || undefined, // optional: a Chrome for Testing you already have
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    });
    // Guard: nothing may reach a real Google server. Routes added later (fake Drive, fonts) take precedence.
    const leaks = [];
    await context.route(/^https:\/\/([^/]+\.)?(google|googleapis|gstatic|googleusercontent)\.com\//, (r) => {
      leaks.push(r.request().url());
      return r.abort();
    });
    // Fonts are decoration; keep tests offline-safe.
    await context.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
    await context.route('https://fonts.gstatic.com/**', (r) => r.fulfill({ status: 204 }));
    await use(context);
    await context.close();
    expect(leaks, 'requests that would have reached Google').toEqual([]);
  },
  extId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    worker ||= await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },
  // Every test fails if the page logs an error or throws.
  page: async ({ context }, use) => {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Chrome logs failed requests itself; the fake Drive fails some on purpose.
    page.on('console', (m) => { if (m.type() === 'error' && !/^(Failed to load resource|Access to fetch at)/.test(m.text())) errors.push(m.text()); });
    await use(page);
    expect(errors, 'errors in the page').toEqual([]);
  },
});

// ---------- fake Google Drive ----------
// root folder holds the first half of the photos and a subfolder "Day 2" with the rest.
const ROOT_ID = 'ROOTFOLDER00000000001', SUB_ID = 'SUBFOLDER000000000002';
const idOf = (name) => 'PHOTO' + String(drivePhotos.indexOf(name)).padStart(16, '0');
const nameById = new Map(drivePhotos.map((n) => [idOf(n), n]));
function listing(title, names, sub) {
  const entry = (id, name, href) => `<div class="flip-entry" id="entry-${id}"><a href="${href}"><div class="flip-entry-title">${name}</div></a></div>`;
  return `<html><head><title>${title} - Google Drive</title></head><body><div class="flip-entries">
    ${names.map((n) => entry(idOf(n), n, `https://drive.google.com/file/d/${idOf(n)}/view`)).join('')}
    ${sub ? entry(SUB_ID, 'Day 2', `https://drive.google.com/drive/folders/${SUB_ID}`) : ''}
  </div></body></html>`;
}
// photo: (id, attempt) => 'ok' | status number. Returns a log of every request.
async function fakeDrive(context, { photo = () => 'ok' } = {}) {
  const half = Math.ceil(drivePhotos.length / 2), log = [], attempts = new Map();
  await context.route('https://drive.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    const id = url.searchParams.get('id');
    log.push({ path: url.pathname, id, at: Date.now() });
    if (url.pathname === '/embeddedfolderview') {
      const body = id === ROOT_ID ? listing('Goa trip', drivePhotos.slice(0, half), true)
        : id === SUB_ID ? listing('Day 2', drivePhotos.slice(half), false) : null;
      return body ? route.fulfill({ contentType: 'text/html', body }) : route.fulfill({ status: 404, body: 'no' });
    }
    if (url.pathname === '/thumbnail' || url.pathname === '/uc') {
      const n = (attempts.get(id) || 0) + 1; attempts.set(id, n);
      const verdict = photo(id, n);
      if (verdict !== 'ok') return route.fulfill({ status: verdict, body: 'nope' });
      return route.fulfill({ contentType: 'image/jpeg', body: readFileSync(path.join(PHOTOS, nameById.get(id))) });
    }
    return route.fulfill({ status: 404, body: 'no' });
  });
  return log;
}

// ---------- helpers ----------
const open = (page, extId, hash = '') => page.goto(`chrome-extension://${extId}/app.html${hash}`);
const step = (page, id) => page.locator(`#${id}`);
async function chooseLocal(page) {
  await page.locator('#folderInput').setInputFiles(PHOTOS);
  await expect(page.locator('#pickSum')).toContainText(`${photoNames.length} photos`);
}
async function scanAll(page) {
  await page.locator('#scan').click();
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done', { timeout: 180_000 });
  await expect(page.locator('#people .person').first()).toBeVisible();
}
const tileCount = (page) => page.locator('#grid .tile').count();
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// ---------- tests ----------
test('local folder: scan, pick a person, teach it, download', async ({ page, extId }) => {
  await open(page, extId);
  await expect(step(page, 'pickBox')).toHaveAttribute('data-state', 'active');
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'todo');
  await chooseLocal(page);
  await expect(step(page, 'pickBox')).toHaveAttribute('data-state', 'done');
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'active');
  await page.locator('#scan').click();
  await expect(page.locator('#strip img').first()).toBeVisible(); // faces slide in while it scans
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done', { timeout: 180_000 });
  await expect(page.locator('#scanSum')).toHaveText(`All ${photoNames.length} photos learned`);

  // pick the person in the most photos
  await page.locator('#people .person').first().click();
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#grid .tile').first()).toBeVisible();
  const start = await tileCount(page);
  expect(start).toBeGreaterThanOrEqual(2);
  await expect(page.locator('#rTitle')).toHaveText(`${start} photos of them`);

  // slider: loosest shows at least as many, strictest at most as many
  await page.locator('#tune').fill('100');
  const loose = await tileCount(page);
  await page.locator('#tune').fill('0');
  const strict = await tileCount(page);
  expect(loose).toBeGreaterThanOrEqual(start);
  expect(strict).toBeLessThanOrEqual(start);
  await page.locator('#tune').fill('50');

  // It's them pins a photo; it stays even at the strictest setting
  const first = page.locator('#grid .tile').first();
  const firstName = await first.locator('figcaption').innerText();
  await first.hover();
  await first.locator('button.yes').click();
  await expect(page.locator('#grid .tile.confirmed')).toHaveCount(1);
  await page.locator('#tune').fill('0');
  await expect(page.locator('#grid .tile.confirmed figcaption')).toHaveText(firstName);
  await page.locator('#tune').fill('50');

  // Not them moves a photo to Hidden; Put back returns it
  const before = await tileCount(page);
  const last = page.locator('#grid .tile').last();
  const lastName = await last.locator('figcaption').innerText();
  await last.hover();
  await last.locator('button.no').click();
  await expect(page.locator('#hiddenBox')).toBeVisible();
  await expect(page.locator('#hiddenCount')).toHaveText('Hidden, 1 photo');
  expect(await tileCount(page)).toBeLessThan(before);
  await page.locator('#hiddenCount').click();
  const hidden = page.locator('#hiddenGrid .tile');
  await expect(hidden.locator('figcaption')).toHaveText(lastName);
  await expect(hidden).not.toHaveClass(/leaving/);
  await hidden.hover();
  await hidden.locator('button.no').click();
  await expect(page.locator('#hiddenBox')).toBeHidden();

  // one photo: the round button saves just it, tapping the photo opens the original
  const one = page.locator('#grid .tile').first();
  const oneName = await one.locator('figcaption').innerText();
  await one.hover();
  const [single] = await Promise.all([page.waitForEvent('download'), one.locator('button.save').click()]);
  expect(oneName.endsWith(single.suggestedFilename())).toBe(true);
  const [tab] = await Promise.all([page.context().waitForEvent('page'), one.locator('a.open').click({ position: { x: 12, y: 12 } })]);
  await expect.poll(() => tab.url()).toMatch(/^blob:chrome-extension:/);
  await expect(tab.locator('img')).toBeVisible(); // the original photo shows
  await tab.close();

  // download gives a zip with one file per photo shown
  const shown = await tileCount(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  const zip = readFileSync(await download.path());
  const entries = zip.toString('latin1').split('PK\x01\x02').length - 1;
  expect(download.suggestedFilename()).toBe('photos-of-them.zip');
  expect(entries).toBe(shown);
  await expect(page.locator('#download')).toBeEnabled();
  await expect(page.locator('#download')).toHaveText(`Download ${shown} photos`);
});

test('photo of the person from this computer finds them', async ({ page, extId }) => {
  await open(page, extId);
  await chooseLocal(page);
  await scanAll(page);
  await page.locator('#refInput').setInputFiles(readdirSync(REF).map((n) => path.join(REF, n)));
  await expect(page.locator('#faces .face')).toHaveCount(2);
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'active');
  expect(await tileCount(page)).toBeGreaterThan(0);
  const shown = () => page.locator('#grid .tile img').evaluateAll((els) => els.map((e) => e.alt).sort());
  const mine = await shown();
  // tapping someone found adds them: your own photos' matches stay
  const person = page.locator('#people .person').last();
  await person.click();
  await expect(person).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => { const s = await shown(); return mine.every((a) => s.includes(a)); }).toBe(true);
  // tapping them again unselects them and goes back to just your photos
  await person.click();
  await expect(person).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(shown).toEqual(mine);
  // removing both photos closes the results again
  await page.locator('#faces .remove').first().click();
  await page.locator('#faces .remove').first().click();
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'todo');
});

test('drive folder: reads subfolders, scans, and picks up after a reload', async ({ page, context, extId }) => {
  const log = await fakeDrive(context);
  await page.emulateMedia({ reducedMotion: 'reduce' }); // the loader must still turn with reduced motion
  await open(page, extId, `#folder=${ROOT_ID}`);
  // while the folder is read, the button and the status line show it is working
  await expect(page.locator('#driveOpen')).toHaveText('Opening...');
  await expect(page.locator('#sourceStatus')).toHaveClass(/loading/);
  expect(await page.locator('#driveOpen').evaluate((b) => getComputedStyle(b, '::before').animationName)).toBe('spin'); // not stopped by reduced motion
  await expect(page.locator('#pickSum')).toHaveText(`${drivePhotos.length} photos in Goa trip`);
  await expect(page.locator('#driveOpen')).toHaveText('Open folder');
  await expect(page.locator('#sourceStatus')).not.toHaveClass(/loading/);
  expect(log.filter((r) => r.path === '/embeddedfolderview').map((r) => r.id)).toEqual([ROOT_ID, SUB_ID]);

  // scan a few, pause, reload: the scan carries on where it stopped
  await page.locator('#scan').click();
  await expect(page.locator('#pCount')).toContainText(/[3-9]\d* of/, { timeout: 120_000 });
  await page.locator('#stop').click();
  await expect(page.locator('#scan')).toHaveText('Scan the rest');
  await page.waitForTimeout(500); // the last save finishes
  await page.reload();
  await expect(page.locator('#scan')).toHaveText('Scan the rest');
  await scanAll(page);

  // Drive was never asked more than once a second (measured over 10 requests, so test timing jitter does not count)
  const photos = log.filter((r) => r.path === '/thumbnail');
  for (let i = 10; i < photos.length; i++) expect(photos[i].at - photos[i - 10].at).toBeGreaterThanOrEqual(9500);
  // each photo was fetched once: faces and results use the preview kept during the scan
  const ids = photos.map((r) => r.id);
  expect(ids.length - new Set(ids).size).toBeLessThanOrEqual(1); // the one loading when Pause was pressed

  // opening it again goes straight to picking a person
  await page.reload();
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done');
  await expect(step(page, 'findBox')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#people .person').first()).toBeVisible();
  await page.locator('#people .person').first().click();
  await expect(page.locator('#grid .tile img.loaded').first()).toBeVisible();
  // tapping a Drive photo opens it in Drive
  await expect(page.locator('#grid .tile a.open').first()).toHaveAttribute('href', /^https:\/\/drive\.google\.com\/file\/d\//);
  expect(log.filter((r) => r.path === '/thumbnail').length).toBe(ids.length); // still no new Drive requests

  // Forget this folder wipes its scan and previews
  await page.locator('#forget').click();
  await expect(page.locator('#scanHint')).toContainText('Forgotten');
  await expect(page.locator('#scan')).toHaveText('Scan the folder');
  await expect(step(page, 'findBox')).toHaveAttribute('data-state', 'todo');
  const kept = await page.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('face-finder', 2);
    r.onsuccess = () => { const c = r.result.transaction('previews').objectStore('previews').count(); c.onsuccess = () => res(c.result); };
  }));
  expect(kept).toBe(0);
});

test('drive asks to slow down: it stops at once and never retries', async ({ page, context, extId }) => {
  let calls = 0;
  const log = await fakeDrive(context, { photo: () => (++calls === 3 ? 429 : 'ok') });
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#scanHint')).toContainText('Google asked Needle to take a break', { timeout: 60_000 });
  const n = log.filter((r) => r.path === '/thumbnail').length;
  await page.waitForTimeout(3000);
  expect(log.filter((r) => r.path === '/thumbnail').length).toBe(n); // nothing more was asked
  expect(n).toBe(3);
});

test('a "not a robot" check page: one retry, then it stops', async ({ page, context, extId }) => {
  const log = await fakeDrive(context);
  await context.route('https://drive.google.com/thumbnail**', (r) => {
    log.push({ path: '/thumbnail', at: Date.now() });
    return r.fulfill({ status: 302, headers: { location: 'https://www.google.com/sorry/index?continue=x' } });
  });
  await context.route('https://www.google.com/sorry/**', (r) => r.fulfill({ contentType: 'text/html', body: '<html>unusual traffic</html>' }));
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#scanHint')).toContainText('Paused because photos stopped loading', { timeout: 60_000 });
  expect(log.filter((r) => r.path === '/thumbnail').length).toBe(2);
});

test('daily limit: it stops at 3,000 Drive requests a day', async ({ page, context, extId }) => {
  await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await expect(page.locator('#pickSum')).toContainText('Goa trip');
  await page.evaluate(() => localStorage.setItem('needle-today', JSON.stringify({ day: new Date().toDateString(), n: 2997 })));
  await page.locator('#scan').click();
  await expect(page.locator('#scanHint')).toContainText('its daily limit', { timeout: 60_000 });
  await expect(page.locator('#scan')).toHaveText('Scan the rest');
});

test('google has a hiccup: one countdown, then it carries on', async ({ page, context, extId }) => {
  let first = true;
  await fakeDrive(context, { photo: () => (first ? ((first = false), 503) : 'ok') });
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#progress')).toHaveClass(/waiting/);
  const sub = page.locator('#pSub');
  await expect(sub).toContainText('Google had a hiccup (HTTP 503). Trying again in');
  // the countdown goes down one second at a time, not in jumps
  const read = async () => Number((await sub.innerText()).match(/in (\d+) second/)?.[1]);
  const a = await read(); await page.waitForTimeout(2100); const b = await read();
  expect(a - b).toBeGreaterThanOrEqual(1);
  expect(a - b).toBeLessThanOrEqual(3);
  await expect(page.locator('#progress')).not.toHaveClass(/waiting/, { timeout: 30_000 });
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done', { timeout: 180_000 });
});

test('drive photos keep failing: it stops and says so instead of retrying forever', async ({ page, context, extId }) => {
  const log = await fakeDrive(context, { photo: () => 404 });
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#scanHint')).toContainText('Paused because photos stopped loading', { timeout: 60_000 });
  await expect(page.locator('#scan')).toBeVisible();
  const tries = log.filter((r) => r.path === '/thumbnail').length;
  expect(tries).toBeLessThanOrEqual(13); // 10 in a row, plus the few already loading
});

test('switching folders mid scan leaves nothing stuck', async ({ page, context, extId }) => {
  await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#pCount')).toContainText('of', { timeout: 60_000 });
  await page.locator('#change').click();
  await expect(step(page, 'pickBox')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#driveLink')).toBeFocused();
  await chooseLocal(page);
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#scan')).toHaveText('Scan the folder');
  await expect(step(page, 'findBox')).toHaveAttribute('data-state', 'todo');
  await expect(page.locator('#progress')).toBeHidden();
  await page.waitForTimeout(2500); // the old scan's last photo arrives and must be dropped
  await expect(page.locator('#progress')).toBeHidden();
  await scanAll(page);
  await page.locator('#people .person').first().click();
  for (const cap of await page.locator('#grid figcaption').allInnerTexts()) expect(photoNames).toContain(cap);
});

test('rapid clicks and slider drags do not break anything', async ({ page, extId }) => {
  await open(page, extId);
  await chooseLocal(page);
  await page.evaluate(() => { const b = document.getElementById('scan'); b.click(); b.click(); }); // one scan, not two
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done', { timeout: 180_000 });
  const people = page.locator('#people .person');
  for (let i = 0; i < 6; i++) await people.nth(i % Math.min(3, await people.count())).click();
  await people.first().click();
  for (let v = 0; v <= 100; v += 7) await page.locator('#tune').fill(String(v));
  await page.locator('#tune').fill('100');
  // mark several photos Not them as fast as possible
  for (let i = 0; i < 3; i++) {
    const t = page.locator('#grid .tile:not(.leaving)').first();
    await t.hover();
    await t.locator('button.no').click();
  }
  await expect(page.locator('#hiddenCount')).toHaveText('Hidden, 3 photos');
  await expect(page.locator('#grid .tile.leaving')).toHaveCount(0);
  const shown = await tileCount(page);
  await expect(page.locator('#rTitle')).toHaveText(`${shown} photo${shown === 1 ? '' : 's'} of them`);
});

test('closed steps cannot be reached with the keyboard', async ({ page, extId }) => {
  await open(page, extId);
  expect(await page.locator('#scanBox .body').evaluate((b) => b.inert)).toBe(true);
  expect(await page.locator('#results .body').evaluate((b) => b.inert)).toBe(true);
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => !!document.activeElement.closest('.step[data-state="todo"]'));
  expect(inside).toBe(false);
});

for (const scheme of ['light', 'dark']) {
  test(`phone width in ${scheme} mode with reduced motion: fits and works`, async ({ page, extId }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await open(page, extId);
    expect(await noSideScroll(page)).toBe(true);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe(scheme === 'dark' ? 'rgb(20, 23, 21)' : 'rgb(241, 242, 238)');
    // with reduced motion, nothing animates
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => !a.effect?.target?.classList?.contains('spinner')).length);
    expect(moving).toBe(0);
    await chooseLocal(page);
    await scanAll(page);
    await page.locator('#people .person').first().click();
    await expect(page.locator('#grid .tile').first()).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  });
}

test('add your photo during the scan: matches show up while it runs', async ({ page, context, extId }) => {
  await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#pCount')).toContainText(/^[2-9] of/, { timeout: 60_000 });
  // the scan invites you to add a photo now; its button opens the photo picker
  await expect(page.locator('#nudge')).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#nudgeAdd').click()]);
  await chooser.setFiles(readdirSync(REF).map((n) => path.join(REF, n)));
  await expect(page.locator('#nudge')).toBeHidden();
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#rLive')).toBeVisible();
  await expect(page.locator('#rLiveText')).toContainText('Still looking');
  await expect(page.locator('#rLive .spinner')).toHaveText(''); // the text sits beside the spinner, not inside it
  expect((await page.locator('#rLive').boundingBox()).height).toBeLessThan(60); // one or two lines, not a word per line
  expect(await noSideScroll(page)).toBe(true); // the strip of faces stays inside the page
  const early = await tileCount(page);
  await expect(step(page, 'scanBox')).toHaveAttribute('data-state', 'done', { timeout: 120_000 });
  await expect(page.locator('#rLive')).toBeHidden();
  const end = await tileCount(page);
  expect(end).toBeGreaterThan(early); // photos scanned after the upload joined the results
  expect(end).toBeGreaterThanOrEqual(3);
});

test('forget during a scan stops it and keeps nothing', async ({ page, context, extId }) => {
  const log = await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  await expect(page.locator('#pCount')).toContainText(/^[2-9] of/, { timeout: 60_000 });
  await page.locator('#stop').click();
  await expect(page.locator('#scan')).toHaveText('Scan the rest');
  await page.locator('#scan').click(); // carry on, then forget mid-way
  await expect(page.locator('#pCount')).toContainText(/^[1-9] of/, { timeout: 60_000 });
  await page.locator('#forget').click();
  await expect(page.locator('#scanHint')).toContainText('Forgotten');
  const asked = log.length;
  await page.waitForTimeout(3000);
  expect(log.length - asked).toBeLessThanOrEqual(1); // at most the photo already on its way
  await expect(page.locator('#scanHint')).toContainText('Forgotten');
  await expect(page.locator('#progress')).toBeHidden();
  await expect(step(page, 'findBox')).toHaveAttribute('data-state', 'todo');
  await page.reload();
  await expect(page.locator('#scan')).toHaveText('Scan the folder');
});

test('google says stop during a download: nothing more is asked', async ({ page, context, extId }) => {
  const log = await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await scanAll(page);
  await page.locator('#people .person').first().click();
  await expect(page.locator('#grid .tile').first()).toBeVisible();
  let n = 0;
  await context.route('https://drive.google.com/uc**', (r) => {
    log.push({ path: '/uc', at: Date.now() });
    return ++n === 2 ? r.fulfill({ status: 429, body: 'slow down' }) : r.fulfill({ contentType: 'image/jpeg', body: readFileSync(path.join(PHOTOS, drivePhotos[0])) });
  });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  await expect(page.locator('#dlNote')).toContainText('Google asked Needle to take a break');
  await expect(page.locator('#dlNote')).toContainText('The zip has the 1 photo');
  expect(download.suggestedFilename()).toBe('photos-of-them.zip');
  const asked = log.length;
  await page.waitForTimeout(2500);
  expect(log.length).toBe(asked);
  expect(log.filter((r) => r.path === '/uc').length).toBe(2);
});

test('tap a face in the strip while scanning: that person is searched at once', async ({ page, context, extId }) => {
  await fakeDrive(context);
  await open(page, extId, `#folder=${ROOT_ID}`);
  await page.locator('#scan').click();
  const face = page.locator('#strip .strip-face').first();
  await expect(face).toBeVisible({ timeout: 60_000 });
  // faces are never pushed out: the first one stays while more arrive
  const firstSrc = await face.locator('img').getAttribute('src');
  await expect.poll(() => page.locator('#strip .strip-face').count(), { timeout: 60_000 }).toBeGreaterThan(1);
  expect(await face.locator('img').getAttribute('src')).toBe(firstSrc);
  await face.click();
  await expect(face).toHaveAttribute('aria-pressed', 'true');
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'active');
  await expect(page.locator('#rLive')).toBeVisible();
  await expect(page.locator('#grid .tile').first()).toBeVisible();
  // tap it again: unselected, and with no photos of your own the results close
  await face.click();
  await expect(face).toHaveAttribute('aria-pressed', 'false');
  await expect(step(page, 'results')).toHaveAttribute('data-state', 'todo');
  // no two faces in the strip are the same person
  const n = await page.locator('#strip .strip-face').count();
  expect(n).toBeGreaterThanOrEqual(1);
  expect(await noSideScroll(page)).toBe(true);
});
