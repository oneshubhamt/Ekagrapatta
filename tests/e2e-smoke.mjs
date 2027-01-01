#!/usr/bin/env node
/**
 * Ekagra Patta va185 — Pre-Release Real-Browser Playwright Smoke & Computed-Style QA
 * ----------------------------------------------------------------------------------
 * Run on demand or via `python3 build.py --minify --check --e2e` (`npm run check:release`):
 *   node tests/e2e-smoke.mjs
 *   npx --yes -p playwright node tests/e2e-smoke.mjs
 * Optional env overrides:
 *   EP_PLAYWRIGHT_PATH=/path/to/playwright    # Explicit playwright package or node_modules dir
 *   EP_CHROME_PATH=/path/to/chrome            # Explicit Chrome/Chromium executable path
 *
 * Serves `dist/pwa/` locally with exact `firebase.json` security/CSP/Cache-Control
 * headers (serving `index.html` + hashed `app.<hash>.css/js`) and verifies:
 *   1. Cold boot, 0 console/page/CSP/Trusted-Types/HTTP errors, and IDB hydration
 *   2. Computed CSS tokens & cascade (Day/Night `--paper`, Grayscale filter, R-1 tide
 *      swatch dimensions `10px x 4px`, and `Aa` Text Scale 100% -> 110% root font-size)
 *   3. Zero horizontal overflow across Desktop (1280px) & Mobile (360px) in Day, Night,
 *      Grayscale, and Data Vault modal (`#btn-copy-diagnostics`)
 *   4. Live Focus block start -> virtual clock -> finish -> inscribed on Dayline
 *   5. Plan Month/Week/Day Sheet & Insights (incl. `.swatch.swatch-tide` cascade check)
 *   6. Notes reload persistence across real IndexedDB
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pwaDir = path.join(rootDir, 'dist', 'pwa');
const firebaseCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
const headerRules = firebaseCfg?.hosting?.headers || [];
const UI_WAIT_MS = 5000;

if (!fs.existsSync(path.join(pwaDir, 'index.html'))) {
  throw new Error('dist/pwa/index.html not found — run `python3 build.py` first.');
}

function tryRequirePlaywrightFromNodeModules(nmDir) {
  const pkgDir = nmDir ? path.join(nmDir, 'playwright') : '';
  if (!pkgDir || !fs.existsSync(path.join(pkgDir, 'package.json'))) return null;
  try {
    const req = createRequire(import.meta.url);
    const mod = req(pkgDir);
    return mod?.chromium?.launch ? mod : null;
  } catch {
    return null;
  }
}

function collectCandidateNodeModulesDirs() {
  const dirs = [];
  const seen = new Set();
  const addDir = (dir) => {
    if (!dir) return;
    const norm = path.resolve(dir);
    if (!seen.has(norm)) {
      seen.add(norm);
      dirs.push(norm);
    }
  };

  // 1) Active `npx --yes -p playwright ...` prepends `<cache>/_npx/<hash>/node_modules/.bin` to PATH
  for (const entry of (process.env.PATH || '').split(path.delimiter)) {
    if (!entry) continue;
    const base = path.basename(entry);
    const parent = path.dirname(entry);
    if (base === '.bin' && path.basename(parent) === 'node_modules') {
      addDir(parent);
    }
  }

  // 2) Explicit NODE_PATH directories
  for (const entry of (process.env.NODE_PATH || '').split(path.delimiter)) {
    if (entry) addDir(entry);
  }

  // 3) Cached npm `_npx` installs (newest first) so bare `node tests/e2e-smoke.mjs` works too
  const npmCache = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE || path.join(os.homedir(), '.npm');
  const npxRoot = path.join(npmCache, '_npx');
  if (fs.existsSync(npxRoot)) {
    try {
      const cached = [];
      for (const ent of fs.readdirSync(npxRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const nm = path.join(npxRoot, ent.name, 'node_modules');
        const pkg = path.join(nm, 'playwright', 'package.json');
        if (fs.existsSync(pkg)) {
          cached.push({ nm, mtimeMs: fs.statSync(pkg).mtimeMs });
        }
      }
      cached.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const item of cached) addDir(item.nm);
    } catch {
      // Ignore unreadable npm cache directory
    }
  }

  return dirs;
}

async function loadPlaywright() {
  // 0) Explicit override via EP_PLAYWRIGHT_PATH (either playwright package dir, entry file, or node_modules dir)
  const explicit = (process.env.EP_PLAYWRIGHT_PATH || '').trim();
  if (explicit) {
    const resolved = path.resolve(explicit);
    const fromNm = tryRequirePlaywrightFromNodeModules(resolved);
    if (fromNm) return fromNm;
    try {
      const req = createRequire(import.meta.url);
      const mod = req(resolved);
      if (mod?.chromium?.launch) return mod;
    } catch {
      // Fall through to clear error below
    }
    throw new Error(`EP_PLAYWRIGHT_PATH="${explicit}" did not resolve to a valid playwright module.`);
  }

  // 1) Standard ESM resolution (local repo or ancestor node_modules)
  try {
    const mod = await import('playwright');
    if (mod?.chromium?.launch) return mod;
  } catch {
    // Fall through to CJS / npx resolution
  }

  // 2) CJS require (honors NODE_PATH natively)
  try {
    const req = createRequire(import.meta.url);
    const mod = req('playwright');
    if (mod?.chromium?.launch) return mod;
  } catch {
    // Fall through to PATH / _npx discovery
  }

  // 3) npx PATH (`node_modules/.bin`), NODE_PATH, and cached `~/.npm/_npx/*`
  for (const nmDir of collectCandidateNodeModulesDirs()) {
    const mod = tryRequirePlaywrightFromNodeModules(nmDir);
    if (mod) return mod;
  }

  return null;
}

function getSystemChromeCandidates() {
  if (process.platform === 'darwin') {
    return [
      { label: 'system Google Chrome', path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { label: 'system Chromium', path: '/Applications/Chromium.app/Contents/MacOS/Chromium' },
      { label: 'system Brave', path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' },
      { label: 'system Edge', path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' }
    ];
  }
  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    return [
      { label: 'system Google Chrome', path: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { label: 'system Google Chrome', path: path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      ...(local ? [{ label: 'system Google Chrome', path: path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') }] : []),
      { label: 'system Edge', path: path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') }
    ];
  }
  return [
    { label: 'system Google Chrome', path: '/usr/bin/google-chrome' },
    { label: 'system Google Chrome', path: '/usr/bin/google-chrome-stable' },
    { label: 'system Chromium', path: '/usr/bin/chromium' },
    { label: 'system Chromium', path: '/usr/bin/chromium-browser' }
  ];
}

async function launchBrowser(pw) {
  const explicitExe = (process.env.EP_CHROME_PATH || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '').trim();
  if (explicitExe) {
    if (!fs.existsSync(explicitExe)) {
      throw new Error(`Configured Chrome executable not found: ${explicitExe}`);
    }
    return { browser: await pw.chromium.launch({ executablePath: explicitExe }), label: path.basename(explicitExe) };
  }

  let primaryErr = null;
  try {
    return { browser: await pw.chromium.launch(), label: 'bundled Chromium' };
  } catch (err) {
    primaryErr = err;
  }

  // Fallback 1: Playwright built-in Chrome channel
  try {
    return { browser: await pw.chromium.launch({ channel: 'chrome' }), label: 'Chrome channel' };
  } catch {
    // Continue to explicit system browser binary scan
  }

  // Fallback 2: Installed system Chrome/Chromium binary (avoids revision mismatch downloads)
  for (const cand of getSystemChromeCandidates()) {
    if (!fs.existsSync(cand.path)) continue;
    try {
      return { browser: await pw.chromium.launch({ executablePath: cand.path }), label: cand.label };
    } catch {
      // Try next installed browser candidate
    }
  }

  const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
  throw new Error(
    `Unable to launch Chromium or system Chrome.\n${msg}\n`
    + 'Fix by setting EP_CHROME_PATH=/path/to/chrome or running: npx --yes playwright install chromium'
  );
}

const playwright = await loadPlaywright();
if (!playwright) {
  console.error(
    'Playwright not installed. Run with: npx --yes -p playwright node tests/e2e-smoke.mjs '
    + '(or set EP_PLAYWRIGHT_PATH=/path/to/playwright)'
  );
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function matchesFirebaseGlob(globPattern, urlPath) {
  if (globPattern === '**') return true;
  const escaped = globPattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regexStr = '^' + escaped.replace(/\*\*|\*/g, (m) => (m === '**' ? '.*' : '[^/]*')) + '$';
  return new RegExp(regexStr).test(urlPath);
}

