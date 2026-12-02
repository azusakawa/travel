import { chromium } from "playwright";
const names = ["氧森谷花園餐廳","紅磚園邸","空軍三重一村","綠盈牧場"];
const b = await chromium.launch();
const ctx = await b.newContext({ locale: "zh-TW", viewport: { width: 1280, height: 900 } });
await ctx.route("**/*", r => ["image","media","font"].includes(r.request().resourceType()) ? r.abort() : r.continue());
const page = await ctx.newPage();
for (const n of names) {
  await page.goto("https://www.google.com/maps?q="+encodeURIComponent(n)+"&hl=zh-TW", { waitUntil: "domcontentloaded", timeout: 25000 });
  let title="";
  for (let i=0;i<20;i++){ title=(await page.locator("h1").first().innerText().catch(()=>"")).trim(); if(title) break; await page.waitForTimeout(300); }
  const cats = await page.locator('button[jsaction*=".category"]').allInnerTexts().catch(()=>[]);
  const links = await page.locator('div[role="main"] a[href*="/maps/place/"]').count();
  const closed = await page.evaluate(()=>/永久歇業|已歇業|暫時關閉/.test(document.body.innerText)).catch(()=>false);
  console.log(JSON.stringify({ n, title, cats: cats.map(x=>x.trim()), links, closed }));
}
await b.close();
