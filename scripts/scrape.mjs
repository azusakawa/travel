#!/usr/bin/env node
/**
 * 從 Google Maps「已儲存清單」抓取地點。
 *
 *   node scripts/scrape.mjs --login     先手動登入一次（cookie 存在 .playwright-profile）
 *   node scripts/scrape.mjs             抓取 lists.config.json 內所有清單
 *   node scripts/scrape.mjs --only=高雄  只抓某一個 slug
 *   node scripts/scrape.mjs --headless  強制無頭模式（Google 較容易擋）
 *
 * 產出：data/raw/<slug>.json
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const PROFILE_DIR = path.join(ROOT, '.playwright-profile');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');

const argv = process.argv.slice(2);
const hasFlag = (f) => argv.includes(f);
const LOGIN_ONLY = hasFlag('--login');
const HEADLESS = hasFlag('--headless');
// 逐頁讀取「Google 官方地點類別」。清單頁本身不帶類別，只能點進每個地點頁。
const DETAILS = !hasFlag('--no-details');
const ONLY = argv.find((a) => a.startsWith('--only='))?.split('=')[1] ?? null;

const CONSENT_SELECTORS = [
  'button:has-text("全部接受")',
  'button:has-text("接受全部")',
  'button:has-text("我同意")',
  'button:has-text("Accept all")',
  'button:has-text("Agree to all")',
  'form[action*="consent"] button',
  'button[aria-label*="Accept"]',
];

function log(...args) {
  console.log(...args);
}

async function launch() {
  const base = {
    headless: HEADLESS,
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    args: ['--disable-blink-features=AutomationControlled'],
  };
  try {
    return await chromium.launchPersistentContext(PROFILE_DIR, { ...base, channel: 'chrome' });
  } catch {
    log('・找不到系統 Chrome，改用 Playwright 內建 Chromium');
    return await chromium.launchPersistentContext(PROFILE_DIR, base);
  }
}

async function dismissConsent(page) {
  for (const sel of CONSENT_SELECTORS) {
    try {
      const el = page.locator(sel).first();
      if ((await el.count()) > 0 && (await el.isVisible())) {
        await el.click({ timeout: 2500 });
        await page.waitForTimeout(700);
        return true;
      }
    } catch {
      /* 忽略：不同地區的同意頁長得不一樣 */
    }
  }
  return false;
}

/** 把清單面板捲到底，讓 lazy-load 的地點全部出現。 */
async function scrollToEnd(page) {
  let previous = -1;
  for (let i = 0; i < 40; i++) {
    const count = await page.evaluate(
      () => document.querySelectorAll('a[href*="/maps/place/"]').length,
    );
    if (count === previous && i > 2) break;
    previous = count;
    await page.evaluate(() => {
      const panels = [...document.querySelectorAll('div')].filter((d) => {
        const s = getComputedStyle(d);
        return /(auto|scroll)/.test(s.overflowY) && d.scrollHeight > d.clientHeight + 200;
      });
      const panel = panels.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (panel) panel.scrollTop = panel.scrollHeight;
      else window.scrollBy(0, 900);
    });
    await page.waitForTimeout(800);
  }
  return previous;
}

/** 從頁面內嵌的 APP_INITIALIZATION_STATE 取結構化資料。 */
async function extractEmbedded(page) {
  return page.evaluate(() => {
    const found = [];
    const seen = new Set();
    const PLACE_ID = /^ChIJ[\w-]{10,}$/;
    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 16 || found.length > 3000) return;
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const v of node) walk(v, depth + 1);
        return;
      }
      let placeId = null;
      let name = null;
      let address = null;
      let lat = null;
      let lng = null;
      for (const [k, v] of Object.entries(node)) {
        if (typeof v === 'string') {
          if (!placeId && /place_?id$/i.test(k) && PLACE_ID.test(v)) placeId = v;
          else if (!name && /^(name|title)$/i.test(k) && v.length > 0 && v.length < 160) name = v;
          else if (!address && /(address|formatted_address|vicinity)/i.test(k) && v.length > 4 && v.length < 250)
            address = v;
        } else if (typeof v === 'number') {
          if (!lat && /^(lat|latitude)$/i.test(k)) lat = v;
          if (!lng && /^(lng|lon|longitude)$/i.test(k)) lng = v;
        }
      }
      if (placeId && name) found.push({ name, placeId, address, lat, lng });
      for (const v of Object.values(node)) walk(v, depth + 1);
    }
    try {
      walk(window.APP_INITIALIZATION_STATE, 0);
    } catch {
      /* noop */
    }
    return found;
  });
}

