export type Place = {
  id: string;
  placeId: string | null;
  name: string;
  category: string;
  categoryGroup: '景點' | '美食' | '購物' | '住宿' | '其他';
  categorySource: string;
  list: string;
  lists: string[];
  address: string;
  lat: number | null;
  lng: number | null;
  mapsUrl: string;
  notes: string;
  rating: number | null;
  photo: string | null;
  savedAt: string | null;
  closed: boolean;
};

export type Category = {
  id: string;
  name: string;
  group: '景點' | '美食' | '購物' | '住宿' | '其他';
  count: number;
};

export type PlaceList = {
  id: string;
  name: string;
  sourceName: string;
  description: string;
  color: string;
  count?: number;
};

import placesJson from '../data/places.json';
import categoriesJson from '../data/categories.json';
import listsJson from '../data/lists.json';

export const places = placesJson as Place[];
export const categories = categoriesJson as Category[];
export const lists = listsJson as PlaceList[];

export const GROUP_ORDER = ['美食', '景點', '購物', '住宿', '其他'] as const;
export const categoryGroups = GROUP_ORDER;

export const GROUP_COLORS: Record<string, string> = {
  美食: '#d97706',
  景點: '#0d9488',
  購物: '#6366f1',
  住宿: '#8b5cf6',
  其他: '#64748b',
};

export const placeById = new Map(places.map((p) => [p.id, p]));
export const categoryById = new Map(categories.map((c) => [c.id, c]));
export const categoryIdByName = new Map(categories.map((c) => [c.name, c.id]));

const byCategory = new Map<string, Place[]>();
for (const p of places) {
  const cid = categoryIdByName.get(p.category);
  if (!cid) continue;
  const arr = byCategory.get(cid) ?? [];
  arr.push(p);
  byCategory.set(cid, arr);
}

export function placesOfCategory(categoryId: string): Place[] {
  return byCategory.get(categoryId) ?? [];
}

export function countsByGroup() {
  const counts: Record<string, number> = {};
  for (const g of GROUP_ORDER) counts[g] = 0;
  for (const p of places) counts[p.categoryGroup] = (counts[p.categoryGroup] ?? 0) + 1;
  return counts;
}
