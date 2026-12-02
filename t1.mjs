import { chromium } from "playwright";
const names = ["上善若水","爛漫小料理","鐵道藝術村","加路蘭遊憩區"];
const b = await chromium.launch();
const ctx = await b.newContext({ locale: "zh-TW", viewport: { width: 1280, height: 900 } });
await ctx.route("**/*", r => ["image","media","font"].includes(r.request().resourceType()) ? r.abort() : r.continue());
const page = await ctx.newPage();
for (const n of names) {
  await page.goto("https://www.google.com/maps?q="+encodeURIComponent(n)+"&hl=zh-TW", { waitUntil: "domcontentloaded", timeout: 20000 });
  let title="";
  for (let i=0;i<15;i++){ title=(await page.locator("h1").first().innerText().catch(()=>"")).trim(); if(title) break; await page.waitForTimeout(300); }
  const cats = await page.locator('button[jsaction*=".category"]').allInnerTexts().catch(()=>[]);
  const body = await page.evaluate(()=>document.body.innerText).catch(()=>"");
  console.log(JSON.stringify({ q:n, title, cats: cats.map(x=>x.trim()), closed: /歇業|關閉/.test(body) }));
}
await b.close();
