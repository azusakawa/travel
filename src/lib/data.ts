export type Place = {
  id: string;
  name: string;
  category: string;
  categoryGroup: '景點' | '美食' | '購物' | '住宿' | '其他';
  county: string | null;
  address: string;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  lists: string[];
  mapsUrl: string;
  closed: boolean;
};

export type Category = {
  id: string;
  name: string;
  group: '景點' | '美食' | '購物' | '住宿' | '其他';
  count: number;
};

import placesJson from '../data/places.json';
import categoriesJson from '../data/categories.json';

export const places = placesJson as Place[];
export const categories = categoriesJson as Category[];
export const GROUP_ORDER = ['美食', '景點', '購物', '住宿', '其他'] as const;
