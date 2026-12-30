#!/usr/bin/env node
/**
 * Ekagra Patta va156 — Standalone Real-Browser Playwright Smoke Test
 * ------------------------------------------------------------------
 * Run on demand after `python3 build.py` with Playwright available:
 *   node tests/e2e-smoke.mjs
 * Serves `dist/pwa/` locally with exact `firebase.json` security/CSP headers
 * and verifies cold boot, 0 console/CSP/Trusted-Types errors, Desktop + 360px
 * mobile overflow across Day/Night/Grayscale, Focus block inscription on
 * Dayline, Plan Month/Week/Day Sheet, Insights, and Notes reload persistence.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pwaDir = path.join(rootDir, 'dist', 'pwa');
const firebaseCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
const globalHeaders = (firebaseCfg?.hosting?.headers?.find((h) => h.source === '**')?.headers) || [];

if (!fs.existsSync(path.join(pwaDir, 'index.html'))) {
  throw new Error('dist/pwa/index.html not found — run `python3 build.py` first.');
}

let playwright;
try {
  playwright = await import('playwright');
} catch {
  console.error('Playwright not installed. Run with: npx --yes -p playwright node tests/e2e-smoke.mjs');
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const full = path.resolve(pwaDir, rel);
  if (!full.startsWith(pwaDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const hdrs = { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' };
  for (const h of globalHeaders) hdrs[h.key] = h.value;
  res.writeHead(200, hdrs);
  fs.createReadStream(full).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await playwright.chromium.launch();
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

  // 1) Cold boot with strict CSP & Trusted Types headers; wait for async IDB hydration + wireEvents()
  await page.clock.install();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  assert.equal((await page.locator('#clock-display').textContent())?.trim(), '25:00');
  await page.waitForFunction(() => {
    const txt = document.getElementById('data-storage-status')?.textContent || '';
    return txt.includes('IndexedDB') && !txt.includes('Connecting');
  });

  // 2) Zero horizontal overflow across Desktop (1280px) & Mobile (360px) in Day, Night & Grayscale
  for (const vp of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(vp);
    for (const toggleSel of [null, '#btn-theme', '#btn-grayscale']) {
      if (toggleSel) await page.click(toggleSel);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `Horizontal overflow ${overflow}px at ${vp.width}px after ${toggleSel || 'Day'}`);
    }
    await page.click('#btn-grayscale');
    await page.click('#btn-theme');
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // 3) Live Focus block start -> advance virtual clock 26m -> finish -> inscribed on Dayline
  await page.click('#btn-start-pause');
  await page.clock.fastForward('26:00');
  await page.locator('#btn-focus-done').waitFor({ state: 'visible' });
  await page.click('#btn-focus-done');
  await page.waitForFunction(() => document.querySelectorAll('#today-dayline-card [data-dl-block-id]').length >= 1);

  // 4) Plan Month -> Week -> Day Sheet & Insights render
  await page.click('#nav-tab-plan');
  assert.equal(await page.locator('#main-view-plan').isVisible(), true);
  await page.click('#btn-plan-week');
  assert.equal(await page.locator('#plan-week-ledger').isVisible(), true);
  assert.equal(await page.locator('#plan-day-sheet').isVisible(), true);
  await page.click('#btn-plan-month');
  assert.equal(await page.locator('#plan-month-grid').isVisible(), true);

  await page.click('#nav-tab-insights');
  assert.equal(await page.locator('#main-view-insights').isVisible(), true);

  // 5) Notes persistence across reload (wait for IDB commit badge before reload & async noteRepo.load() after reload)
  await page.click('#nav-tab-focus');
  await page.click('#btn-open-notes');
  await page.fill('#notes-textarea', 'E2E persisted scratchpad note');
  await page.clock.fastForward('00:01');
  await page.waitForFunction(() => document.getElementById('notes-meta-status')?.classList.contains('is-saved') === true);
  await page.click('#btn-close-notes');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const txt = document.getElementById('data-storage-status')?.textContent || '';
    return txt.includes('IndexedDB') && !txt.includes('Connecting');
  });
  await page.click('#btn-open-notes');
  await page.waitForFunction(() => {
    const ta = document.getElementById('notes-textarea');
    return ta instanceof HTMLTextAreaElement && ta.value === 'E2E persisted scratchpad note';
  });

  assert.deepEqual(errors, [], `Browser errors detected: ${errors.join('; ')}`);
  console.log('Playwright E2E smoke passed: cold boot, 0 CSP/console errors, 360px/1280px overflow, Focus->Dayline, Plan, Insights & Notes reload.');
} finally {
  await browser.close();
  server.close();
}
