// 重新產生品牌素材：favicon、PWA 圖示、分享預覽圖
// 用法：npm run assets
import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const places = JSON.parse(await fs.readFile('src/data/places.json', 'utf8'));
const categories = JSON.parse(await fs.readFile('src/data/categories.json', 'utf8'));
const counties = new Set(places.map((p) => p.county).filter(Boolean)).size;
const stats = `${places.length.toLocaleString('en-US')} 地點 · ${categories.length} 類別 · ${counties} 縣市`;

const iconHtml = (size) => `<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:#1c1a17;display:flex;align-items:center;justify-content:center">
  <svg viewBox="0 0 64 64" width="${Math.round(size * 0.58)}" height="${Math.round(size * 0.58)}">
    <path d="M32 12c-8.1 0-14.5 6.3-14.5 14.2C17.5 36.6 32 52 32 52s14.5-15.4 14.5-25.8C46.5 18.3 40.1 12 32 12z" fill="#f6f1e7"/>
    <circle cx="32" cy="26.4" r="5.2" fill="#1c1a17"/>
  </svg>
</body></html>`;

const ogHtml = `<!doctype html><html><head>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@700&family=Noto+Sans+TC:wght@400;500&display=swap" rel="stylesheet">
<style>
  * { box-sizing: border-box; }
  body { margin:0; width:1200px; height:630px; background:#f6f1e7; color:#1c1a17;
    font-family:'Noto Sans TC', sans-serif; padding:72px 80px; display:flex; flex-direction:column; justify-content:space-between; }
  .eyebrow { font-size:18px; letter-spacing:.38em; color:#6b6256; }
  h1 { font-family:'Noto Serif TC', serif; font-size:104px; line-height:1.1; margin:22px 0 0; letter-spacing:.02em; }
  .sub { font-size:29px; color:#6b6256; margin:20px 0 0; }
  .foot { display:flex; align-items:flex-end; justify-content:space-between; border-top:1px solid #d9d0bf; padding-top:30px; }
  .stats { font-size:26px; margin:0; font-variant-numeric:tabular-nums; }
  .mark { width:104px; height:104px; }
</style></head><body>
  <div>
    <div class="eyebrow">TRAVEL JOURNAL</div>
    <h1>我的旅遊地圖</h1>
    <p class="sub">依類別與縣市瀏覽，用目前位置排出距離</p>
  </div>
  <div class="foot">
    <p class="stats">${stats}</p>
    <svg class="mark" viewBox="0 0 64 64">
      <path d="M32 12c-8.1 0-14.5 6.3-14.5 14.2C17.5 36.6 32 52 32 52s14.5-15.4 14.5-25.8C46.5 18.3 40.1 12 32 12z" fill="#1c1a17"/>
      <circle cx="32" cy="26.4" r="5.2" fill="#f6f1e7"/>
    </svg>
  </div>
</body></html>`;

const browser = await chromium.launch();

for (const [file, size] of [
  ['public/icon-192.png', 192],
  ['public/icon-512.png', 512],
  ['public/apple-touch-icon.png', 180],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(iconHtml(size));
  await page.screenshot({ path: file });
  await page.close();
  console.log(file, (await fs.stat(file)).size);
}

{
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(ogHtml, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'public/og.png' });
  await page.close();
  console.log('public/og.png', (await fs.stat('public/og.png')).size);
}

await browser.close();
