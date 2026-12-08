const base = import.meta.env.BASE_URL;
const fmtDistance = (km) => (km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1) + ' km');
const haversine = (lat1, lng1, lat2, lng2) => {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};
const esc = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  q: '',
  group: '',
  county: '',
  cat: '',
  sort: 'name',
  loc: null,
  radius: 0,
  showClosed: false,
  shown: 0,
  rows: [],
  place: '',
};
const PAGE = 60;
const $ = (id) => document.getElementById(id);
const list = $('list');
const mapEl = $('d-map');
const more = $('more');
const summary = $('summary');
const detail = $('detail');
const detailBody = detail.querySelector('.detail-body');
const layout = $('layout');
const byId = new Map();
const desktop = window.matchMedia('(min-width: 1024px)');
let lastTrigger = null;

const setChips = (key, active) =>
  document.querySelectorAll('[data-' + key + ']').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[key] === active)));

function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.group) p.set('g', state.group);
  if (state.county) p.set('county', state.county);
  if (state.cat) p.set('cat', state.cat);
  if (state.sort !== 'name') p.set('sort', state.sort);
  if (state.radius) p.set('r', state.radius);
  if (state.showClosed) p.set('closed', '1');
  if (state.place) p.set('place', state.place);
  const url = location.pathname + (p.toString() ? '?' + p : '');
  history.replaceState(null, '', url);
}

function readUrl() {
  const p = new URLSearchParams(location.search);
  state.q = p.get('q') || '';
  state.group = p.get('g') || '';
  state.county = p.get('county') || '';
  state.cat = p.get('cat') || '';
  state.sort = p.get('sort') || 'name';
  state.radius = Number(p.get('r')) || 0;
  state.showClosed = p.get('closed') === '1';
  state.place = p.get('place') || '';
  $('q').value = state.q;
  $('cat').value = state.cat;
  $('sort').value = state.sort;
  $('closed-toggle').setAttribute('aria-pressed', String(state.showClosed));
  setChips('group', state.group);
  setChips('county', state.county);
  setChips('radius', String(state.radius));
}

const distanceOf = (r) =>
  state.loc && r[6] && r[7] ? fmtDistance(haversine(state.loc.lat, state.loc.lng, r[6], r[7])) : '';

function matches(r, includeClosed) {
  const q = state.q.trim().toLowerCase();
  if (!includeClosed && !state.showClosed && r[8]) return false;
  if (state.group && r[3] !== state.group) return false;
  if (state.county && r[4] !== state.county) return false;
  if (state.cat && r[2] !== state.cat) return false;
  if (q && !(r[1] + r[2] + r[4] + r[9]).toLowerCase().includes(q)) return false;
  if (state.radius && state.loc) {
    if (!r[6] || !r[7]) return false;
    if (haversine(state.loc.lat, state.loc.lng, r[6], r[7]) > state.radius) return false;
  }
  return true;
}

function filtered() {
  let rows = state.rows.filter((r) => matches(r, false));
  if (state.sort === 'rating') rows = rows.slice().sort((a, b) => (b[5] || 0) - (a[5] || 0));
  else if (state.sort === 'distance' && state.loc) {
    const { lat, lng } = state.loc;
    rows = rows.slice().sort((a, b) => {
      const da = a[6] && a[7] ? haversine(lat, lng, a[6], a[7]) : Infinity;
      const db = b[6] && b[7] ? haversine(lat, lng, b[6], b[7]) : Infinity;
      return da - db;
    });
  } else rows = rows.slice().sort((a, b) => a[1].localeCompare(b[1], 'zh-Hant'));
  return rows;
}

const rowHtml = (r) => {
  const dist = distanceOf(r);
  return `<button type="button" class="row" data-id="${r[0]}" aria-current="false">
    <span class="row-main">
      <span class="row-name-line">
        <span class="row-name">${esc(r[1])}</span>
        ${r[8] ? '<span class="badge-closed">已歇業</span>' : ''}
      </span>
      <span class="row-meta">${esc(r[2])}${r[4] ? ' · ' + esc(r[4]) : ''}</span>
    </span>
    ${dist ? `<span class="row-dist">${dist}</span>` : ''}
    ${r[5] ? `<span class="row-rating">★ ${r[5]}</span>` : ''}
  </button>`;
};

const emptyHtml = `<div class="empty">
  <p>沒有符合的地點。</p>
  <button type="button" class="pill" data-reset>清除全部篩選</button>
</div>`;

