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
      updateMap();
      centerOn(r, { keepZoom: !!opts.fromMap });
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
let mapThemeObserver = null;
let mapUpdateTimer = 0;

const GROUP_ORDER = ['美食', '景點', '購物', '住宿', '其他'];
const GROUP_COLORS = {
  light: { 美食: '#c2410c', 景點: '#0f766e', 購物: '#1d4ed8', 住宿: '#7e22ce', 其他: '#6b6256' },
  dark: { 美食: '#fb923c', 景點: '#5eead4', 購物: '#93c5fd', 住宿: '#d8b4fe', 其他: '#cbbfae' },
};
const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';
const groupColor = (group) => {
  const palette = GROUP_COLORS[isDark() ? 'dark' : 'light'];
  return palette[group] || palette['其他'];
};

function renderLegend(seen) {
  const el = $('d-map-legend');
  const items = GROUP_ORDER.filter((g) => seen.has(g));
  el.innerHTML = items
    .map((g) => `<span><i style="background:${groupColor(g)}"></i>${g}</span>`)
    .join('');
  el.hidden = !items.length;
}

async function ensureMap() {
  if (map) return;
  const mod = await import('leaflet');
  L = mod.default;
  map = L.map(mapEl, { preferCanvas: true, minZoom: 3 }).setView([23.7, 120.96], 8);
  markerLayer = L.layerGroup().addTo(map);
  userLayer = L.layerGroup().addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  mapThemeObserver = new MutationObserver(() => updateMap());
  mapThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  map.on('zoomend', () => syncMarkerSelection(state.place));
  window.__travelMap = map;
}

function centerOn(r, opts = {}) {
  if (!map || !r || !r[6] || !r[7]) return;
  const z = opts.keepZoom && map.getZoom() >= 12 ? map.getZoom() : 15;
  map.setView([r[6], r[7]], z, { animate: false });
}

function updateMap() {
  if (!map) return;
  markerLayer.clearLayers();
  markers.clear();
  const seen = new Set();
  for (const r of filtered()) {
    if (!r[6] || !r[7]) continue;
    const group = GROUP_ORDER.includes(r[3]) ? r[3] : '其他';
    const m = L.circleMarker([r[6], r[7]], {
      radius: 6,
      weight: 0,
      fillColor: groupColor(group),
      fillOpacity: 0.9,
    }).addTo(markerLayer);
    m.on('click', () => openDetail(r[0], { fromMap: true, focus: false }));
    markers.set(r[0], m);
    seen.add(group);
  }
  syncMarkerSelection(state.place);
  renderLegend(seen);
}

function baseRadius() {
  const z = map ? map.getZoom() : 7;
  return z >= 12 ? 7 : z >= 10 ? 5.5 : z >= 8 ? 4 : 2.5;
}

function syncMarkerSelection(id) {
  const r = baseRadius();
  const ring = getComputedStyle(document.body).color;
  for (const [key, m] of markers) {
    const on = key === id;
    m.setStyle({ radius: on ? r + 3 : r, weight: on ? 3 : 0, color: ring, fillOpacity: on ? 1 : 0.9 });
    if (on) m.bringToFront();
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
