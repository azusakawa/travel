#!/usr/bin/env node
/**
 * 自動探索 Google Maps 帳號裡的所有「已儲存清單」，寫入 lists.config.json。
 *
 *   node scripts/discover.mjs            讀取並列出清單
 *   node scripts/discover.mjs --write    同時覆寫 lists.config.json（保留既有 description）
 *
 * 需要先 `npm run scrape -- --login` 登入過。
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROFILE_DIR = path.join(ROOT, '.playwright-profile');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');
const WRITE = process.argv.includes('--write');

const log = (...a) => console.log(...a);

const slugify = (name) =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .slice(0, 40) || 'list';

async function launch() {
  const base = {
    headless: !process.argv.includes('--headed'),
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
  const ctx = await launch();
  const page = ctx.pages()[0] ?? (await ctx.newPage());

  try {
    await page.goto('https://www.google.com/maps?hl=zh-TW', { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(4000);

    const loggedIn = await page.evaluate(() => {
      const t = document.body.innerText || '';
      const hasAccount = !!document.querySelector(
        'a[aria-label*="Google 帳戶"], img[aria-label*="個人資料"], button[aria-label*="Google 帳戶"]',
      );
      return { hasAccount, hasLogin: /\b登入\b/.test(t) };
    });
    log(`登入狀態：${JSON.stringify(loggedIn)}`);
    if (!loggedIn.hasAccount) {
      log('⚠ 看起來尚未登入。請先執行 `npm run scrape -- --login` 完成登入。');
    }

    // 左側「已儲存」
    const saved = page.locator('[jsaction*="navigationrail.saved"]').first();
    if (await saved.count()) {
      await saved.click({ timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(3000);
    }

    // 清單面板可能需要再點「清單」分頁
    for (const label of ['清單', '已儲存清單', 'Lists']) {
      const tab = page.locator(`button:has-text("${label}"), [role="tab"]:has-text("${label}")`).first();
      if (await tab.count()) {
        await tab.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1500);
        break;
      }
    }

    // 捲動讓所有清單出現
    for (let i = 0; i < 10; i++) {
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(500);
    }

    const lists = await page.evaluate(() => {
      const out = new Map();
      for (const a of document.querySelectorAll('a[href*="/maps/placelists/list/"]')) {
        const href = a.href.split('?')[0];
        if (out.has(href)) continue;
        const label = (a.getAttribute('aria-label') || a.innerText || '').trim().split('\n')[0];
        const name = label.replace(/\s*清單$/, '').trim();
        if (name) out.set(href, { name, url: href });
      }
      return [...out.values()];
    });

    const bodySnippet = await page.evaluate(() => (document.body.innerText || '').slice(0, 600));
    log(`找到 ${lists.length} 份清單`);
    for (const l of lists) log(`・${l.name}  ${l.url}`);

    if (lists.length === 0) {
      log('—— 頁面文字（前 600 字）——');
      log(bodySnippet);
      log('\n可能原因：未登入、面板結構改版、或「已儲存」不在左側導覽。');
      process.exitCode = 1;
      return;
    }

    if (WRITE) {
      const previous = JSON.parse((await fs.readFile(CONFIG_PATH, 'utf8').catch(() => '{}')).replace(/^\uFEFF/, ''));
      const prevByUrl = new Map((previous.lists ?? []).map((l) => [l.url, l]));
      const used = new Set();
      const next = lists.map((l) => {
        let slug = slugify(l.name);
        let n = 2;
        while (used.has(slug)) slug = `${slugify(l.name)}-${n++}`;
        used.add(slug);
        return {
          slug,
          name: l.name,
          url: l.url,
          description: prevByUrl.get(l.url)?.description ?? '',
        };
      });
      await fs.writeFile(CONFIG_PATH, `${JSON.stringify({ lists: next }, null, 2)}\n`, 'utf8');
      log(`\n✔ 已寫入 lists.config.json（${next.length} 份清單）`);
      log('下一步：npm run scrape && npm run normalize');
    }
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