/** fallback：直接讀畫面上的地點連結。 */
async function extractDom(page) {
  return page.evaluate(() => {
    const out = [];
    for (const a of document.querySelectorAll('a[href*="/maps/place/"]')) {
      const href = a.href;
      const label = a.getAttribute('aria-label') || '';
      let text = (a.innerText || '').trim();
      if (!text) {
        const card = a.closest('div[jsaction]') || a.parentElement;
        text = (card?.innerText || '').trim();
      }
      const name = (label.split('·')[0] || text.split('\n')[0] || '').trim();
      out.push({ name, href, label, text: text.slice(0, 600) });
    }
    return out;
  });
}

function parseHref(href, fallbackName) {
  const pid = href.match(/!1s(ChIJ[\w-]+)/);
  const ftid = href.match(/!1s(0x[0-9a-f]+:0x([0-9a-f]+))/i);
  const coord =
    href.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ??
    href.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  let name = fallbackName || '';
  if (!name) {
    const nm = href.match(/\/maps\/place\/([^/@]+)/);
    if (nm) name = decodeURIComponent(nm[1].replace(/\+/g, ' '));
  }
  return {
    placeId: pid ? pid[1] : null,
    cid: ftid ? BigInt(`0x${ftid[2]}`).toString() : null,
    lat: coord ? Number(coord[1]) : null,
    lng: coord ? Number(coord[2]) : null,
    name,
  };
}

function keyOf(p) {
  if (p.placeId) return `pid:${p.placeId}`;
  if (p.cid) return `cid:${p.cid}`;
  return `geo:${p.name}|${p.lat ?? ''}|${p.lng ?? ''}`;
}

async function scrapeList(page, list) {
  const url = new URL(list.url);
  url.searchParams.set('hl', 'zh-TW');
  log(`\n▶ ${list.name}（${list.slug}）`);
  log(`  ${url.toString()}`);

  await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForTimeout(2500);
  await dismissConsent(page);

  try {
    await page.waitForSelector('a[href*="/maps/place/"]', { timeout: 25_000 });
  } catch {
    log('  ⚠ 25 秒內沒看到任何地點連結（可能未登入、清單為空，或頁面改版）');
  }

  const scrolled = await scrollToEnd(page);
  log(`  · 捲動後畫面上有 ${scrolled} 個地點連結`);

  const [embedded, dom] = await Promise.all([extractEmbedded(page), extractDom(page)]);

  const byKey = new Map();
  for (const p of embedded) {
    const item = {
      name: p.name,
      placeId: p.placeId,
      cid: null,
      category: null,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
      mapsUrl: p.placeId ? `https://www.google.com/maps/place/?q=place_id:${p.placeId}` : null,
      rawText: '',
    };
    byKey.set(keyOf(item), item);
  }

  for (const d of dom) {
    const parsed = parseHref(d.href, d.name);
    if (!parsed.name) continue;
    const labelParts = d.label.split('·').map((s) => s.trim()).filter(Boolean);
    const address = labelParts.length > 1 ? labelParts.slice(1).join(' · ') : null;
    const item = {
      name: parsed.name,
      placeId: parsed.placeId,
      cid: parsed.cid,
      category: null,
      address,
      lat: parsed.lat,
      lng: parsed.lng,
      mapsUrl: d.href,
      rawText: d.text,
    };
    const key = keyOf(item);
    const existing = byKey.get(key);
    if (!existing) byKey.set(key, item);
    else {
      existing.address ||= item.address;
      existing.lat ??= item.lat;
      existing.lng ??= item.lng;
      existing.cid ??= item.cid;
      existing.mapsUrl ||= item.mapsUrl;
      existing.rawText ||= item.rawText;
    }
  }

  const places = [...byKey.values()].filter((p) => p.name);
  if (places.length === 0) {
    log('  ✖ 沒有抓到任何地點，跳過並保留舊檔');
    return null;
  }

  return {
    slug: list.slug,
    name: list.name,
    sourceUrl: list.url,
    scrapedAt: new Date().toISOString(),
    count: places.length,
    places,
  };
}

/** 在地點頁讀「Google 官方類別」：button[jsaction*=".category"]，例如「藝術博物館」。 */
async function extractDetails(page) {
  return page.evaluate(() => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const categoryEl = document.querySelector('button[jsaction*=".category"]');
    const addressEl = document.querySelector('[data-item-id="address"]');
    return {
      category: clean(categoryEl?.innerText).split('\n')[0] || null,
      address: clean(addressEl?.getAttribute('aria-label')).replace(/^地址[:：]\s*/, '') || null,
    };
  });
}

