export type Place = {
  id: string;
  placeId: string | null;
  name: string;
  list: string;
  category: string;
  categoryGroup: '景點' | '美食' | '購物' | '住宿' | '其他';
  address: string;
  lat: number | null;
  lng: number | null;
  mapsUrl: string;
  notes: string;
  rating: number | null;
  photo: string | null;
  savedAt: string | null;
};

export type PlaceList = {
  id: string;
  name: string;
  sourceName: string;
  description: string;
  color: string;
};

import placesJson from '../data/places.json';
import listsJson from '../data/lists.json';

export const places = placesJson as Place[];
export const lists = listsJson as PlaceList[];

export function placesOfList(listId: string): Place[] {
  const list = lists.find((l) => l.id === listId);
  if (!list) return [];
  return places.filter((p) => p.list === list.sourceName || p.list === list.name);
}

export const categoryGroups = ['景點', '美食', '購物', '住宿', '其他'] as const;

export function groupOf(category: string): string {
  const found = places.find((p) => p.category === category);
  return found?.categoryGroup ?? '其他';
}

export function countsByGroup() {
  const counts: Record<string, number> = {};
  for (const g of categoryGroups) counts[g] = 0;
  for (const p of places) counts[p.categoryGroup] = (counts[p.categoryGroup] ?? 0) + 1;
  return counts;
}

export const placeById = new Map(places.map((p) => [p.id, p]));
export const listById = new Map(lists.map((l) => [l.id, l]));
export function listForPlace(p: Place): PlaceList | undefined {
  return lists.find((l) => l.sourceName === p.list || l.name === p.list || l.id === p.list);
}
