import { chromium } from "playwright";
import fs from "node:fs";
const log = (m) => fs.appendFileSync("tlog.txt", m + "\n");
try {
  log("launch");
  const b = await chromium.launch({ headless: true });
  log("launched");
  const ctx = await b.newContext({ locale: "zh-TW", viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  log("goto");
  const r = await page.goto("https://www.google.com/maps?q=" + encodeURIComponent("氧森谷花園餐廳") + "&hl=zh-TW", { waitUntil: "domcontentloaded", timeout: 30000 });
  log("status " + r.status());
  await page.waitForTimeout(3000);
  const title = await page.locator("h1").first().innerText().catch(()=>"");
  const cats = await page.locator('button[jsaction*=".category"]').allInnerTexts().catch(()=>[]);
  const links = await page.locator('div[role="main"] a[href*="/maps/place/"]').count();
  log(JSON.stringify({ title, cats, links }));
  await b.close();
  log("done");
} catch (e) {
  log("ERR " + e.message.slice(0,300));
  process.exit(1);
}