async function enrichDetails(ctx, payloads) {
  if (!DETAILS) return;
  const seen = new Set();
  const todo = [];
  for (const payload of payloads) {
    for (const place of payload.places ?? []) {
      if (place.category || !place.mapsUrl) continue;
      const key = keyOf(place);
      if (seen.has(key)) continue;
      seen.add(key);
      todo.push(place);
    }
  }
  if (todo.length === 0) return;

  log(`\n◐ 逐頁讀取地點類別（${todo.length} 筆，Google 清單不帶類別）…`);
  const pages = await Promise.all([ctx.newPage(), ctx.newPage()]);
  let done = 0;
  const total = todo.length;

  const worker = async (page) => {
    while (todo.length) {
      const place = todo.shift();
      try {
        // 直接開 /maps/place/... 會拿到「精簡版」頁面（沒有類別按鈕）；
        // 用 CID / place_id 開 app 版才拿得到完整地點面板。
        const url = place.cid
          ? `https://www.google.com/maps?cid=${place.cid}&hl=zh-TW`
          : place.placeId
            ? `https://www.google.com/maps?q=place_id:${place.placeId}&hl=zh-TW`
            : `https://www.google.com/maps?q=${encodeURIComponent(`${place.name} ${place.address ?? ''}`.trim())}&hl=zh-TW`;
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await page.waitForTimeout(1200);
        await dismissConsent(page);
        await page
          .waitForSelector('button[jsaction*=".category"], [data-item-id="address"]', { timeout: 10_000 })
          .catch(() => {});
        let detail = await extractDetails(page);
        if (!detail.category) {
          await page.waitForTimeout(2500);
          detail = await extractDetails(page);
        }
        if (detail.category) place.category = detail.category;
        if (!place.address && detail.address) place.address = detail.address;
      } catch {
        /* 單筆失敗不影響其他 */
      }
      done += 1;
      if (done % 10 === 0 || done === total) log(`  · ${done}/${total}`);
    }
  };

  await Promise.all(pages.map(worker));
  await Promise.all(pages.map((p) => p.close().catch(() => {})));
  const got = payloads.flatMap((p) => p.places ?? []).filter((p) => p.category).length;
  log(`  ✔ 類別讀取完成：${got} 筆有類別`);
}

async function main() {
  const config = JSON.parse((await fs.readFile(CONFIG_PATH, 'utf8')).replace(/^\uFEFF/, ''));
  const lists = config.lists.filter((l) => l.url && (!ONLY || l.slug === ONLY));

  if (!LOGIN_ONLY && lists.length === 0) {
    log('✖ lists.config.json 裡沒有任何清單有 url，請先貼上 Google Maps 清單分享連結。');
    process.exit(1);
  }

  await fs.mkdir(RAW_DIR, { recursive: true });
  const ctx = await launch();
  const page = ctx.pages()[0] ?? (await ctx.newPage());

  try {
    if (LOGIN_ONLY) {
      await page.goto('https://www.google.com/maps?hl=zh-TW', { waitUntil: 'domcontentloaded' });
      await dismissConsent(page);
      log('\n請在開啟的瀏覽器中登入 Google 帳號，並確認左側「已儲存」看得到你的清單。');
      log('完成後直接關閉瀏覽器視窗，登入狀態會保存在 .playwright-profile/。');
      await new Promise((resolve) => {
        ctx.once('close', resolve);
        if (stdin.isTTY) {
          const rl = readline.createInterface({ input: stdin, output: stdout });
          rl.question('或按 Enter 結束…').then(() => {
            rl.close();
            resolve();
          });
        }
      });
      return;
    }

    log(`共 ${lists.length} 份清單待抓取`);
    const payloads = [];
    for (const list of lists) {
      try {
        const payload = await scrapeList(page, list);
        if (payload) payloads.push(payload);
      } catch (err) {
        log(`  ✖ ${list.name} 失敗：${err.message}`);
      }
    }

    await enrichDetails(ctx, payloads);

    const results = [];
    for (const payload of payloads) {
      await fs.writeFile(
        path.join(RAW_DIR, `${payload.slug}.json`),
        `${JSON.stringify(payload, null, 2)}\n`,
        'utf8',
      );
      const withCategory = payload.places.filter((p) => p.category).length;
      log(`  ✔ data/raw/${payload.slug}.json（${payload.count} 筆，${withCategory} 筆有類別）`);
      results.push({ ok: true, slug: payload.slug, count: payload.count });
    }

    log('\n──────── 總結 ────────');
    for (const r of results) log(`${r.ok ? '✔' : '✖'} ${r.slug}: ${r.count} 筆`);
    log(`成功 ${results.length}/${lists.length} 份，共 ${results.reduce((n, r) => n + r.count, 0)} 筆`);
    if (results.length) log('下一步：npm run normalize');

    if (results.length === 0) {
      log('\n提示：先執行 `npm run scrape -- --login` 手動登入，私有清單才抓得到。');
      process.exitCode = 1;
    }
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
