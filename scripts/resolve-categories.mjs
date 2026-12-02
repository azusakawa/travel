#!/usr/bin/env node
/**
 * 用公開的 Google 地圖頁面補齊「商家檔案類別」。
 *
 * 清單列上只有部分地點帶類型，其餘用 `https://www.google.com/maps?q=<名稱>` 查詢，
 * 讀取地點面板上的類別。不需要登入。
 *
 *   node scripts/resolve-categories.mjs               補齊所有缺類別的地點
 *   node scripts/resolve-categories.mjs --limit=50    只處理前 50 筆（測試）
 *   node scripts/resolve-categories.mjs --headed      顯示瀏覽器
 *
 * 產出：data/categories.json（名稱 → 類別），可中斷續跑。
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const OUT_PATH = path.join(ROOT, 'data', 'categories.json');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? null;
const HEADED = argv.includes('--headed');
const LIMIT = Number(flag('limit') ?? 0);
const CONCURRENCY = Number(flag('concurrency') ?? 8);

const STATUS_RE = /(永續歇業|永久歇業|已歇業|暫時關閉|暫停營業|停止營業)/;
// 這些類別太籠統，值得再查一次商家頁面拿更精確的類型（泰國餐廳、漢堡餐廳…）
const GENERIC = new Set([
  '餐廳', '餐館', '景點', '商店', '飯店', '酒店', '旅館', '其他', '未分類',
  '綜合餐廳', '美食', '購物', '住宿',
]);
const clean = (s) => (s ?? '').replace(/\s+/g, '').replace(/[（）()【】\[\]｜|・·,，、。.\-—–'"“”]/g, '');
const similar = (a, b) => {
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.includes(y) || y.includes(x);
};

const readJson = async (file, fallback) => {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
};

async function main() {
  const config = await readJson(CONFIG_PATH, { lists: [], excluded: [] });
  const excluded = config.excluded ?? [];
  const files = (await fs.readdir(RAW_DIR)).filter((f) => f.endsWith('.json'));

  const targets = [];
  const seen = new Set();
  for (const f of files) {
    const raw = await readJson(path.join(RAW_DIR, f), null);
    if (!raw?.places?.length) continue;
    if (excluded.some((x) => raw.name.includes(x))) continue;
    for (const p of raw.places) {
      if (!p.name || /^[\d\s°'".,NSEW]+$/.test(p.name)) continue;
      if (p.category && !STATUS_RE.test(p.category) && !GENERIC.has(p.category)) continue;
      if (seen.has(p.name)) continue;
      seen.add(p.name);
      targets.push(p.name);
    }
  }

  const known = await readJson(OUT_PATH, {});
  const isSpecific = (n) => {
    const c = known[n]?.category;
    return Boolean(c) && !GENERIC.has(c);
  };
  const todo = targets.filter((n) => !isSpecific(n));
  const list = LIMIT ? todo.slice(0, LIMIT) : todo;
  console.log(`需要查詢 ${todo.length} 筆，本次處理 ${list.length} 筆（併發 ${CONCURRENCY}）`);

  const browser = await chromium.launch({ headless: !HEADED });
  const ctx = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1280, height: 900 } });
  // 圖片、影片、字型對讀取文字沒有幫助，封鎖後載入快很多
  await ctx.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });
  const pages = await Promise.all(Array.from({ length: CONCURRENCY }, () => ctx.newPage()));

  let done = 0;
  let found = 0;
  let cursor = 0;
  let dirty = false;

  const save = async () => {
    await fs.writeFile(OUT_PATH, `${JSON.stringify(known, null, 2)}\n`, 'utf8');
    dirty = false;
  };

  const readPanel = async (page, expectName) => {
    // 最多等 6 秒，等 h1 出現後再讀類別
    let title = '';
    for (let i = 0; i < 20; i += 1) {
      title = (await page.locator('h1').first().innerText().catch(() => '')).trim();
      if (title) break;
      await page.waitForTimeout(300);
    }
    if (!title) return null;

    const body = await page.evaluate(() => document.body.innerText).catch(() => '');

    const nameOk =
      similar(expectName, title) ||
      clean(body).includes(clean(expectName).slice(0, 6));

    const btn = page.locator('button[jsaction*=".category"]').first();
    try {
      await btn.waitFor({ state: 'visible', timeout: 3000 });
      const category = (await btn.innerText()).trim();
      if (category && nameOk) return { category, title };
    } catch {}

    // 搜尋結果頁會把「暫時關閉」等字樣列在同一頁，不能據此判定已歇業；
    // 沒有類別按鈕就不硬猜，交由呼叫端點開第一筆再讀。
    return null;
  };

  const lookup = async (page, name) => {
    await page.goto(`https://www.google.com/maps?q=${encodeURIComponent(name)}&hl=zh-TW`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    let hit = await readPanel(page, name);
    if (hit) return hit;

    // 搜尋結果列表：點第一筆，再讀面板
    const first = page.locator('div[role="main"] a[href*="/maps/place/"]').first();
    if (await first.count().catch(() => 0)) {
      try {
        await first.click({ timeout: 4000 });
        await page.waitForTimeout(1000);
        hit = await readPanel(page, name);
        if (hit) return hit;
      } catch {}
    }

    // 名稱含括號／分店說明時，改用主要名稱再試一次
    const simplified = name.split(/[（(｜|]/)[0].trim();
    if (simplified && simplified !== name) {
      await page.goto(`https://www.google.com/maps?q=${encodeURIComponent(simplified)}&hl=zh-TW`, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      });
      hit = await readPanel(page, simplified);
      if (hit) return hit;
    }
    return null;
  };

  const worker = async (page) => {
    while (cursor < list.length) {
      const name = list[cursor++];
      let hit = null;
      try {
        hit = await lookup(page, name);
      } catch {}
      if (hit) {
        known[name] = { category: hit.category, matched: hit.title };
        found++;
      } else {
        known[name] = { category: null, matched: null };
      }
      done++;
      dirty = true;
      if (done % 20 === 0) {
        await save();
        console.log(`  進度 ${done}/${list.length}（成功 ${found}）`);
      }
    }
  };

  try {
    await Promise.all(pages.map((p) => worker(p)));
  } finally {
    if (dirty) await save();
    await browser.close().catch(() => {});
  }

  console.log(`✔ 完成：查詢 ${done} 筆，取得類別 ${found} 筆，結果在 data/categories.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
