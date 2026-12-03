#!/usr/bin/env node
/**
 * 補查清單頁沒帶到的地點：逐一開啟 Google 地圖地點頁，讀地址與座標。
 * 只用於 `npm run meta` 之後仍缺資料的少數地點。
 *
 *   node scripts/fill-meta.mjs                補齊所有缺座標的地點
 *   node scripts/fill-meta.mjs --limit=20     只補 20 筆
 *   node scripts/fill-meta.mjs --concurrency=3
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countyOf } from './geo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLACES_PATH = path.join(ROOT, 'src', 'data', 'places.json');
const META_PATH = path.join(ROOT, 'data', 'places-meta.json');
const PROFILE_DIR = path.join(ROOT, '.playwright-profile');

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? null;
const HEADED = argv.includes('--headed');
const LIMIT = Number(flag('limit') ?? 0);
const CONCURRENCY = Number(flag('concurrency') ?? 3);

const clean = (s) => (s ?? '').replace(/\s+/g, '').replace(/[（）()【】\[\]｜|・·,，、。.\-—–'"“”]/g, '');

const readJson = async (file, fallback) => {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
};

async function launch() {
  return chromium.launch({
    headless: !HEADED,
    args: ['--disable-blink-features=AutomationControlled'],
  });
}

async function main() {
  const places = await readJson(PLACES_PATH, []);
  const known = await readJson(META_PATH, {});
  const names = [...new Set(places.map((p) => p.name).filter(Boolean))];
  const todo = names.filter((n) => known[n]?.lat == null);
  const list = LIMIT ? todo.slice(0, LIMIT) : todo;
  console.log(`缺座標 ${todo.length} 筆，本次處理 ${list.length} 筆（併發 ${CONCURRENCY}）`);

  const browser = await launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
  });
  await ctx.route('**/*', (route) => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });
  const pages = await Promise.all(Array.from({ length: CONCURRENCY }, () => ctx.newPage()));

  const read = async (page, name) => {
    let title = '';
    for (let i = 0; i < 20; i += 1) {
      title = await page
        .evaluate(() => {
          const t =
            document.querySelector('.DUwDvf')?.innerText || document.querySelector('h1')?.innerText || '';
          return t.trim();
        })
        .catch(() => '');
      if (title && title !== '結果' && title !== '搜尋結果') break;
      await page.waitForTimeout(300);
    }

    const info = await page.evaluate(() => {
      const addr =
        document.querySelector('button[data-item-id="address"]')?.getAttribute('aria-label') || '';
      let coords = null;
      try {
        const s = JSON.stringify(window.APP_INITIALIZATION_STATE);
        const m = [...s.matchAll(/\[null,null,(2[0-9]\.\d{3,}),(1[12][0-9]\.\d{3,})\]/g)];
        if (m[0]) coords = [Number(m[0][1]), Number(m[0][2])];
      } catch {}
      return { addr: addr.replace(/^地址:\s*/, '').trim(), coords };
    });

    if (!info.addr && !info.coords) return null;
    const a = clean(name);
    const b = clean(title);
    const body = clean(await page.evaluate(() => document.body.innerText).catch(() => ''));
    const ok = !b || b.includes(a.slice(0, 6)) || a.includes(b.slice(0, 6)) || body.includes(a.slice(0, 6));
    return ok ? info : null;
  };

  const lookup = async (page, name) => {
    await page.goto(`https://www.google.com/maps?q=${encodeURIComponent(name)}&hl=zh-TW`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    let hit = await read(page, name);
    if (hit) return hit;
    const first = page.locator('div[role="main"] a[href*="/maps/place/"]').first();
    if (await first.count().catch(() => 0)) {
      try {
        await first.click({ timeout: 4000 });
        await page.waitForTimeout(1500);
        hit = await read(page, name);
      } catch {}
    }
    return hit;
  };

  let cursor = 0;
  let done = 0;
  let found = 0;
  let dirty = false;

  const save = async () => {
    await fs.writeFile(META_PATH, `${JSON.stringify(known, null, 2)}\n`, 'utf8');
    dirty = false;
  };

  const worker = async (page) => {
    while (cursor < list.length) {
      const name = list[cursor++];
      let hit = null;
      try {
        hit = await lookup(page, name);
      } catch {}
      if (hit) {
        const county = countyOf(hit.addr, hit.coords?.[0], hit.coords?.[1]);
        known[name] = {
          address: hit.addr || '',
          lat: hit.coords?.[0] ?? null,
          lng: hit.coords?.[1] ?? null,
          county,
          closed: known[name]?.closed ?? false,
        };
        found += 1;
      }
      done += 1;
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

  console.log(`✔ 完成：處理 ${done} 筆，補到 ${found} 筆`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