function markSelected(id) {
  list.querySelectorAll('[data-id]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === id)));
  syncMarkerSelection(id);
}

function render(reset, opts = {}) {
  const rows = filtered();
  if (state.place && !rows.some((r) => r[0] === state.place)) closeDetail({ restore: false });
  if (reset) {
    list.innerHTML = '';
    state.shown = 0;
  }
  if (!rows.length) {
    list.innerHTML = emptyHtml;
    state.shown = 0;
    more.classList.add('hidden');
  } else {
    list.insertAdjacentHTML('beforeend', rows.slice(state.shown, state.shown + PAGE).map(rowHtml).join(''));
    state.shown = Math.min(rows.length, state.shown + PAGE);
    more.classList.toggle('hidden', state.shown >= rows.length);
  }
  const hiddenClosed = state.showClosed ? 0 : state.rows.filter((r) => matches(r, true) && r[8]).length;
  summary.textContent =
    `${rows.length} 個地點` +
    (state.county ? ' · ' + state.county : '') +
    (state.cat ? ' · ' + state.cat : '') +
    (state.radius ? ` · ${state.radius} km 內` : '') +
    (hiddenClosed ? ` · 另有 ${hiddenClosed} 間歇業` : '');
  if (state.place) markSelected(state.place);
  syncUrl();
  if (map) {
    clearTimeout(mapUpdateTimer);
    mapUpdateTimer = setTimeout(updateMap, 120);
  }
}

function setPanel(open) {
  detail.classList.toggle('is-open', open);
  layout.classList.toggle('is-open', open);
  detail.setAttribute('aria-hidden', String(!open));
  if (open) detail.removeAttribute('inert');
  else detail.setAttribute('inert', '');
  document.body.classList.toggle('is-panel-open', open && !desktop.matches);
  if (map) setTimeout(() => map.invalidateSize(), 260);
}

function updateDistance(r) {
  const dist = distanceOf(r);
  $('d-dist-row').hidden = !dist;
  $('d-dist').textContent = dist ? `距你 ${dist}` : '';
}

function openDetail(id, opts = {}) {
  const r = byId.get(id);
  if (!r) return;
  state.place = id;
  $('d-cat').textContent = [r[3], r[2]].filter(Boolean).join(' · ');
  $('d-name').textContent = r[1];
  $('d-meta').textContent = [r[4], r[5] ? '★ ' + r[5] : '', r[8] ? '已歇業' : ''].filter(Boolean).join(' · ');
  $('d-address').textContent = r[9] || '未提供地址';
  $('d-maps').href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent((r[1] + ' ' + r[9]).trim());
  updateDistance(r);
  markSelected(id);
  lastTrigger = list.querySelector(`[data-id="${id}"]`) || lastTrigger;
  const hasMap = !!(r[6] && r[7]);
  $('d-map-wrap').hidden = !hasMap;
  $('d-map-note').hidden = hasMap;
  setPanel(true);
  syncUrl();
  if (hasMap) {
    ensureMap().then(() => {
      clearTimeout(mapUpdateTimer);
      map.invalidateSize();
      centerOn(r, { keepZoom: !!opts.fromMap });
      updateMap();
      drawUser();
    });
  }
  if (opts.focus !== false) {
    detailBody.scrollTop = 0;
    detail.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      detail.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    });
  }
}

function closeDetail(opts = {}) {
  if (!state.place) return;
  state.place = '';
  setPanel(false);
  markSelected('');
  syncUrl();
  if (opts.restore !== false && lastTrigger) lastTrigger.focus({ preventScroll: true });
}

function findRow(id) {
  return list.querySelector(`[data-id="${id}"]`);
}

function ensureRow(id) {
  let guard = 0;
  while (!findRow(id) && state.shown < filtered().length && guard++ < 40) render(false);
  return findRow(id);
}

function setLocate(label) {
  $('locate').lastChild.textContent = ' ' + label;
}

/* ---------- map ---------- */

let L = null;
let map = null;
let markerLayer = null;
let userLayer = null;
const markers = new Map();
let mapMoveTimer = 0;
let mapUpdateTimer = 0;

