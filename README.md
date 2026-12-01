# 我的旅遊地圖

把 Google Maps 的「已儲存清單」變成一個純靜態的旅遊網站：景點、美食、筆記、分類，全部由資料檔驅動，推到 GitHub 就自動上線。

- **框架**：Astro 5（SSG）＋ Tailwind CSS 4
- **部署**：GitHub Pages（GitHub Actions 自動建置）
- **資料**：`src/data/places.json`（網站唯一資料來源）
- **抓取**：Playwright 讀取你的 Google Maps 清單，存成 `data/raw/*.json` 後正規化

## 本機開發

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # 產出 dist/
```

## 第一次設定資料

### 1. 安裝瀏覽器（只需一次）

```bash
npx playwright install chromium
```

### 2. 登入 Google（只需一次，或 cookie 過期時）

```bash
npm run scrape -- --login
```

會開一個瀏覽器視窗，登入 Google 並確認左側「已儲存」看得到清單，回到終端按 Enter。登入狀態存在 `.playwright-profile/`（已列入 `.gitignore`，不會上傳）。

### 3. 填入清單連結

Google Maps → 已儲存 → 選一份清單 → 「分享」→ 複製連結，貼進 `lists.config.json`：

```json
{
  "lists": [
    {
      "slug": "kaohsiung",
      "name": "高雄",
      "url": "https://www.google.com/maps/placelists/list/xxxxxxxx",
      "description": "港都散步與吃食"
    }
  ]
}
```

- `slug`：網址用（`/lists/kaohsiung`），同時是 `lists.json` 的 `id`
- `name`：網站上顯示的清單名稱

### 4. 抓取 → 正規化

```bash
npm run scrape      # 產生 data/raw/<slug>.json
npm run normalize   # 產生 src/data/places.json + lists.json
npm run dev         # 看結果
```

`normalize` 是冪等的：同樣的輸入一定產生同樣的輸出，方便 git diff。

### 5.（選用）用 Google Places API 補上官方地點類型

Google Maps 清單本身不帶「地點類型」，最準的方式是 Places API (New)：

1. 到 Google Cloud Console 啟用 **Places API (New)** 並建立 API key
2. 複製 `.env.example` 為 `.env`，填入 `GOOGLE_MAPS_API_KEY=...`
3. 執行：

```bash
npm run enrich
```

每筆地點會用 `placeId` 查詢 `primaryTypeDisplayName`（例如「拉麵店」「咖啡廳」「博物館」）寫入 `category`，並依 `types` 對應到 `categoryGroup`。結果快取在 `data/raw/enrich-cache.json`，重跑不會重複計費。

## 分類怎麼運作

優先序由高到低：

1. **`data/overrides.json`** — 手動指定，永遠優先。key 用 `placeId` 或地點名稱：
   ```json
   { "山頭火拉麵": { "category": "拉麵店", "categoryGroup": "美食", "notes": "鹽味，排隊 20 分" } }
   ```
2. **`npm run enrich`** — Google 官方地點類型
3. **`scripts/category-map.json`** — 用名稱／地址裡的關鍵字猜（60+ 個台灣常見類別）
4. 都沒中 → `未分類` / `其他`

`categoryGroup` 只有五種：`景點`、`美食`、`購物`、`住宿`、`其他`。
`notes`、`photo`、`rating` 若你手動改過，重新抓取時會保留。

## 部署到 GitHub Pages

1. 建立 repo 並推上去：

   ```bash
   gh repo create travel --public --source=. --remote=origin --push
   ```

2. repo → **Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**
3. 之後每次 push 到 `main`，`.github/workflows/deploy.yml` 會自動建置並部署
4. 網址：`https://<你的帳號>.github.io/<repo>/`

Workflow 會自動處理 `base` 路徑：若 repo 名稱是 `<帳號>.github.io` 就用根路徑，否則用 `/<repo>/`。

## 疑難排解

| 症狀 | 處理 |
| --- | --- |
| 抓到 0 筆 | 先跑 `npm run scrape -- --login` 登入；或在 `--headless` 模式下被 Google 擋，改用預設的有頭模式 |
| 只抓到部分地點 | 清單太長、lazy load 沒載完；重跑一次，或把清單拆小 |
| 私有清單抓不到 | 必須維持登入狀態（`.playwright-profile/`），cookie 過期就重新 `--login` |
| Google 改版導致抓不到 | 改 `scripts/scrape.mjs` 的 `extractEmbedded()` / `extractDom()` 抽取層；備援方案是用 Google Takeout 匯出後自行轉成 `data/raw` 格式 |
| 分類幾乎都是「未分類」 | 設定 `GOOGLE_MAPS_API_KEY` 跑 `npm run enrich`，或在 `data/overrides.json` 手動指定 |
| 圖片都是漸層 | `photo` 為 null 時的設計；可在 `overrides.json` 指定圖片網址 |

> 注意：抓取 Google Maps 頁面屬於非官方作法，可能因改版或風控失效，且受 Google 服務條款限制。這是私人備份用途；若長期使用，建議改用 Google Takeout 匯出（`地圖（你的地點）`），再轉成同樣的 `data/raw` 格式。