// Self-verify firebase.json glob semantics before booting HTTP server
assert.equal(matchesFirebaseGlob('/icons/**', '/icons/icon-192.png'), true);
assert.equal(matchesFirebaseGlob('/icons/**', '/icons/nested/sub/icon.png'), true);
assert.equal(matchesFirebaseGlob('/icons/**', '/other/icon-192.png'), false);
assert.equal(matchesFirebaseGlob('/app.*.js', '/app.0123456789.js'), true);
assert.equal(matchesFirebaseGlob('/app.*.js', '/nested/app.0123456789.js'), false);
assert.equal(matchesFirebaseGlob('**', '/'), true);

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const full = path.resolve(pwaDir, rel);
  if (!full.startsWith(pwaDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const hdrs = { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' };
  for (const rule of headerRules) {
    if (typeof rule?.source === 'string' && matchesFirebaseGlob(rule.source, cleanUrl)) {
      for (const h of rule.headers || []) hdrs[h.key] = h.value;
    }
  }
  res.writeHead(200, hdrs);
  fs.createReadStream(full).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

let browser = null;
const errors = [];
const failedHttp = [];
try {
  const launched = await launchBrowser(playwright);
  browser = launched.browser;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => { if (res.status() >= 400) failedHttp.push(`${res.status()} ${res.url()}`); });

  // 1) Cold boot with strict CSP & Trusted Types headers; wait for async IDB hydration + wireEvents()
  await page.clock.install();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  assert.equal((await page.locator('#clock-display').textContent())?.trim(), '25:00');
  await page.waitForFunction(() => {
    const txt = document.getElementById('storage-status-text')?.textContent || '';
    return txt.includes('IndexedDB') && !txt.includes('Connecting');
  });

  // Pass 4 (D.2): Cold-boot DOM reduction check (< 1150 live elements incl. rendered Dayline SVG while all 6 modal <template> bodies stay inert)
  const coldDom = await page.evaluate(() => ({
    liveNodes: document.querySelectorAll('*').length,
    templates: document.querySelectorAll('template[id^="tpl-modal-"]').length,
    unmountedProbe: {
      gm: document.getElementById('gm-edit-name') === null,
      notes: document.getElementById('notes-textarea') === null,
      ml: document.getElementById('ml-intent') === null,
      data: document.getElementById('data-storage-status') === null,
      rec: document.getElementById('input-recovery-intent') === null,
      settings: document.getElementById('settings-voice-note') === null
    }
  }));
  assert.ok(coldDom.liveNodes < 1150, `Expected cold-boot live DOM < 1150 elements, got ${coldDom.liveNodes}`);
  assert.equal(coldDom.templates, 6, `Expected 6 inert modal <template> elements at cold boot, got ${coldDom.templates}`);
  assert.deepEqual(coldDom.unmountedProbe, { gm: true, notes: true, ml: true, data: true, rec: true, settings: true });

  // 2) Real-browser computed-style & CSS cascade invariants (Day/Night/Grayscale, R-1 tide pill, Aa text scale)
  await page.click('#btn-dayline-legend');
  await page.locator('.dl-swatch.dl-swatch-tide').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  const dayStyles = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    const dlTide = document.querySelector('.dl-swatch.dl-swatch-tide');
    const dlTideStyle = dlTide ? getComputedStyle(dlTide) : null;
    const dlTideRect = dlTide ? dlTide.getBoundingClientRect() : null;
    return {
      paperToken: rootStyle.getPropertyValue('--paper').trim().toUpperCase(),
      bodyBg: bodyStyle.backgroundColor,
      rootFontPx: parseFloat(rootStyle.fontSize),
      dlTideWidth: dlTideStyle?.width || '',
      dlTideHeight: dlTideStyle?.height || '',
      dlTideRectW: dlTideRect ? Math.round(dlTideRect.width) : 0,
      dlTideRectH: dlTideRect ? Math.round(dlTideRect.height) : 0,
      dlTideBg: dlTideStyle?.backgroundColor || ''
    };
  });
  await page.click('#btn-dayline-legend');
  assert.equal(dayStyles.paperToken, '#F6F5F1');
  assert.equal(dayStyles.bodyBg, 'rgb(246, 245, 241)');
  assert.equal(dayStyles.dlTideWidth, '10px');
  assert.equal(dayStyles.dlTideHeight, '4px');
  assert.equal(dayStyles.dlTideRectW, 10);
  assert.equal(dayStyles.dlTideRectH, 4);
  assert.equal(dayStyles.dlTideBg, 'rgb(75, 110, 97)');

  // Zero horizontal overflow across Desktop (1280px) & Mobile (360px) in Day, Night & Grayscale + token assertions
  for (const vp of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    await page.setViewportSize(vp);
    for (const step of ['Day', 'Night', 'Grayscale']) {
      if (step === 'Night') await page.click('#btn-theme');
      if (step === 'Grayscale') await page.click('#btn-grayscale');
      const snap = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          paperToken: rootStyle.getPropertyValue('--paper').trim().toUpperCase(),
          filter: rootStyle.filter
        };
      });
      assert.ok(snap.overflow <= 1, `Horizontal overflow ${snap.overflow}px at ${vp.width}px in ${step}`);
      if (step === 'Night') assert.equal(snap.paperToken, '#131514');
      if (step === 'Grayscale') assert.ok(snap.filter.includes('grayscale('), `Expected grayscale filter, got ${snap.filter}`);
    }
    // Data Vault modal smoke at both desktop & 360px mobile
    await page.click('#btn-open-data');
    await page.locator('#btn-copy-diagnostics').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
    const modalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(modalOverflow <= 1, `Data Vault modal overflow ${modalOverflow}px at ${vp.width}px`);
    await page.click('#btn-close-data');

    await page.click('#btn-grayscale');
    await page.click('#btn-theme');
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // Aa Text Scale (100% -> 110% -> reset to 100%)
  await page.click('#btn-open-settings');
  await page.locator('#btn-text-scale-inc').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.click('#btn-text-scale-inc');
  const scaledPx = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  assert.ok(scaledPx > dayStyles.rootFontPx, `Expected scaled root font-size > ${dayStyles.rootFontPx}px, got ${scaledPx}px`);
  await page.click('#btn-text-scale-reset');
  await page.click('#btn-close-settings');

  // 3) Live Focus block start -> advance virtual clock 26m -> finish -> inscribed on Dayline
  await page.click('#btn-start-pause');
  await page.clock.fastForward('26:00');
  await page.locator('#btn-focus-done').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.click('#btn-focus-done');
  await page.waitForFunction(() => document.querySelectorAll('#today-dayline-card [data-dl-block-id]').length >= 1);

  // 4) Plan Month -> Week -> Day Sheet & Insights render (waitFor handles async document.startViewTransition callbacks)
  await page.click('#nav-tab-plan');
  await page.locator('#main-view-plan').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.click('#btn-plan-week');
  await page.locator('#plan-week-ledger').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.locator('#plan-day-sheet').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.click('#btn-plan-month');
  await page.locator('#plan-month-grid').waitFor({ state: 'visible', timeout: UI_WAIT_MS });

  await page.click('#nav-tab-insights');
  await page.locator('#main-view-insights').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.locator('.swatch.swatch-tide').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  const insTide = await page.evaluate(() => {
    const el = document.querySelector('.swatch.swatch-tide');
    const st = el ? getComputedStyle(el) : null;
    const rect = el ? el.getBoundingClientRect() : null;
    return {
      w: st?.width || '',
      h: st?.height || '',
      rectW: rect ? Math.round(rect.width) : 0,
      rectH: rect ? Math.round(rect.height) : 0,
      bg: st?.backgroundColor || ''
    };
  });
  assert.equal(insTide.w, '10px');
  assert.equal(insTide.h, '4px');
  assert.equal(insTide.rectW, 10);
  assert.equal(insTide.rectH, 4);
  assert.equal(insTide.bg, 'rgb(75, 110, 97)');

  // 5) Notes persistence across reload (wait for IDB commit badge before reload & async noteRepo.load() after reload)
  await page.click('#nav-tab-focus');
  await page.locator('#main-view-focus').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.click('#btn-open-notes');
  await page.locator('#notes-textarea').waitFor({ state: 'visible', timeout: UI_WAIT_MS });
  await page.fill('#notes-textarea', 'E2E persisted scratchpad note');
  await page.clock.fastForward('00:01');
  await page.waitForFunction(() => document.getElementById('notes-meta-status')?.classList.contains('is-saved') === true);
  await page.click('#btn-close-notes');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => {
    const txt = document.getElementById('storage-status-text')?.textContent || '';
    return txt.includes('IndexedDB') && !txt.includes('Connecting');
  });
  await page.click('#btn-open-notes');
  await page.waitForFunction(() => {
    const ta = document.getElementById('notes-textarea');
    return ta instanceof HTMLTextAreaElement && ta.value === 'E2E persisted scratchpad note';
  });
  await page.click('#btn-close-notes');

  // 6) Verify all lazy modals mount cleanly on first open with focus inside dialog, Voice/Theme sync & 0 console errors
  const lazyChecks = [
    { open: '#btn-manage-goals', modal: '#goal-manager-modal', probe: '#gm-edit-name', close: '#btn-close-goals' },
    { open: '#btn-open-manual-log', modal: '#manual-log-modal', probe: '#ml-intent', close: '#btn-close-manual-log' },
    { open: '#btn-open-recovery', modal: '#recovery-modal', probe: '#btn-launch-10m', close: '#btn-close-recovery' },
    { open: '#btn-open-settings', modal: '#settings-modal', probe: '#settings-voice-note', close: '#btn-close-settings' },
    { open: '#btn-open-data', modal: '#data-modal', probe: '#btn-copy-diagnostics', close: '#btn-close-data' }
  ];
  for (const item of lazyChecks) {
    await page.click(item.open);
    await page.locator(item.probe).waitFor({ state: 'visible', timeout: UI_WAIT_MS });
    const trapOk = await page.evaluate((mSel) => {
      const m = document.querySelector(mSel);
      return Boolean(m && document.activeElement && m.contains(document.activeElement));
    }, item.modal);
    assert.equal(trapOk, true, `Focus must enter ${item.modal} on lazy mount`);
    await page.click(item.close);
  }
  const postMountNodes = await page.evaluate(() => document.querySelectorAll('*').length);
  assert.ok(postMountNodes >= coldDom.liveNodes + 550, `Expected mounted modals to add >= 550 DOM nodes (${coldDom.liveNodes} -> ${postMountNodes})`);

  assert.deepEqual(failedHttp, [], `Failed HTTP responses: ${failedHttp.join('; ')}`);
  assert.deepEqual(errors, [], `Browser errors detected: ${errors.join('; ')}`);
  console.log(`Playwright E2E smoke passed (${launched.label}): cold boot (${coldDom.liveNodes} -> ${postMountNodes} DOM nodes across 6 lazy modals), 0 CSP/HTTP/console errors, computed CSS tokens/cascade, 360px/1280px overflow, Data Vault, Focus->Dayline, Plan, Insights & Notes reload.`);
} finally {
  if (browser) await browser.close();
  server.close();
}