/* 類別 → emoji；順序即優先序，先比對完整類別字樣，再退回大類 */
const EMOJI_RULES = [
  [/超級市場|超市/, '🛒'],
  [/動物收容/, '🐾'],
  [/貓咪?咖啡|貓咖啡/, '🐱'],
  [/狗兒?咖啡|狗咖啡/, '🐶'],
  [/動物咖啡/, '🐾'],
  [/漫畫咖啡/, '📖'],
  [/咖啡|カフェ|喫茶/, '☕'],
  [/珍珠奶茶|奶茶/, '🧋'],
  [/果汁/, '🧃'],
  [/冰沙/, '🥤'],
  [/飲料|無酒精/, '🥤'],
  [/冰淇淋|冰品|冰店/, '🍦'],
  [/冬甩|甜甜圈/, '🍩'],
  [/班戟|鬆餅/, '🥞'],
  [/麵包圈/, '🥯'],
  [/三文治|三明治/, '🥪'],
  [/麵包|烘焙|吐司/, '🥐'],
  [/曲奇|餅乾/, '🍪'],
  [/糖果|和菓子/, '🍬'],
  [/中式糕餅|月餅|糕餅|餅店/, '🥮'],
  [/甜品|甜點|蛋糕|甜/, '🍰'],
  [/漢堡/, '🍔'],
  [/披薩|薄餅|比薩/, '🍕'],
  [/拉麵/, '🍜'],
  [/意大利麵|義大利麵|意大利|義式/, '🍝'],
  [/冷麵|涼麵|蕎麥|烏龍/, '🍜'],
  [/壽司|海鮮丼|丼|鰻魚|魚料理/, '🍣'],
  [/日本料理|日式料理/, '🍣'],
  [/咖哩|咖喱/, '🍛'],
  [/火鍋|涮涮|壽喜燒|關東煮/, '🍲'],
  [/炸雞|雞肉料理/, '🍗'],
  [/炸豬扒|炸豬排/, '🍱'],
  [/中東|土耳其|沙威瑪/, '🥙'],
  [/墨西哥/, '🌮'],
  [/燒肉|燒烤|烤肉|串燒|串炸|烤雞串|鐵板燒/, '🍖'],
  [/餃子|餃|包點|小籠|湯包|餡餅/, '🥟'],
  [/粥|湯品|湯羹|湯圓|湯/, '🥣'],
  [/便當|飯盒|定食|熟食|自助餐|食堂/, '🍱'],
  [/牛丼|米食/, '🍚'],
  [/生蠔|蠔/, '🦪'],
  [/市場|街市/, '🧺'],
  [/海鮮|蝦|蟹/, '🦐'],
  [/素食|健康食品|輕食|沙拉|豆腐/, '🥗'],
  [/越南|越式/, '🍜'],
  [/韓國|韓式|한식/, '🍲'],
  [/泰國|泰式|東南亞|馬來西亞|印度|亞洲|泛亞|多國|Fusion|南洋|ภัตตาคาร/, '🍛'],
  [/酒吧|雞尾酒|啤酒|餐酒館/, '🍸'],
  [/居酒屋/, '🏮'],
  [/港式茶餐廳|茶餐廳/, '🥟'],
  [/茶藝|茶館|茶葉|茶批發|茶/, '🍵'],
  [/夜市/, '🏮'],
  [/小吃|攤/, '🥟'],
  [/早餐|早午餐/, '🍳'],
  [/快餐/, '🍟'],
  [/麵/, '🍜'],
  [/四川|麻辣|川菜/, '🌶️'],
  [/台菜|中菜|中式|客家|粵菜|酒樓|蘇菜|浙菜|江蘇|浙江/, '🥢'],
  [/法國|法式/, '🥐'],
  [/美式/, '🍔'],
  [/外燴|食品供應|食品製造|食品生產|食品批發/, '🏭'],
  [/溫泉/, '♨️'],
  [/日式西餐廳/, '🍽️'],
  [/日本|日式/, '🍣'],
  [/旅遊景點|景點/, '📷'],
  [/港口|碼頭|渡輪/, '⚓'],
  [/行山|健行|步道|하이킹/, '🥾'],
  [/燈塔/, '🗼'],
  [/沙灘|海灘|海濱|海岸/, '🏖️'],
  [/島嶼|島|湖泊/, '🏝️'],
  [/水庫|池塘/, '🌊'],
  [/沙丘/, '🏜️'],
  [/山峰|山|懸崖|岩層|峭壁|岩/, '⛰️'],
  [/橋/, '🌉'],
  [/隧道/, '🚇'],
  [/教堂|教會/, '⛪'],
  [/寺|廟|宗教|道觀|神社|祠堂/, '⛩️'],
  [/博物館|美術館|文物館/, '🏛️'],
  [/科學館|科學教育/, '🔬'],
  [/藝術中心|藝術工作室|現代中心/, '🎨'],
  [/文化中心|表演|歌劇|劇院|展演|音樂廳/, '🎭'],
  [/觀景|展望|夜景/, '🌅'],
  [/遊客中心|旅客中心|旅遊服務|服務中心/, 'ℹ️'],
  [/動物園|野生動物|水族館|動物/, '🦁'],
  [/遊樂|主題公園|樂園|機動遊戲/, '🎡'],
  [/遊戲機/, '🕹️'],
  [/游泳池|游泳/, '🏊'],
  [/浮潛|潛水/, '🤿'],
  [/高爾夫|球場/, '⛳'],
  [/農場|牧場|有機農/, '🚜'],
  [/植物園|自然保護|森林|生態|國家公園/, '🌲'],
  [/公園|花園|草地|綠地/, '🌳'],
  [/果園/, '🍎'],
  [/觀光鐵路/, '🚂'],
  [/火車站|車站|鐵路|火車/, '🚉'],
  [/公車|巴士/, '🚏'],
  [/機場/, '✈️'],
  [/圖書館/, '📚'],
  [/地標|紀念碑/, '🗿'],
  [/歷史建築|古蹟|遺址|文化遺產|歷史重演|部落總部/, '🏛️'],
  [/百貨|商場|購物中心/, '🏬'],
  [/便利商店|便利店/, '🏪'],
  [/書店|文具/, '📚'],
  [/服裝|服飾|時裝|復古/, '👗'],
  [/鞋/, '👟'],
  [/眼鏡/, '👓'],
  [/珠寶|首飾|鑽石/, '💎'],
  [/精品|手袋|皮件/, '👜'],
  [/玩具|公仔/, '🧸'],
  [/花店|花市/, '💐'],
  [/香水|美妝|化妝|護膚/, '🧴'],
  [/相機|攝影/, '📷'],
  [/家品|寢具|傢俬|家具/, '🛋️'],
  [/寵物/, '🐾'],
  [/紀念品|禮品|伴手禮/, '🎁'],
  [/雜貨/, '🧺'],
  [/古董|收藏|陶器/, '🏺'],
  [/加工肉品|肉品/, '🥓'],
  [/米店/, '🌾'],
  [/食品/, '🥫'],
  [/民宿|農莊住宿/, '🏡'],
  [/營地|露營/, '🏕️'],
  [/飯店|酒店|旅館|住宿|青年旅館|公寓|度假|渡假/, '🏨'],
  [/醫院|診所|醫療|藥局|藥房|醫生|醫師/, '🩺'],
  [/學校|大學|學院|教育|小學|中學/, '🎓'],
  [/銀行|郵局|公所|政府|註冊處/, '🏦'],
  [/住宅|社區|部落/, '🏘️'],
  [/休息站/, '🚗'],
  [/停車/, '🅿️'],
  [/充電/, '🔌'],
  [/加油站/, '⛽'],
  [/按摩|水療|SPA|整體/, '💆'],
  [/健身|運動中心/, '🏋️'],
  [/髮型|美容|理髮/, '💇'],
  [/旅行社/, '✈️'],
  [/婚禮/, '💒'],
  [/網吧/, '🖥️'],
  [/租賃|租借/, '🔑'],
  [/牧牛|乳牛|鮮乳/, '🐄'],
  [/養殖|魚場/, '🐟'],
  [/醬油|蒸餾|酒廠/, '🍶'],
  [/消防/, '🚒'],
  [/釣蝦|釣魚/, '🎣'],
  [/賽車|卡丁/, '🏎️'],
  [/馬術|馬場|馬棚/, '🐎'],
];

