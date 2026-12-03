#!/usr/bin/env node
/**
 * 把 data/raw/*.json 併成網站用的資料檔：
 *   src/data/places.json      地點（以「商家檔案類別」分類）
 *   src/data/categories.json  類別（網站主要瀏覽軸）
 *   src/data/lists.json       來源清單（僅作為出處，不再當分類）
 *
 *   node scripts/normalize.mjs
 *
 * 類別優先序：data/overrides.json > 清單列上的 Google 類別 > data/categories.json（查詢補齊）> 清單預設
 * 大類由類別名稱推導（美食／景點／購物／住宿／其他）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { countyOf } from './geo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');
const OVERRIDES_PATH = path.join(ROOT, 'data', 'overrides.json');
const RESOLVED_PATH = path.join(ROOT, 'data', 'categories.json');
const META_PATH = path.join(ROOT, 'data', 'places-meta.json');
const MAP_PATH = path.join(ROOT, 'scripts', 'category-map.json');
const OUT_PLACES = path.join(ROOT, 'src', 'data', 'places.json');
const OUT_CATEGORIES = path.join(ROOT, 'src', 'data', 'categories.json');
const OUT_PUBLIC = path.join(ROOT, 'public', 'data', 'places.json');

const GROUPS = new Set(['景點', '美食', '購物', '住宿', '其他']);
const GROUP_ORDER = ['美食', '景點', '購物', '住宿', '其他'];

const readJson = async (p, fallback = null) => {
  try {
    return JSON.parse((await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
};

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const nameKey = (s) => clean(s).toLowerCase().replace(/[\s（）()【】\[\]｜|・·,，、。.\-—–'"“”]/g, '');

const idOf = (name, address) =>
  `h-${crypto.createHash('sha1').update(`${nameKey(name)}|${address ?? ''}`).digest('hex').slice(0, 10)}`;

const slugOf = (name) =>
  clean(name)
    .replace(/[\s/\\?#%&+]+/g, '-')
    .replace(/[（）()【】\[\]｜|・·,，、。.]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'other';

const STATUS_RE = /(永續歇業|永久歇業|已歇業|暫時關閉|暫停營業|停止營業)/;

// 同一種地點常有不同寫法，收斂成一個顯示名稱
const CATEGORY_CANON = {
  咖啡店: '咖啡廳',
  咖啡專賣店: '咖啡廳',
  'コーヒー ショップ': '咖啡廳',
  甜點店: '甜點',
  朱古力店: '甜點',
  雪糕店: '冰淇淋店',
  冰品飲料店: '飲料店',
  早午餐餐廳: '早午餐',
  台灣餐廳: '台菜',
  中式料理: '台菜・中式',
  麵食: '麵食・餃子',
  小吃: '小吃・夜市',
  '小食/零食吧': '小吃・夜市',
  小食: '小吃・夜市',
  '3 星級飯店': '飯店',
  '4 星級飯店': '飯店',
  '5 星級飯店': '飯店',
};

// 大類由「類別名稱」決定
const CATEGORY_GROUP_RULES = [
  [/(飯店|酒店|旅館|民宿|青旅|旅店|客棧|招待所|露營|營地|度假|住宿|公寓)/, '住宿'],
  [/(餐廳|菜館|餐館|料理|咖啡|甜點|甜品|甜點|麵|餃|小吃|小食|酒吧|餐酒|火鍋|燒肉|早午餐|早餐|漢堡|飲料|果汁|冰|雪糕|食堂|美食|烘焙|台菜|港式|日式|義式|異國|燒臘|壽司|披薩|牛排|素食|便當|攤|餅|豆花|湯|粥|飯|鍋|茶|酒|零食|蛋糕|麵包|糖水|粉|粿|粽|點心|熟食|包點|三文治|炸雞|燒烤|外燴|飲食|食品)/, '美食'],
  [/(景點|宮廟|寺|廟|教堂|公園|博物|美術|步道|山|海|島|湖|觀光|遊戲|遺址|觀景|溫泉|車站|夜市|橋|燈塔|瀑布|農場|牧場|森林|生態|花園|紀念碑|歷史|文化|圖書館|體育|球場|泳池|遊客中心|旅客中心|保護區|宗教|遊樂|碼頭|沙丘|沙灘|風景|景觀|地標|展覽|藝術|動物園|植物園|水族館|古蹟|塔|馬術|部落)/, '景點'],
  [/(購物|商店|百貨|市場|書店|超市|商場|選物|服飾|服裝|專賣|五金|藥局|便利商店|批發|家具|電子|精品|眼鏡|珠寶|花店|寵物|玩具|香水|家品|公仔|陶器|紀念品|禮品|文具|體育用品|鞋|米店|雜貨|舖|店)/, '購物'],
];

const groupOfCategory = (category) => {
  for (const [re, group] of CATEGORY_GROUP_RULES) if (re.test(category)) return group;
  return null;
};

// 清單名稱 → 預設類別（只在查不到商家類別時使用，並標記來源）
const LIST_CATEGORY_RULES = [
  [/(咖啡)/, '咖啡廳'],
  [/(甜點|烘焙)/, '甜點'],
  [/(飲品|飲料|茶)/, '飲料店'],
  [/(中式|台菜)/, '台菜・中式'],
  [/(異國)/, '異國料理'],
  [/(麵食|餃子)/, '麵食・餃子'],
  [/(早午餐|早餐)/, '早午餐'],
  [/(綜合餐廳)/, '餐廳'],
  [/(酒吧|餐酒)/, '酒吧'],
  [/(日式)/, '日式料理'],
  [/(小吃|夜市)/, '小吃・夜市'],
  [/(火鍋|燒肉)/, '火鍋燒肉'],
  [/(鐵板燒|排餐)/, '鐵板燒'],
  [/(漢堡|美式)/, '漢堡'],
  [/(義式|西餐)/, '義式料理'],
  [/(港式)/, '港式料理'],
  [/(景點|古蹟)/, '景點'],
  [/(戶外|自然)/, '景點'],
  [/(住宿|旅宿)/, '住宿'],
  [/(購物|生活)/, '購物'],
];

const categoryOfList = (listName) => {
  for (const [re, category] of LIST_CATEGORY_RULES) if (re.test(listName)) return category;
  return null;
};

const canon = (category) => {
  const c = clean(category);
  if (!c) return null;
  return CATEGORY_CANON[c] ?? c;
};

async function main() {
  const config = await readJson(CONFIG_PATH, { lists: [], excluded: [] });
  const excluded = config.excluded ?? [];
  const overrides = (await readJson(OVERRIDES_PATH, {})) ?? {};
  const resolved = (await readJson(RESOLVED_PATH, {})) ?? {};
  const placesMeta = (await readJson(META_PATH, {})) ?? {};
  const existing = (await readJson(OUT_PLACES, [])) ?? [];
  const keywordMap = Object.entries((await readJson(MAP_PATH, {})) ?? {})
    .map(([keyword, value]) => ({ keyword, ...value }))
    .sort((a, b) => b.keyword.length - a.keyword.length);
  const hitOn = (text) => keywordMap.find((m) => text.toLowerCase().includes(m.keyword.toLowerCase()));

  const keptLists = (config.lists ?? []).filter(
    (l) => l.slug && !excluded.some((x) => l.name.includes(x)),
  );
  const skipped = (config.lists ?? []).length - keptLists.length;

  const previousById = new Map(existing.map((p) => [p.id, p]));
  const byKey = new Map();
  const sources = { google: 0, lookup: 0, list: 0, override: 0, unknown: 0 };

  for (const list of keptLists) {
    const raw = await readJson(path.join(RAW_DIR, `${list.slug}.json`), null);
    if (!raw?.places?.length) continue;

    for (const rawPlace of raw.places) {
      const name = clean(rawPlace.name);
      if (!name || /^[\d\s°'".,NSEW]+$/.test(name)) continue; // 純座標的儲存點

      const override = overrides[rawPlace.placeId] ?? overrides[name] ?? null;
      const listDefault = categoryOfList(list.name);
      const rawCategory = clean(rawPlace.category);
      const resolvedCategory = canon(resolved[name]?.category);

      let category = null;
      let categorySource = 'unknown';

      // 「餐廳」「景點」這些值本身可能是 Google 的真實類別，不能任意捨棄；
      // 只有清單名稱推出來的預設值才視為較不可靠。
      const rawCat = canon(rawCategory);
      const resolvedCat = resolvedCategory;

      if (override?.category) {
        category = canon(override.category);
        categorySource = 'override';
      } else if (rawCat && !STATUS_RE.test(rawCategory)) {
        category = rawCat;
        categorySource = 'google';
      } else if (resolvedCat && !STATUS_RE.test(resolvedCategory)) {
        category = resolvedCat;
        categorySource = 'lookup';
      } else if (listDefault) {
        category = listDefault;
        categorySource = 'list';
      }
      // Google 只給「餐廳」這種籠統值時，用店名關鍵字補成更細的類別
      if (category === '餐廳' || category === '餐館') {
        const hint = keywordMap.find(
          (m) =>
            m.categoryGroup === '美食' &&
            !['餐廳', '食堂', '餐館'].includes(m.category) &&
            name.includes(m.keyword),
        );
        if (hint) {
          category = canon(hint.category);
          categorySource = 'name';
        }
      }

      sources[categorySource] = (sources[categorySource] ?? 0) + 1;

      if (!category) category = '未分類';

      let categoryGroup = override?.categoryGroup ?? null;
      if (!categoryGroup) categoryGroup = groupOfCategory(category);
      if (!categoryGroup) categoryGroup = hitOn(category)?.categoryGroup ?? null;
      if (!categoryGroup || !GROUPS.has(categoryGroup)) categoryGroup = '其他';

      const closed =
        STATUS_RE.test(rawCategory) ||
        STATUS_RE.test(resolved[name]?.category ?? '') ||
        placesMeta[name]?.closed === true;

      const meta = placesMeta[name] ?? null;
      const address = clean(rawPlace.address) || clean(meta?.address) || '';
      const lat = rawPlace.lat ?? meta?.lat ?? null;
      const lng = rawPlace.lng ?? meta?.lng ?? null;
      const county = countyOf(address, lat, lng) || meta?.county || null;

      const id = idOf(name, address);
      const previous = previousById.get(id) ?? null;
      const mapsUrl =
        rawPlace.mapsUrl ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${name} ${address}`.trim(),
        )}`;

      const entry = {
        id,
        placeId: rawPlace.placeId ?? null,
        name,
        category,
        categoryGroup,
        categorySource,
        list: list.name,
        lists: [list.name],
        county,
        address,
        lat,
        lng,
        mapsUrl,
        notes: override?.notes || '',
        rating: override?.rating ?? rawPlace.rating ?? previous?.rating ?? null,
        photo: override?.photo ?? previous?.photo ?? null,
        savedAt: rawPlace.savedAt ?? previous?.savedAt ?? null,
        closed,
      };

      // 同一地點可能被存進多份清單：合併成單筆，保留所有來源清單
      const key = `${nameKey(name)}|${entry.address}`;
      const found = byKey.get(key);
      if (found) {
        if (!found.lists.includes(list.name)) found.lists.push(list.name);
        found.closed = found.closed || closed;
        if (!found.rating && entry.rating) found.rating = entry.rating;
        if (!found.county && entry.county) found.county = entry.county;
        if (!found.address && entry.address) found.address = entry.address;
        if (found.lat == null && entry.lat != null) {
          found.lat = entry.lat;
          found.lng = entry.lng;
        }
        continue;
      }
      byKey.set(key, entry);
    }
  }

  const places = [...byKey.values()];

  // 類別彙總
  const catMap = new Map();
  for (const p of places) {
    const c = catMap.get(p.category) ?? {
      id: slugOf(p.category),
      name: p.category,
      group: p.categoryGroup,
      count: 0,
    };
    c.count += 1;
    catMap.set(p.category, c);
  }
  const categories = [...catMap.values()].sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
      b.count - a.count ||
      a.name.localeCompare(b.name, 'zh-Hant'),
  );

  if (places.length === 0) {
    console.log('✖ 沒有任何地點可輸出，保留現有 src/data 檔案。');
    console.log('  先執行 `npm run scrape:saved` 產生 data/raw/*.json。');
    return;
  }

  await fs.writeFile(OUT_PLACES, `${JSON.stringify(places, null, 2)}\n`, 'utf8');
  await fs.writeFile(OUT_CATEGORIES, `${JSON.stringify(categories, null, 2)}\n`, 'utf8');

  // 前端一次性載入的精簡資料（陣列格式省空間）
  const payload = places.map((p) => [
    p.id,
    p.name,
    p.category,
    p.categoryGroup,
    p.county ?? '',
    p.rating ?? 0,
    p.lat ?? 0,
    p.lng ?? 0,
    p.closed ? 1 : 0,
    p.lists.join('、'),
    p.address,
  ]);
  await fs.mkdir(path.dirname(OUT_PUBLIC), { recursive: true });
  const payloadText = JSON.stringify(payload);
  await fs.writeFile(OUT_PUBLIC, payloadText, 'utf8');

  const groupCounts = {};
  for (const p of places) groupCounts[p.categoryGroup] = (groupCounts[p.categoryGroup] ?? 0) + 1;

  console.log('──────── normalize 完成 ────────');
  console.log(`清單：保留 ${keptLists.length}（排除 ${skipped}）　地點：${places.length}`);
  console.log(
    GROUP_ORDER.filter((g) => groupCounts[g])
      .map((g) => `${g} ${groupCounts[g]}`)
      .join('　'),
  );
  console.log(
    `類別來源：Google 清單列 ${sources.google}　查詢補齊 ${sources.lookup}　名稱補強 ${sources.name ?? 0}　清單預設 ${sources.list}　手動 ${sources.override}`,
  );
  console.log(`類別數：${categories.length}　已歇業：${places.filter((p) => p.closed).length}`);
  console.log(`前端資料：${Math.round(payloadText.length / 1024)} KB（public/data/places.json）`);
  const noCounty = places.filter((p) => !p.county).length;
  const noCoord = places.filter((p) => p.lat == null).length;
  console.log(`縣市：${places.length - noCounty}/${places.length} 已判定　座標：${places.length - noCoord}/${places.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
