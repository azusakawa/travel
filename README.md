# 我的旅遊地圖

把 Google Maps 裡「已儲存」的所有清單，變成一個純靜態的旅遊網站：景點、美食、評分、筆記與分類，全部由資料檔驅動，推到 GitHub 就自動上線。

- **框架**：Astro 5（SSG）＋ Tailwind CSS 4
- **部署**：GitHub Pages（GitHub Actions 自動建置）
- **資料**：`src/data/places.json`、`src/data/lists.json`（網站唯一資料來源）
- **抓取**：Playwright 直接讀你已登入的 Google Maps「已儲存」面板

## 本機開發

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # 產出 dist/
```

## 資料流程

```
Google Maps 已儲存面板
        │  npm run scrape:saved   （Playwright，需登入）
        ▼
data/raw/<清單>.json                 每份清單的原始地點
        │  npm run normalize       （去重、分類、排序）
        ▼
src/data/places.json + lists.json    網站資料
        │  npm run build
        ▼
dist/                                GitHub Pages
```

### 第一次設定（只需一次）

```bash
npx playwright install chromium     # 安裝瀏覽器
npm run scrape -- --login           # 開瀏覽器，登入 Google，然後關掉視窗
```

登入狀態存在 `.playwright-profile/`（已列入 `.gitignore`，不會上傳）。

### 抓取 + 產生網站資料

```bash
npm run scrape:saved     # 自動探索所有清單並抓取，同時更新 lists.config.json
npm run normalize        # 產生 src/data/places.json 與 lists.json
npm run dev
```

常用參數：

| 指令 | 用途 |
| --- | --- |
| `npm run scrape:saved -- --only=咖啡店` | 只抓某一份清單 |
| `npm run scrape:saved -- --limit=3` | 只抓前 3 份清單（測試） |
| `npm run scrape:saved -- --force` | 忽略已有檔案，全部重抓 |
| `npm run scrape:saved -- --headed` | 顯示瀏覽器，除錯用 |
| `npm run discover` | 只列出偵測到的清單與網址，不抓取 |

`scrape:saved` 會跳過已經抓過且筆數足夠的清單，可以中斷後繼續跑。每份清單抓完就立刻寫檔。

### 抓不到資料時

- 先確認登入還有效：`npm run scrape -- --login`
- 私有清單一定要在登入狀態下才看得到
- Google 改版導致抓不到，改 `scripts/scrape-saved.mjs` 裡的 `readRows()` / `discoverLists()` 選擇器
- 也可以用單一清單網址抓：把分享連結貼進 `lists.config.json` 後跑 `npm run scrape`

## 分類規則

兩個層次：

1. **清單**（`lists.json`）— 你自己的分類，例如「咖啡店」「甜點・烘焙」「景點・古蹟」。網站的分類頁就是這些清單。
2. **地點類型**（`places.category`）— Google 地圖上的地點類型，例如「拉麵店」「藝術博物館」「國內機場」，顯示在地點卡片與明細頁。

`places.categoryGroup`（景點／美食／購物／住宿／其他）由清單名稱自動判斷（`scripts/normalize.mjs` 的 `LIST_GROUP_RULES`），可在那裡調整。

想手動改某個地點，編輯 `data/overrides.json`：

```json
{
  "山頭火拉麵": { "category": "拉麵店", "categoryGroup": "美食", "notes": "鹽味，排隊 20 分" }
}
```

`notes`、`photo`、`rating` 手動改過的值，重新抓取時會保留。

> 自動抓取**不會**寫入 `notes`：Google 清單列上的最後一行常常是第二個類型字串（例如「商店」「馬棚」），無法可靠區分是不是你寫的註記，寧可留空。要註記請用 `overrides.json`。
>
> 只有座標、沒有名稱的儲存點（例如皮克敏明信片）會被略過，因為無法顯示成有意義的地點。

### 想用 Google 官方 API 補類型？

`npm run enrich` 支援 Places API (New)：在 `.env` 設定 `GOOGLE_MAPS_API_KEY`，就會用 `placeId` 查 `primaryTypeDisplayName`（需要 `placeId`，目前從清單列抓到的資料沒有，屬於選用功能）。

## 部署到 GitHub Pages

1. 推上 GitHub：

   ```bash
   gh repo create travel --public --source=. --remote=origin --push
   ```

2. repo → **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**
3. 之後每次 push 到 `main`，`.github/workflows/deploy.yml` 會自動建置與部署
4. 網址：`https://<你的帳號>.github.io/<repo>/`

Workflow 會自動處理 `base`：repo 名稱是 `<帳號>.github.io` 時用根路徑，否則用 `/<repo>/`。

## 疑難排解

| 症狀 | 處理 |
| --- | --- |
| 找不到清單 | 登入過期，重跑 `npm run scrape -- --login` |
| 某清單筆數少於 Google 顯示的數字 | 捲動沒載完，重跑該清單（`--only=名稱 --force`） |
| 分類幾乎都是「其他」 | 清單名稱不含可辨識關鍵字，調整 `LIST_GROUP_RULES` 或 `overrides.json` |
| 建置很久 | 景點頁數量多（數千頁），正常；Astro 約 1–2 分鐘 |
| 地圖空白 | 地點沒有座標，改用名稱嵌入 Google Maps；確認名稱正確 |

> 抓取 Google Maps 頁面屬於非官方作法，可能因改版或風控失效，且受 Google 服務條款限制；這是私人備份用途。長期方案是改用 Google Takeout 匯出（「地圖（你的地點）」），再轉成同樣的 `data/raw` 格式。
