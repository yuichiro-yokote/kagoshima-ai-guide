import { buildPhoto, type PhotoAttribution } from "@/lib/placesPhoto";

// Google Places（旧API）から、名前と位置で1件を探して評価と写真を取る

export type PlaceInfo = {
  rating?: number;
  reviewCount?: number;
  photoUrl?: string;
  photoAttribution?: PhotoAttribution;
  // Googleに登録されている位置（見つかったときだけ）
  lat?: number;
  lng?: number;
  limited?: boolean;
};

// 旧Places APIは上限超過でもHTTP 200で返し、statusに理由を入れる
const LIMIT_STATUSES = new Set(["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT"]);
const SEARCH_RADIUS_M = 400;

function normalize(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .replace(/[\s・･「」『』“”"'’,、。&＆-]/g, "")
    .replace(/國/g, "国")
    .replace(/厳/g, "巌")
    .replace(/^(名勝|史跡|国民宿舎|道の駅|鹿児島市|鹿児島県)/, "");
}

const pairs = (s: string) => new Set(Array.from({ length: Math.max(s.length - 1, 0) }, (_, i) => s.slice(i, i + 2)));

// 同じ場所の名前とみなせるか。近くの別の施設の評価や写真を付けないために使う
export function isSamePlaceName(a: string, b: string): boolean {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return Math.min(x.length, y.length) >= 2;
  const p = pairs(x);
  const q = pairs(y);
  if (p.size === 0 || q.size === 0) return false;
  let shared = 0;
  for (const s of p) if (q.has(s)) shared++;
  return shared / Math.min(p.size, q.size) >= 0.5;
}

export async function fetchPlaceInfo(name: string, lat: number, lng: number): Promise<PlaceInfo> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return {};

  const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
  url.search = new URLSearchParams({
    location: `${lat},${lng}`,
    radius: String(SEARCH_RADIUS_M),
    keyword: name.replace(/[（(].*$/, "").trim(),
    language: "ja",
    key: apiKey,
  }).toString();

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (res.status === 429) return { limited: true };
    if (!res.ok) return {};
    const data = await res.json();
    if (LIMIT_STATUSES.has(data.status)) return { limited: true };

    type Result = {
      name?: string;
      rating?: number;
      user_ratings_total?: number;
      photos?: Parameters<typeof buildPhoto>[0][];
      geometry?: { location?: { lat: number; lng: number } };
    };
    const hit = ((data.results ?? []) as Result[]).slice(0, 5).find((r) => r.name && isSamePlaceName(r.name, name));
    if (!hit) return {};
    return {
      rating: hit.rating,
      reviewCount: hit.user_ratings_total ?? 0,
      ...buildPhoto(hit.photos?.[0], 480),
      lat: hit.geometry?.location?.lat,
      lng: hit.geometry?.location?.lng,
    };
  } catch {
    return {};
  }
}
