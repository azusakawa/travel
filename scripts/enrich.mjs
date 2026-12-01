#!/usr/bin/env node
/**
 * 用 Google Places API (New) 補上「Google 自帶的地點類型」。
 * 需要 .env 裡的 GOOGLE_MAPS_API_KEY，以及每筆地點的 placeId（scrape 會抓）。
 *
 *   node scripts/enrich.mjs
 *
 * 結果快取在 data/raw/enrich-cache.json，第二次不會重打。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLACES_PATH = path.join(ROOT, 'src', 'data', 'places.json');
const CACHE_PATH = path.join(ROOT, 'data', 'raw', 'enrich-cache.json');

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* 沒有 .env 就靠系統環境變數 */
}

const API_KEY = process.env.GOOGLE_MAPS_API_KEY?.trim();

const GROUP_RULES = [
  [/(restaurant|food|cafe|coffee|bakery|bar|meal|dessert|ice_cream|bistro|diner|delivery)/i, '美食'],
  [/(museum|park|tourist_attraction|art_gallery|hiking_area|place_of_worship|zoo|aquarium|amusement|landmark|historic|scenic|observation)/i, '景點'],
  [/(shopping|store|market|mall|book_store|supermarket|clothing)/i, '購物'],
  [/(lodging|hotel|motel|campground|resort|guest_house)/i, '住宿'],
];

const groupOf = (types = []) => {
  for (const [re, group] of GROUP_RULES) {
    if (types.some((t) => re.test(t))) return group;
  }
  return '其他';
};

const FIELD_MASK = [
  'id',
  'displayName',
  'primaryTypeDisplayName',
  'types',
  'formattedAddress',
  'location',
  'rating',
].join(',');

async function fetchPlace(placeId) {
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=zh-TW`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      headers: { 'X-Goog-Api-Key': API_KEY, 'X-Goog-FieldMask': FIELD_MASK },
    });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2 ** attempt * 1200));
      continue;
    }
    const body = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${body.slice(0, 200)}`);
  }
  throw new Error('重試 3 次仍失敗');
}

async function main() {
  if (!API_KEY) {
    console.log('・沒有 GOOGLE_MAPS_API_KEY，略過 enrich。');
    console.log('  在 .env 設定後再跑 `npm run enrich`，即可取得 Google 的官方地點類型。');
    return;
  }

  const readJson = async (p, fallback) => {
    try {
      return JSON.parse((await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));
    } catch {
      return fallback;
    }
  };
  const places = await readJson(PLACES_PATH, []);
  const cache = await readJson(CACHE_PATH, {});
  const targets = places.filter((p) => p.placeId);
  console.log(`需要查詢 ${targets.length} 筆（快取 ${Object.keys(cache).length} 筆）`);

  let updated = 0;
  let failed = 0;
  const queue = [...targets];

  const worker = async () => {
    while (queue.length) {
      const place = queue.shift();
      try {
        let data = cache[place.placeId]?.data;
        if (!data) {
          data = await fetchPlace(place.placeId);
          cache[place.placeId] = { fetchedAt: new Date().toISOString(), data };
        }
        const type = data.primaryTypeDisplayName?.text ?? null;
        const types = data.types ?? [];
        if (type) {
          place.category = type;
          place.categoryGroup = groupOf(types);
          updated++;
        }
        if (data.rating && place.rating == null) place.rating = data.rating;
        if (data.formattedAddress && !place.address) place.address = data.formattedAddress;
        if (data.location?.latitude != null) {
          place.lat = data.location.latitude;
          place.lng = data.location.longitude;
        }
      } catch (err) {
        failed++;
        console.log(`  ✖ ${place.name}: ${err.message}`);
      }
    }
  };

  await Promise.all(Array.from({ length: 5 }, worker));

  await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
  await fs.writeFile(CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  await fs.writeFile(PLACES_PATH, `${JSON.stringify(places, null, 2)}\n`, 'utf8');

  console.log(`✔ 更新 ${updated} 筆，失敗 ${failed} 筆`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
