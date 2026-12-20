/**
 * A small offline gazetteer of well-known observing locations. The observer
 * inputs stay free-form lat/lon; this list is just a shortcut for the common
 * case (and keeps place lookup working without any network call or API key).
 */
export type ObserverPlace = {
  id: string;
  name: { zh: string; en: string };
  latitudeDeg: number;
  longitudeDeg: number;
};

export const OBSERVER_PLACES: ObserverPlace[] = [
  { id: "beijing", name: { zh: "北京", en: "Beijing" }, latitudeDeg: 39.9042, longitudeDeg: 116.4074 },
  { id: "shanghai", name: { zh: "上海", en: "Shanghai" }, latitudeDeg: 31.2304, longitudeDeg: 121.4737 },
  { id: "guangzhou", name: { zh: "广州", en: "Guangzhou" }, latitudeDeg: 23.1291, longitudeDeg: 113.2644 },
  { id: "shenzhen", name: { zh: "深圳", en: "Shenzhen" }, latitudeDeg: 22.5431, longitudeDeg: 114.0579 },
  { id: "chengdu", name: { zh: "成都", en: "Chengdu" }, latitudeDeg: 30.5728, longitudeDeg: 104.0668 },
  { id: "xian", name: { zh: "西安", en: "Xi'an" }, latitudeDeg: 34.3416, longitudeDeg: 108.9398 },
  { id: "hongkong", name: { zh: "香港", en: "Hong Kong" }, latitudeDeg: 22.3193, longitudeDeg: 114.1694 },
  { id: "taipei", name: { zh: "台北", en: "Taipei" }, latitudeDeg: 25.033, longitudeDeg: 121.5654 },
  { id: "tokyo", name: { zh: "东京", en: "Tokyo" }, latitudeDeg: 35.6762, longitudeDeg: 139.6503 },
  { id: "seoul", name: { zh: "首尔", en: "Seoul" }, latitudeDeg: 37.5665, longitudeDeg: 126.978 },
  { id: "singapore", name: { zh: "新加坡", en: "Singapore" }, latitudeDeg: 1.3521, longitudeDeg: 103.8198 },
  { id: "delhi", name: { zh: "新德里", en: "New Delhi" }, latitudeDeg: 28.6139, longitudeDeg: 77.209 },
  { id: "dubai", name: { zh: "迪拜", en: "Dubai" }, latitudeDeg: 25.2048, longitudeDeg: 55.2708 },
  { id: "moscow", name: { zh: "莫斯科", en: "Moscow" }, latitudeDeg: 55.7558, longitudeDeg: 37.6173 },
  { id: "london", name: { zh: "伦敦", en: "London" }, latitudeDeg: 51.5074, longitudeDeg: -0.1278 },
  { id: "paris", name: { zh: "巴黎", en: "Paris" }, latitudeDeg: 48.8566, longitudeDeg: 2.3522 },
  { id: "berlin", name: { zh: "柏林", en: "Berlin" }, latitudeDeg: 52.52, longitudeDeg: 13.405 },
  { id: "madrid", name: { zh: "马德里", en: "Madrid" }, latitudeDeg: 40.4168, longitudeDeg: -3.7038 },
  { id: "cairo", name: { zh: "开罗", en: "Cairo" }, latitudeDeg: 30.0444, longitudeDeg: 31.2357 },
  { id: "nairobi", name: { zh: "内罗毕", en: "Nairobi" }, latitudeDeg: -1.2921, longitudeDeg: 36.8219 },
  { id: "johannesburg", name: { zh: "约翰内斯堡", en: "Johannesburg" }, latitudeDeg: -26.2041, longitudeDeg: 28.0473 },
  { id: "sydney", name: { zh: "悉尼", en: "Sydney" }, latitudeDeg: -33.8688, longitudeDeg: 151.2093 },
  { id: "melbourne", name: { zh: "墨尔本", en: "Melbourne" }, latitudeDeg: -37.8136, longitudeDeg: 144.9631 },
  { id: "honolulu", name: { zh: "檀香山", en: "Honolulu" }, latitudeDeg: 21.3069, longitudeDeg: -157.8583 },
  { id: "newyork", name: { zh: "纽约", en: "New York" }, latitudeDeg: 40.7128, longitudeDeg: -74.006 },
  { id: "losangeles", name: { zh: "洛杉矶", en: "Los Angeles" }, latitudeDeg: 34.0522, longitudeDeg: -118.2437 },
  { id: "chicago", name: { zh: "芝加哥", en: "Chicago" }, latitudeDeg: 41.8781, longitudeDeg: -87.6298 },
  { id: "toronto", name: { zh: "多伦多", en: "Toronto" }, latitudeDeg: 43.6532, longitudeDeg: -79.3832 },
  { id: "saopaulo", name: { zh: "圣保罗", en: "São Paulo" }, latitudeDeg: -23.5505, longitudeDeg: -46.6333 },
  { id: "buenosaires", name: { zh: "布宜诺斯艾利斯", en: "Buenos Aires" }, latitudeDeg: -34.6037, longitudeDeg: -58.3816 }
];

/**
 * The place matching the current coordinates within ~2 km, or `null` for a
 * custom location. Used to sync the preset picker with the lat/lon inputs.
 */
export function matchObserverPlace(latitudeDeg: number, longitudeDeg: number): ObserverPlace | null {
  for (const place of OBSERVER_PLACES) {
    if (
      Math.abs(place.latitudeDeg - latitudeDeg) < 0.02 &&
      Math.abs(place.longitudeDeg - longitudeDeg) < 0.02
    ) {
      return place;
    }
  }
  return null;
}
