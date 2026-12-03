// 縣市判定：地址優先，沒有地址時用座標推最近縣市（只到縣市層級）。
export const COUNTIES = [
  '臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市',
  '基隆市', '新竹市', '嘉義市',
  '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義縣',
  '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣',
];

const ALIASES = {
  台北市: '臺北市', 台中市: '臺中市', 台南市: '臺南市', 台東縣: '臺東縣',
  桃園縣: '桃園市', 台北縣: '新北市',
};

const CENTROIDS = {
  臺北市: [25.03, 121.56], 新北市: [25.01, 121.46], 桃園市: [24.99, 121.30],
  臺中市: [24.15, 120.68], 臺南市: [23.0, 120.21], 高雄市: [22.63, 120.30],
  基隆市: [25.13, 121.74], 新竹市: [24.80, 120.97], 嘉義市: [23.48, 120.45],
  新竹縣: [24.84, 121.01], 苗栗縣: [24.56, 120.82], 彰化縣: [24.08, 120.54],
  南投縣: [23.91, 120.68], 雲林縣: [23.71, 120.43], 嘉義縣: [23.46, 120.33],
  屏東縣: [22.67, 120.49], 宜蘭縣: [24.75, 121.75], 花蓮縣: [23.98, 121.60],
  臺東縣: [22.76, 121.15], 澎湖縣: [23.57, 119.58], 金門縣: [24.43, 118.32],
  連江縣: [26.16, 119.95],
};

const strip = (s) => (s ?? '').replace(/\s+/g, '').replace(/^\d{3,6}/, '');

export const countyOfAddress = (address) => {
  const s = strip(address);
  for (const [alias, canonical] of Object.entries(ALIASES)) {
    if (s.startsWith(alias)) return canonical;
  }
  for (const c of COUNTIES) if (s.startsWith(c)) return c;
  return null;
};

export const countyOfCoords = (lat, lng) => {
  if (lat == null || lng == null) return null;
  if (lat < 21.5 || lat > 25.5 || lng < 119.3 || lng > 122.1) return '海外';
  let best = null;
  let bestD = Infinity;
  for (const [name, [la, ln]] of Object.entries(CENTROIDS)) {
    const d = (la - lat) ** 2 + (ln - lng) ** 2;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
};

export const countyOf = (address, lat, lng) =>
  countyOfAddress(address) || countyOfCoords(lat, lng);

// 兩點距離（公里）
export const distanceKm = (aLat, aLng, bLat, bLng) => {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};