/* 類別太籠統（例如「餐廳」）時，用店名再猜一次 */
const NAME_RULES = [
  [/漢堡/, '🍔'],
  [/披薩|比薩/, '🍕'],
  [/拉麵/, '🍜'],
  [/烏龍|蕎麥/, '🍜'],
  [/義大利麵|義麵|pasta/i, '🍝'],
  [/壽司|丼|生魚片|刺身/, '🍣'],
  [/咖哩|咖喱/, '🍛'],
  [/火鍋|涮涮|壽喜燒/, '🍲'],
  [/燒肉|燒烤|烤肉|串燒/, '🍖'],
  [/牛排|和牛/, '🥩'],
  [/水餃|餃子|鍋貼|小籠/, '🥟'],
  [/粥/, '🥣'],
  [/牛肉麵|麵線|麵/, '🍜'],
  [/海鮮|蝦|蟹|魚/, '🦐'],
  [/炸雞/, '🍗'],
  [/素食|蔬食|沙拉/, '🥗'],
  [/便當|定食|丼飯/, '🍱'],
  [/甜點|蛋糕|塔|派|布丁/, '🍰'],
  [/咖啡/, '☕'],
  [/奶茶/, '🧋'],
  [/茶/, '🍵'],
  [/霜淇淋/, '🍦'],
  [/早餐|蛋餅|吐司|早午餐/, '🍳'],
  [/麵包|烘焙/, '🥐'],
  [/酒吧|酒館|餐酒/, '🍸'],
];

