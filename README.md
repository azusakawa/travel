# 我的旅遊地圖

把 Google Maps 裡「已儲存」的地點，依**每個地點的商家檔案類別**（餐廳、咖啡廳、博物館、飯店…）整理成一個純靜態的旅遊網站，推到 GitHub 就自動上線。

- **框架**：Astro 5（SSG）＋ Tailwind CSS 4
- **部署**：GitHub Pages（GitHub Actions 自動建置）
- **資料**：`src/data/places.json`、`src/data/categories.json`（網站唯一資料來源）
- **抓取**：Playwright 直接讀已登入的 Google Maps「已儲存」面板，再逐筆查商家類別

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
        │  npm run resolve        （逐筆查 Google 商家檔案類別）
        ▼
data/categories.json                 名稱 → 商家類別（可中斷續跑）
        │  npm run meta           （讀清單頁內嵌資料，補地址、座標、縣市）
        ▼
data/places-meta.json                名稱 → 地址／座標／縣市
        │  npm run normalize       （排除清單、去重、分類、縣市、排序）
        ▼
src/data/places.json + categories.json
public/data/places.json              前端一次載入的精簡資料
        │  npm run build
        ▼
dist/                                GitHub Pages（只有一頁）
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
npm run resolve          # 補齊商家類別（不需登入，可中斷續跑）
npm run meta             # 補地址、座標、縣市（讀清單頁內嵌資料，約 3 分鐘）
npm run normalize        # 產生 src/data/places.json 與 categories.json
npm run dev
```

`npm run meta` 只載入 25 份清單頁，不會逐一查 2,400 個地點，因此比逐筆查詢快上百倍。少數清單頁沒帶到的地點，可再跑 `node scripts/fill-meta.mjs` 逐一補齊。

常用參數：

| 指令 | 用途 |
| --- | --- |
| `npm run scrape:saved -- --only=咖啡店` | 只抓某一份清單 |
| `npm run scrape:saved -- --limit=3` | 只抓前 3 份清單（測試） |
| `npm run scrape:saved -- --force` | 忽略已有檔案，全部重抓 |
| `npm run scrape:saved -- --headed` | 顯示瀏覽器，除錯用 |
| `npm run resolve -- --limit=50` | 只查 50 筆類別（測試） |
| `npm run resolve -- --concurrency=6` | 調整同時查詢的分頁數 |
| `npm run meta -- --only=咖啡店` | 只補某份清單的地址座標 |
| `node scripts/fill-meta.mjs --limit=20` | 逐一補齊缺座標的地點（少量用） |
| `npm run discover` | 只列出偵測到的清單與網址，不抓取 |

`scrape:saved` 會跳過已經抓過且筆數足夠的清單；`resolve` 會跳過 `data/categories.json` 已查過的名稱。兩者都可以中斷後繼續跑。

### 抓不到資料時

- 先確認登入還有效：`npm run scrape -- --login`
- 私有清單一定要在登入狀態下才看得到
- Google 改版導致抓不到，改 `scripts/scrape-saved.mjs` 裡的 `readRows()` / `discoverLists()` 選擇器
- 也可以用單一清單網址抓：把分享連結貼進 `lists.config.json` 後跑 `npm run scrape`

## 分類規則

網站只有一個分類軸：**商家檔案類別**（`places.category`），大類（`places.categoryGroup`：美食／景點／購物／住宿／其他）由類別名稱推導。清單只用來標示「來源清單」，不再當分類。

類別的優先序（`scripts/normalize.mjs`）：

1. `data/overrides.json` 手動指定
2. 清單列上抓到的 Google 類別
3. `data/categories.json`（`npm run resolve` 逐筆查到的商家類別）
4. 清單名稱的預設類別（例如「咖啡店」清單裡的漏網地點）
5. 店名關鍵字（僅在 Google 只給「餐廳」這種籠統值時，用 `scripts/category-map.json` 補成咖哩店、壽司店等）
6. 未分類

同一種地點的寫法會收斂（`CATEGORY_CANON`，例如「咖啡店／咖啡專賣店 → 咖啡廳」）；大類判斷在 `CATEGORY_GROUP_RULES`，可自行增減關鍵字。

### 排除清單

不想出現在網站上的清單，列在 `lists.config.json` 的 `excluded` 陣列（比對清單名稱）：

```json
{ "excluded": ["皮克敏明信片地點", "台灣朝聖地圖"] }
```

`normalize` 會整份略過，連同裡面的地點一起排除。

### 手動覆寫

```json
{
  "山頭火拉麵": { "category": "拉麵店", "categoryGroup": "美食", "notes": "鹽味，排隊 20 分" }
}
```

`notes`、`photo`、`rating` 手動改過的值，重新抓取時會保留。

> 自動抓取**不會**寫入 `notes`：Google 清單列上的最後一行常常是第二個類型字串（例如「商店」「馬棚」），無法可靠區分是不是你寫的註記，寧可留空。要註記請用 `overrides.json`。
>
> 只有座標、沒有名稱的儲存點會被略過，因為無法顯示成有意義的地點。
>
> 已歇業的地點仍會保留；預設不顯示，可用工具列的「顯示歇業」切換，並在清單與詳細面板標記「已歇業」。

## 網站結構

整個網站只有**一頁**：`src/pages/index.astro`。

- 搜尋、大類、類別、縣市、排序、地點詳細資料全部在同一頁完成，不跳頁
- 縣市只做到縣市層級（地址優先，缺地址時用座標推最近縣市）
- 沒有獨立地圖頁；點開地點後，詳情面板下方會顯示以該地點為中心的小地圖，清單中其他地點同步以分類 emoji 標出，可拖曳查看周邊
- 地圖上的點就是該地點的分類 emoji（例如漢堡包餐廳是 🍔、咖啡廳是 ☕、公園是 🌳），依類別自動對應；選取中的地點會放大加外框
- 地圖用 Leaflet + OpenStreetMap，不需要 API key；深色模式以 CSS 濾鏡調整圖磚；點地圖上其他 emoji 可直接切換地點
- 按「使用我的位置」後以 Haversine 距離由近到遠排列，並在每列顯示距離；可再快篩 1／5／20 km
- 已歇業預設隱藏，工具列可切換顯示
- 地點詳細資料在清單旁以滑出面板顯示：桌面是右側分割視圖（清單不消失），手機是整頁滑入；每個地點都有 `?place=<id>` 深連結，開啟即顯示面板
- 面板支援鍵盤操作（Tab、Esc 關閉、關閉後焦點回到原列），並尊重「減少動態」設定
- 資料由 `public/data/places.json` 一次載入（單一請求、瀏覽器快取），首頁 HTML 維持在幾十 KB
- 有 favicon、PWA manifest、Open Graph 分享圖；品牌素材可用 `npm run assets` 重新產生
- 沒有類別頁、沒有地點頁、沒有清單頁，建置只需產生一個 HTML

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
| 分類幾乎都是「其他」 | 類別名稱不在 `CATEGORY_GROUP_RULES` 內，補關鍵字或用 `overrides.json` |
| 地點被歸到清單預設類別 | 該地點查不到商家類別（常見於已歇業），用 `overrides.json` 指定 |
| 建置很久 | 現在只有一頁，正常約 1–2 秒 |
| 地圖空白 | 需要連線才能載入 OpenStreetMap 圖磚；沒有座標的地點不會出現在地圖上 |

> 抓取 Google Maps 頁面屬於非官方作法，可能因改版或風控失效，且受 Google 服務條款限制；這是私人備份用途。
