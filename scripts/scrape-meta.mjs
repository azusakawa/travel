#!/usr/bin/env node
/**
 * 從「已儲存清單」頁面一次抓回整批地點的地址與座標。
 *
 * 每個清單頁面的 APP_INITIALIZATION_STATE 就含全部地點的座標，
 * 因此 26 個清單只要 26 次載入，不必逐一查 2,400 個地點。
 *
 *   node scripts/scrape-meta.mjs
 *   node scripts/scrape-meta.mjs --only=咖啡店
 *   node scripts/scrape-meta.mjs --headed
 *
 * 需要先 `npm run scrape -- --login` 登入（.playwright-profile）。
 * 產出：data/places-meta.json（名稱 → 地址、座標、縣市），可重複執行。
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countyOf } from './geo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');
const OUT_PATH = path.join(ROOT, 'data', 'places-meta.json');
const PROFILE_DIR = path.join(ROOT, '.playwright-profile');

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? null;
const HEADED = argv.includes('--headed');
const ONLY = flag('only');

const readJson = async (file, fallback) => {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
};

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

async function main() {
  const config = await readJson(CONFIG_PATH, { lists: [], excluded: [] });
  const excluded = config.excluded ?? [];
  const lists = (config.lists ?? []).filter(
    (l) => l.url && !excluded.some((x) => l.name.includes(x)) && (!ONLY || l.name === ONLY),
  );
  const known = await readJson(OUT_PATH, {});
  console.log(`清單 ${lists.length} 個，已有 ${Object.keys(known).length} 筆資料`);

  const ctx = await launch();
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  let total = 0;
  let added = 0;

  try {
    for (const list of lists) {
      const url = list.url + (list.url.includes('?') ? '&' : '?') + 'hl=zh-TW';
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(4500);
        const rows = await page.evaluate(() => {
          const roots = [];
          const collect = (node, depth) => {
            if (depth > 12) return;
            if (typeof node === 'string') {
              if (node.startsWith(")]}'")) roots.push(node);
              return;
            }
            if (Array.isArray(node)) {
              node.forEach((x) => collect(x, depth + 1));
            } else if (node && typeof node === 'object') {
              Object.values(node).forEach((x) => collect(x, depth + 1));
            }
          };
          collect(window.APP_INITIALIZATION_STATE, 0);

          const out = [];
          const walk = (node) => {
            if (!Array.isArray(node)) return;
            const inner = node[1];
            if (
              Array.isArray(inner) &&
              Array.isArray(inner[5]) &&
              typeof inner[5][2] === 'number' &&
              typeof node[2] === 'string'
            ) {
              out.push({ name: node[2], addr: inner[4] || '', lat: inner[5][2], lng: inner[5][3] });
            }
            for (const x of node) walk(x);
          };
          for (const raw of roots) {
            try {
              walk(JSON.parse(raw.replace(/^\)\]\}'\s*/, '')));
            } catch {}
          }
          return out;
        });

        let hit = 0;
        for (const row of rows) {
          if (!row.name || row.lat == null) continue;
          const county = countyOf(row.addr, row.lat, row.lng);
          known[row.name] = {
            address: row.addr || known[row.name]?.address || '',
            lat: row.lat,
            lng: row.lng,
            county,
            closed: known[row.name]?.closed ?? false,
          };
          hit += 1;
          if (!known[row.name]) added += 1;
        }
        total += rows.length;
        console.log(`  ${list.name}：${hit} 筆`);
      } catch (err) {
        console.log(`  ${list.name}：失敗 ${String(err).slice(0, 60)}`);
      }
      await fs.writeFile(OUT_PATH, `${JSON.stringify(known, null, 2)}\n`, 'utf8');
    }
  } finally {
    await ctx.close().catch(() => {});
  }

  const entries = Object.values(known);
  const withCoord = entries.filter((x) => x.lat != null).length;
  const withCounty = entries.filter((x) => x.county).length;
  console.log(
    `✔ 完成：讀到 ${total} 筆，資料庫 ${entries.length} 筆（座標 ${withCoord}、縣市 ${withCounty}）`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