const GROUP_EMOJI = { 美食: '🍽️', 景點: '📍', 購物: '🛍️', 住宿: '🏨', 其他: '📌' };

function pickEmoji(r) {
  const cat = r[2] || '';
  for (const [re, emoji] of EMOJI_RULES) if (re.test(cat)) return emoji;
  if (r[3] === '美食') {
    const name = r[1] || '';
    for (const [re, emoji] of NAME_RULES) if (re.test(name)) return emoji;
  }
  return GROUP_EMOJI[r[3]] || GROUP_EMOJI['其他'];
}

const zoomTier = () => {
  const z = map ? map.getZoom() : 15;
  return z >= 13 ? 'hi' : z >= 10 ? 'mid' : 'low';
};

function emojiIcon(emoji) {
  return L.divIcon({
    className: 'mk',
    html: `<span aria-hidden="true">${emoji}</span>`,
    iconSize: [1, 1],
    iconAnchor: [0, 0],
  });
}

async function ensureMap() {
  if (map) return;
  const mod = await import('leaflet');
  if (map) return;
  L = mod.default;
  map = L.map(mapEl, { minZoom: 3 }).setView([23.7, 120.96], 8);
  markerLayer = L.layerGroup().addTo(map);
  userLayer = L.layerGroup().addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  mapEl.dataset.z = zoomTier();
  const refresh = () => {
    mapEl.dataset.z = zoomTier();
    clearTimeout(mapMoveTimer);
    mapMoveTimer = setTimeout(updateMap, 90);
  };
  map.on('zoomend', refresh);
  map.on('moveend', refresh);
  window.__travelMap = map;
}

function centerOn(r, opts = {}) {
  if (!map || !r || !r[6] || !r[7]) return;
  const z = opts.keepZoom && map.getZoom() >= 12 ? map.getZoom() : 15;
  map.setView([r[6], r[7]], z, { animate: false });
}

function addMarker(r) {
  const m = L.marker([r[6], r[7]], {
    icon: emojiIcon(pickEmoji(r)),
    title: r[1],
    keyboard: false,
    riseOnHover: true,
  }).addTo(markerLayer);
  m.on('click', () => openDetail(r[0], { fromMap: true, focus: false }));
  markers.set(r[0], m);
}

/* 只畫出目前視窗附近的地點，避免上百個 emoji 同時擠在 DOM 裡 */
const MAX_MARKERS = 400;

