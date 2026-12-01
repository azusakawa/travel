#!/usr/bin/env node
/**
 * 把 data/raw/*.json 併成網站用的 src/data/places.json 與 src/data/lists.json。
 *
 *   node scripts/normalize.mjs
 *
 * 分類優先序：data/overrides.json > scripts/category-map.json 關鍵字 > 未分類
 * 手寫的 notes / photo / rating 會保留，不會被重新抓取洗掉。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const CONFIG_PATH = path.join(ROOT, 'lists.config.json');
const OVERRIDES_PATH = path.join(ROOT, 'data', 'overrides.json');
const MAP_PATH = path.join(ROOT, 'scripts', 'category-map.json');
const OUT_PLACES = path.join(ROOT, 'src', 'data', 'places.json');
const OUT_LISTS = path.join(ROOT, 'src', 'data', 'lists.json');

const PALETTE = ['#0ea5e9', '#8b5cf6', '#f59e0b', '#10b981', '#f43f5e', '#6366f1', '#14b8a6', '#d946ef'];
const GROUPS = new Set(['景點', '美食', '購物', '住宿', '其他']);

const readJson = async (p, fallback = null) => {
  try {
    const text = (await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, '');
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

const idOf = (placeId, name, list, lat, lng) => {
  if (placeId) return `p-${placeId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
  const h = crypto
    .createHash('sha1')
    .update(`${list}|${name}|${lat ?? ''}|${lng ?? ''}`)
    .digest('hex')
    .slice(0, 10);
  return `h-${h}`;
};

// 每份清單通常就是使用者自己的分類（咖啡店、甜點・烘焙、景點・古蹟…），
// 用它決定大類；地點自己的 Google 類別則留著當細節標籤。
const LIST_GROUP_RULES = [
  [/(景點|古蹟|公園|步道|山|海|美術|博物|廟|寺|夜市|觀光|展|島|湖)/, '景點'],
  [/(購物|生活|百貨|市集|書店|選物|超市|商場)/, '購物'],
  [/(住宿|旅宿|飯店|民宿|旅館|露營|青旅)/, '住宿'],
  [/(咖啡|甜點|烘焙|飲品|茶|酒|餐|食|料理|麵|餃|小吃|火鍋|燒肉|早餐|漢堡|披薩|壽司|燒臘|港式|早午餐|美食|冰|豆花)/, '美食'],
];

const groupOfList = (listName) => {
  for (const [re, group] of LIST_GROUP_RULES) {
    if (re.test(listName)) return group;
  }
  return '其他';
};

const dedupeKey = (p) =>
  `${p.list}|${p.placeId ? `pid:${p.placeId}` : p.name.trim().toLowerCase()}`;

async function main() {
  const config = await readJson(CONFIG_PATH, { lists: [] });
  const enabled = (config.lists ?? []).filter((l) => l.slug);
  const overrides = (await readJson(OVERRIDES_PATH, {})) ?? {};
  const existing = (await readJson(OUT_PLACES, [])) ?? [];

  const keywordMap = Object.entries((await readJson(MAP_PATH, {})) ?? {})
    .map(([keyword, value]) => ({ keyword, ...value }))
    .sort((a, b) => b.keyword.length - a.keyword.length);

  const existingById = new Map(existing.map((p) => [p.id, p]));
  const existingByPlace = new Map(existing.filter((p) => p.placeId).map((p) => [p.placeId, p]));

  const results = [];
  const listMeta = [];

  for (const [index, list] of enabled.entries()) {
    const raw = await readJson(path.join(RAW_DIR, `${list.slug}.json`), null);
    const color = list.color ?? PALETTE[index % PALETTE.length];
    listMeta.push({
      id: list.slug,
      name: list.name,
      sourceName: list.name,
      description: list.description ?? '',
      color,
    });

    if (!raw?.places?.length) {
      console.log(`・${list.slug}: 沒有 data/raw/${list.slug}.json，跳過`);
      continue;
    }

    for (const rawPlace of raw.places) {
      if (!rawPlace?.name || /^[\d\s°'".,NSEW]+$/.test(rawPlace.name)) continue; // 略過純座標的儲存點
      const override = overrides[rawPlace.placeId] ?? overrides[rawPlace.name] ?? null;
      const haystack = `${rawPlace.name ?? ''} ${rawPlace.address ?? ''} ${rawPlace.rawText ?? ''}`.toLowerCase();
      const hitOn = (text) => keywordMap.find((m) => text.toLowerCase().includes(m.keyword.toLowerCase()));

      // 優先序：手動覆寫 > Google 地點頁的官方類別 > 關鍵字猜測
      let category = override?.category ?? rawPlace.category ?? null;
      let categoryGroup = override?.categoryGroup ?? null;

      if (!category) {
        const hit = hitOn(haystack);
        category = hit?.category ?? '未分類';
        categoryGroup ??= hit?.categoryGroup ?? null;
      } else if (!categoryGroup) {
        const hit = hitOn(category) ?? hitOn(haystack);
        categoryGroup = hit?.categoryGroup ?? null;
      }
      if (!categoryGroup || !GROUPS.has(categoryGroup)) categoryGroup = groupOfList(list.name);
      if (!GROUPS.has(categoryGroup)) categoryGroup = '其他';

      const id = idOf(rawPlace.placeId, rawPlace.name, list.name, rawPlace.lat, rawPlace.lng);
      const previous = existingById.get(id) ?? existingByPlace.get(rawPlace.placeId) ?? null;
      const mapsUrl =
        rawPlace.mapsUrl ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${rawPlace.name} ${rawPlace.address ?? ''}`.trim(),
        )}`;

      results.push({
        id,
        placeId: rawPlace.placeId ?? null,
        name: rawPlace.name,
        list: list.name,
        category,
        categoryGroup,
        address: rawPlace.address ?? '',
        lat: rawPlace.lat ?? null,
        lng: rawPlace.lng ?? null,
        mapsUrl,
        notes: override?.notes ?? previous?.notes ?? '',
        rating: override?.rating ?? rawPlace.rating ?? previous?.rating ?? null,
        photo: override?.photo ?? previous?.photo ?? null,
        savedAt: rawPlace.savedAt ?? previous?.savedAt ?? null,
      });
    }
  }

  // 跨清單去重：同一地點保留第一次出現的那筆（清單順序 = lists.config 順序）
  const seen = new Set();
  const deduped = [];
  for (const place of results) {
    const key = dedupeKey(place);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(place);
  }

  const order = new Map(enabled.map((l, i) => [l.name, i]));
  deduped.sort(
    (a, b) =>
      (order.get(a.list) ?? 99) - (order.get(b.list) ?? 99) ||
      a.name.localeCompare(b.name, 'zh-Hant'),
  );

  if (deduped.length === 0) {
    console.log('✖ 沒有任何地點可輸出，保留現有 src/data 檔案。');
    console.log('  先執行 `npm run scrape` 產生 data/raw/*.json。');
    return;
  }

  await fs.writeFile(OUT_PLACES, `${JSON.stringify(deduped, null, 2)}\n`, 'utf8');
  await fs.writeFile(OUT_LISTS, `${JSON.stringify(listMeta, null, 2)}\n`, 'utf8');

  const counts = {};
  for (const p of deduped) counts[p.categoryGroup] = (counts[p.categoryGroup] ?? 0) + 1;

  console.log('──────── normalize 完成 ────────');
  console.log(`清單：${listMeta.length}　地點：${deduped.length}（原始 ${results.length}，去重 ${results.length - deduped.length}）`);
  console.log(
    Object.entries(counts)
      .map(([g, n]) => `${g} ${n}`)
      .join('　'),
  );
  const unclassified = deduped.filter((p) => p.category === '未分類').length;
  if (unclassified) {
    console.log(`⚠ 未分類 ${unclassified} 筆：可在 data/overrides.json 指定，或設定 GOOGLE_MAPS_API_KEY 後跑 npm run enrich`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
