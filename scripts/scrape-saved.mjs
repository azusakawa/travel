#!/usr/bin/env node
/**
 * 直接從「已儲存」面板抓取所有清單與地點（不需要手動貼連結）。
 *
 *   node scripts/scrape-saved.mjs               抓全部清單
 *   node scripts/scrape-saved.mjs --limit=40    只抓前 40 筆的清單（測試用）
 *   node scripts/scrape-saved.mjs --only=咖啡店  只抓指定清單
 *   node scripts/scrape-saved.mjs --headed      顯示瀏覽器（除錯用）
 *
 * 產出：data/raw/*.json、lists.config.json（含可重複使用的清單網址）
 *
 * 需要先 `npm run scrape -- --login` 登入過（登入狀態存在 .playwright-profile）。
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const PROFILE_DIR = path.join(ROOT, '.playwright-profile');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? null;
const HEADED = argv.includes('--headed');
const ONLY = flag('only');
const LIMIT = Number(flag('limit') ?? 0);

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const slugify = (name) =>
  name
    .trim()
    .replace(/\s+/g, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .slice(0, 40) || 'list';

async function launch() {
  const base = {
    headless: !HEADED,
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    args: ['--disable-blink-features=AutomationControlled'],
  };
  try {
    return await chromium.launchPersistentContext(PROFILE_DIR, { ...base, channel: 'chrome' });
  } catch {
    return await chromium.launchPersistentContext(PROFILE_DIR, base);
  }
}

async function openSavedPanel(page) {
  await page.goto('https://www.google.com/maps?hl=zh-TW', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(2500);
  const saved = page.locator('[jsaction*="navigationrail.saved"]').first();
  await saved.click({ timeout: 10000 });
  await page.waitForTimeout(2500);
}

async function scrollContainer(page, counterExpr, maxRounds = 120, idleRounds = 4, pause = 650) {
  let last = -1;
  let stable = 0;
  for (let i = 0; i < maxRounds && stable < idleRounds; i++) {
    const n = await page.evaluate(counterExpr);
    if (n === last) stable++;
    else {
      stable = 0;
      last = n;
    }
    await page.evaluate(() => {
      const panels = [...document.querySelectorAll('div')].filter((d) => {
        const s = getComputedStyle(d);
        return /(auto|scroll)/.test(s.overflowY) && d.scrollHeight > d.clientHeight + 100;
      });
      const panel = panels.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (panel) panel.scrollTop = panel.scrollHeight;
      else window.scrollBy(0, 900);
    });
    await sleep(pause);
  }
  return last;
}

const COUNT_LIST_BUTTONS = () =>
  document.querySelectorAll('div[role="main"] button.CsEnBe').length;
const COUNT_ROWS = () =>
  document.querySelectorAll('div[role="main"] button .fontHeadlineSmall').length;

async function discoverLists(page) {
  await scrollContainer(page, COUNT_LIST_BUTTONS, 40, 4);
  const lists = await page.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('div[role="main"] button.CsEnBe')) {
      const name = b.querySelector('.Io6YTe')?.innerText?.trim();
      if (!name) continue;
      const countText = b.querySelector('.gSkmPd')?.innerText ?? '';
      const m = countText.match(/(\d+)\s*個地點/);
      out.push({ name, count: m ? Number(m[1]) : 0 });
    }
    return out;
  });
  return lists;
}

async function openList(page, name) {
  const button = page
    .locator('div[role="main"] button.CsEnBe')
    .filter({ has: page.locator('.Io6YTe', { hasText: exact(name) }) })
    .first();
  await button.click({ timeout: 10000 });
  await page.waitForTimeout(3500);
}

function exact(text) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*${escaped}\\s*$`);
}

async function readRows(page) {
  return page.evaluate(() => {
    const rows = [];
    for (const b of document.querySelectorAll('div[role="main"] button')) {
      const nameEl = b.querySelector('.fontHeadlineSmall');
      if (!nameEl) continue;
      const name = nameEl.innerText.trim().replace(/\s+/g, ' ');
      // 略過「純座標」的儲存點（24°08'58.0"N 120°39'54.3"E）
      if (!name || /^[\d\s°'".,NSEW]+$/.test(name)) continue;
      const ratingEl = b.querySelector('.MW4etd');
      const rating = ratingEl ? Number(ratingEl.innerText.trim()) : null;
      const spans = [...b.querySelectorAll('.IIrLbb span')].map((s) => s.innerText.trim()).filter(Boolean);
      const category = spans.at(-1) ?? null;
      const note = (b.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean).at(-1);
      rows.push({ name, rating: Number.isFinite(rating) ? rating : null, category, note });
    }
    return rows;
  });
}

async function loadAllRows(page, expected = 0) {
  let best = 0;
  for (let pass = 0; pass < 4; pass++) {
    const n = await scrollContainer(page, COUNT_ROWS, 500, 10, 800);
    if (n <= best && pass > 0) {
      // 沒有再增加：多等一下，Google 有時延遲才補上
      await page.waitForTimeout(5000);
      const after = await page.evaluate(COUNT_ROWS);
      if (after <= best) return after;
      best = after;
      continue;
    }
    best = n;
    if (expected && best >= expected) break;
    await page.waitForTimeout(2500);
  }
  return best;
}

async function scrapeList(page, list) {
  await openList(page, list.name);
  const url = page.url();
  const token = url.match(/!2s([\w-]{10,})/)?.[1] ?? null;
  const title = await page.title();

  if (!title.includes(list.name)) {
    log(`  ⚠ 開啟後標題不符（${title}），可能點錯或載入失敗`);
  }

  await page.waitForTimeout(1200);
  const expected = list.count || 0;
  const loaded = await loadAllRows(page, expected);
  const rows = await readRows(page);

  if (expected && rows.length < expected * 0.9) {
    log(`  ⚠ 預期 ${expected} 筆，只讀到 ${rows.length} 筆（可能仍在 lazy load）`);
  }
  return {
    slug: slugify(list.name),
    name: list.name,
    url: token ? `https://www.google.com/maps/placelists/list/${token}` : null,
    listToken: token,
    scrapedAt: new Date().toISOString(),
    expected,
    count: rows.length,
    places: rows,
  };
}

async function main() {
  await fs.mkdir(RAW_DIR, { recursive: true });
  const ctx = await launch();
  const page = ctx.pages()[0] ?? (await ctx.newPage());

  try {
    await openSavedPanel(page);
    let lists = await discoverLists(page);
    log(`發現 ${lists.length} 份清單：`);
    for (const l of lists) log(`  ・${l.name}（${l.count} 筆）`);

    if (lists.length === 0) {
      log('✖ 找不到任何清單。請先登入：npm run scrape -- --login');
      process.exitCode = 1;
      return;
    }
    if (ONLY) lists = lists.filter((l) => l.name === ONLY);
    if (LIMIT) lists = lists.slice(0, LIMIT);

    const results = [];
    for (const [i, list] of lists.entries()) {
      log(`\n[${i + 1}/${lists.length}] ${list.name}（${list.count} 筆）`);
      const outPath = path.join(RAW_DIR, `${slugify(list.name)}.json`);
      if (!argv.includes('--force')) {
        const cached = JSON.parse((await fs.readFile(outPath, 'utf8').catch(() => 'null'))?.replace(/^\uFEFF/, '') || 'null');
        if (cached && cached.count >= (list.count || 0) * 0.9) {
          log(`  ↷ 已有 ${cached.count} 筆，跳過（--force 可重抓）`);
          results.push(cached);
          continue;
        }
      }
      try {
        const payload = await scrapeList(page, list);
        await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
        results.push(payload);
        log(`  ✔ ${payload.slug}.json：${payload.count} 筆${payload.url ? `（${payload.url}）` : ''}`);
      } catch (err) {
        log(`  ✖ 失敗：${err.message}`);
      }
      // 回到「已儲存」面板
      try {
        await page.goBack({ timeout: 15000, waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1200);
        if ((await page.locator('div[role="main"] button.CsEnBe').count()) === 0) {
          await openSavedPanel(page);
        }
      } catch {
        await openSavedPanel(page);
      }
    }

    // 寫回 lists.config.json，保留既有 description，讓之後可以只用網址重抓
    if (!ONLY && !LIMIT) {
      const previous = JSON.parse((await fs.readFile(CONFIG_PATH, 'utf8').catch(() => '{}')).replace(/^\uFEFF/, ''));
      const prevByName = new Map((previous.lists ?? []).map((l) => [l.name, l]));
      const config = {
        lists: results.map((r) => ({
          slug: r.slug,
          name: r.name,
          url: r.url ?? prevByName.get(r.name)?.url ?? '',
          description: prevByName.get(r.name)?.description ?? '',
        })),
      };
      await fs.writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    }

    const total = results.reduce((n, r) => n + r.count, 0);
    log('\n──────── 總結 ────────');
    log(`清單 ${results.length} 份，地點 ${total} 筆`);
    log('下一步：npm run normalize');
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