function updateMap() {
  if (!map) return;
  clearTimeout(mapMoveTimer);
  markerLayer.clearLayers();
  markers.clear();
  const bounds = map.getBounds().pad(0.2);
  const candidates = [];
  for (const r of filtered()) {
    if (!r[6] || !r[7]) continue;
    if (bounds.contains([r[6], r[7]])) candidates.push(r);
  }
  let shown = candidates;
  if (candidates.length > MAX_MARKERS) {
    const cell = 16;
    const seen = new Set();
    shown = [];
    for (const r of candidates) {
      if (shown.length >= MAX_MARKERS) break;
      const pt = map.latLngToContainerPoint([r[6], r[7]]);
      const key = `${Math.floor(pt.x / cell)}:${Math.floor(pt.y / cell)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      shown.push(r);
    }
  }
  for (const r of shown) addMarker(r);
  if (state.place && !markers.has(state.place)) {
    const sel = byId.get(state.place);
    if (sel && sel[6] && sel[7]) addMarker(sel);
  }
  syncMarkerSelection(state.place);
}

function syncMarkerSelection(id) {
  for (const [key, m] of markers) {
    const el = m.getElement();
    if (el) el.classList.toggle('is-sel', key === id);
    m.setZIndexOffset(key === id ? 1000 : 0);
  }
}

function drawUser() {
  if (!map || !state.loc) return;
  userLayer.clearLayers();
  const { lat, lng } = state.loc;
  L.circle([lat, lng], {
    radius: 140,
    color: '#0ea5e9',
    weight: 1,
    opacity: 0.5,
    fillColor: '#0ea5e9',
    fillOpacity: 0.1,
    interactive: false,
  }).addTo(userLayer);
  L.circleMarker([lat, lng], {
    radius: 7,
    color: '#f6f1e7',
    weight: 2,
    fillColor: '#0ea5e9',
    fillOpacity: 1,
    interactive: false,
  }).addTo(userLayer);
}

/* ---------- events ---------- */

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(true); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; render(true); });
$('sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  if (state.sort === 'distance' && !state.loc) locate();
  else render(true);
});
document.querySelectorAll('[data-group]').forEach((b) =>
  b.addEventListener('click', () => { state.group = b.dataset.group; setChips('group', state.group); render(true); }),
);
document.querySelectorAll('[data-county]').forEach((b) =>
  b.addEventListener('click', () => { state.county = b.dataset.county; setChips('county', state.county); render(true); }),
);
document.querySelectorAll('[data-radius]').forEach((b) =>
  b.addEventListener('click', () => {
    state.radius = Number(b.dataset.radius);
    setChips('radius', String(state.radius));
    if (state.radius && !state.loc) locate();
    else render(true);
  }),
);
$('closed-toggle').addEventListener('click', () => {
  state.showClosed = !state.showClosed;
  $('closed-toggle').setAttribute('aria-pressed', String(state.showClosed));
  render(true);
});
more.addEventListener('click', () => render(false));
list.addEventListener('click', (e) => {
  if (e.target.closest('[data-reset]')) {
    resetFilters();
    return;
  }
  const btn = e.target.closest('[data-id]');
  if (btn) openDetail(btn.dataset.id);
});
$('d-close').addEventListener('click', () => closeDetail());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.place) closeDetail();
});
$('d-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('d-copy').textContent = '已複製連結';
    $('copy-status').textContent = '地點連結已複製到剪貼簿';
    setTimeout(() => { $('d-copy').textContent = '複製地點連結'; }, 1800);
  } catch {
    $('copy-status').textContent = '複製失敗，請手動複製網址';
  }
});
desktop.addEventListener('change', () => {
  document.body.classList.toggle('is-panel-open', !!state.place && !desktop.matches);
  if (map) setTimeout(() => map.invalidateSize(), 120);
});

function resetFilters() {
  state.q = ''; state.group = ''; state.county = ''; state.cat = '';
  $('q').value = ''; $('cat').value = '';
  setChips('group', ''); setChips('county', '');
  render(true);
}

function locate() {
  if (!navigator.geolocation) { setLocate('此瀏覽器不支援定位'); return; }
  setLocate('定位中…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      state.sort = 'distance';
      $('sort').value = 'distance';
      setLocate('已定位');
      $('radius-row').hidden = false;
      if (state.place && byId.has(state.place)) updateDistance(byId.get(state.place));
      render(true);
      if (map) {
        drawUser();
        if (!state.place) map.setView([state.loc.lat, state.loc.lng], 14);
      }
    },
    () => {
      setLocate('定位失敗，改用名稱');
      state.sort = 'name';
      state.radius = 0;
      $('sort').value = 'name';
      $('radius-row').hidden = true;
      setChips('radius', '0');
      render(true);
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 },
  );
}
$('locate').addEventListener('click', locate);

fetch(base + 'data/places.json', { cache: 'force-cache' })
  .then((r) => r.json())
  .then((rows) => {
    state.rows = rows;
    rows.forEach((r) => byId.set(r[0], r));
    readUrl();
    const linked = state.place ? byId.get(state.place) : null;
    if (linked && linked[8] && !state.showClosed) {
      state.showClosed = true;
      $('closed-toggle').setAttribute('aria-pressed', 'true');
    }
    $('radius-row').hidden = !state.loc;
    render(true);
    if (state.place) {
      ensureRow(state.place);
      openDetail(state.place, { focus: false });
    }
    if (state.radius && !state.loc) locate();
  })
  .catch(() => { summary.textContent = '資料載入失敗，請重新整理。'; });
