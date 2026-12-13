export type RouteSpot = {
  name: string;
  lat: number;
  lng: number;
  category: string;
  rating?: number;
  reviewCount?: number;
  photoUrl?: string;
};

// 点と線分の距離（メートル）
function pointToSegmentDistance(
  pLat: number, pLng: number,
  aLat: number, aLng: number,
  bLat: number, bLng: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;

  const dy = (bLat - aLat) * R * toRad(1);
  const dx = (bLng - aLng) * R * toRad(1) * Math.cos(toRad((aLat + bLat) / 2));
  const len2 = dx * dx + dy * dy;

  const py = (pLat - aLat) * R * toRad(1);
  const px = (pLng - aLng) * R * toRad(1) * Math.cos(toRad((aLat + pLat) / 2));

  const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
  const nearX = px - t * dx;
  const nearY = py - t * dy;
  return Math.sqrt(nearX * nearX + nearY * nearY);
}

// ルートポリラインからの最短距離（メートル）
function distanceToRoute(lat: number, lng: number, coords: [number, number][]): number {
  let minDist = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lngA, latA] = coords[i];
    const [lngB, latB] = coords[i + 1];
    const d = pointToSegmentDistance(lat, lng, latA, lngA, latB, lngB);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

// Placesで評価を引くスポットの上限（1回の検索あたり）
const MAX_PLACES_LOOKUPS = 8;
// 旧Places APIは上限超過でもHTTP 200で返し、statusに理由を入れる
const LIMIT_STATUSES = new Set(["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT"]);

// 入力の座標の上限
const MAX_COORD_POINTS = 2000;
const MAX_BBOX_SPAN_DEG = 2;

type SpotInfo = { rating?: number; reviewCount?: number; photoUrl?: string; limited?: boolean };

// スポット名と座標でGoogle Places Nearby Searchを呼び、評価を返す
async function fetchSpotInfo(
  name: string,
  lat: number,
  lng: number,
): Promise<SpotInfo> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return {};

  const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
  url.searchParams.set("location", `${lat},${lng}`);
  url.searchParams.set("radius", "100");
  url.searchParams.set("keyword", name);
  url.searchParams.set("key", apiKey);

  try {
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
    if (res.status === 429) return { limited: true };
    if (!res.ok) return {};
    const data = await res.json();
    if (LIMIT_STATUSES.has(data.status)) return { limited: true };
    const top = data.results?.[0];
    if (!top) return {};

    // 写真はキーが外に出ないよう、自サーバーの /api/photo 経由で配る
    let photoUrl: string | undefined;
    if (top.photos?.[0]?.photo_reference) {
      photoUrl = `/api/photo?ref=${encodeURIComponent(top.photos[0].photo_reference)}&w=200`;
    }

    return {
      rating: top.rating,
      reviewCount: top.user_ratings_total ?? 0,
      photoUrl,
    };
  } catch {
    return {};
  }
}

function getCategory(tags: Record<string, string>): string {
  if (tags.tourism === "attraction" || tags.tourism === "museum" || tags.historic) return "観光";
  if (tags.tourism === "viewpoint") return "展望";
  if (tags.amenity === "restaurant" || tags.amenity === "cafe" || tags.amenity === "fast_food" || tags.amenity === "bar") return "飲食";
  if (tags.amenity === "convenience" || tags.amenity === "supermarket" || tags.shop) return "買い物";
  if (tags.amenity === "toilets") return "トイレ";
  if (tags.amenity === "parking") return "駐車場";
  return "その他";
}

export const maxDuration = 60;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const rawCoords = (body as { coordinates?: unknown } | null)?.coordinates;

  if (!Array.isArray(rawCoords) || rawCoords.length === 0) {
    return Response.json({ error: "coordinates are required" }, { status: 400 });
  }
  const isValidPoint = (p: unknown): p is [number, number] =>
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === "number" && Number.isFinite(p[0]) && Math.abs(p[0]) <= 180 &&
    typeof p[1] === "number" && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90;
  if (!rawCoords.every(isValidPoint)) {
    return Response.json({ error: "coordinates must be [lng, lat] pairs of finite numbers" }, { status: 400 });
  }
  const validCoords = rawCoords as [number, number][]; // [[lng, lat], ...]

  // バウンディングボックスを計算（500mバッファ付き）。広すぎる範囲はOverpassへ投げない
  let spanLat = 0;
  let spanLng = 0;
  {
    let lo = Infinity, hi = -Infinity, loX = Infinity, hiX = -Infinity;
    for (const [lng, lat] of validCoords) {
      if (lat < lo) lo = lat;
      if (lat > hi) hi = lat;
      if (lng < loX) loX = lng;
      if (lng > hiX) hiX = lng;
    }
    spanLat = hi - lo;
    spanLng = hiX - loX;
  }
  if (spanLat > MAX_BBOX_SPAN_DEG || spanLng > MAX_BBOX_SPAN_DEG) {
    return Response.json({ error: "route area is too large" }, { status: 400 });
  }

  // 点が多すぎるときは等間隔に間引く（最後の点は残す）
  let coords = validCoords;
  if (coords.length > MAX_COORD_POINTS) {
    const step = Math.ceil(coords.length / MAX_COORD_POINTS);
    coords = coords.filter((_, i) => i % step === 0);
    const last = validCoords[validCoords.length - 1];
    if (coords[coords.length - 1] !== last) coords.push(last);
  }

  const lats = coords.map(([, lat]) => lat);
  const lngs = coords.map(([lng]) => lng);
  const BUFFER = 0.005; // 約500m
  const minLat = Math.min(...lats) - BUFFER;
  const maxLat = Math.max(...lats) + BUFFER;
  const minLng = Math.min(...lngs) - BUFFER;
  const maxLng = Math.max(...lngs) + BUFFER;
  const bbox = `${minLat},${minLng},${maxLat},${maxLng}`;

  const query = `
[out:json][timeout:20];
(
  node["tourism"~"attraction|museum|viewpoint|gallery|zoo|theme_park|artwork"](${bbox});
  node["historic"](${bbox});
  node["amenity"~"restaurant|cafe|fast_food|bar|ice_cream"](${bbox});
  node["amenity"~"convenience|supermarket"](${bbox});
  node["amenity"="toilets"](${bbox});
);
out body;
`.trim();

  const OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
  ];

  let data;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    const host = new URL(endpoint).hostname;
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "kagoshima-ai-guide/1.0",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(9000),
      });
      if (!r.ok) {
        console.error("[spots-along-route] Overpass failed:", host, r.status);
        continue;
      }
      const json = await r.json();
      if (!json || !Array.isArray(json.elements)) {
        console.error("[spots-along-route] Overpass failed:", host, "invalid response (elements is not an array)");
        continue;
      }
      data = json;
      break;
    } catch (e) {
      console.error("[spots-along-route] Overpass failed:", host, e instanceof Error ? e.message : String(e));
    }
  }

  if (!data || !Array.isArray(data.elements)) {
    return Response.json({ error: "Overpass request failed" }, { status: 502 });
  }

  type OverpassElement = {
    lat: number;
    lon: number;
    tags?: Record<string, string>;
  };

  const allPOIs = (data.elements as OverpassElement[])
    .filter((el) => el.tags?.name)
    .map((el) => ({
      name: el.tags!.name,
      lat: el.lat,
      lng: el.lon,
      category: getCategory(el.tags!),
    }));

  // ルートを区間に分割し、各区間からスポットを拾う
  const NUM_SEGMENTS = 5;
  const segmentSize = Math.ceil(coords.length / NUM_SEGMENTS);
  const picked = new Set<string>();
  const segmentSpots: RouteSpot[][] = [];

  for (let seg = 0; seg < NUM_SEGMENTS; seg++) {
    const segStart = seg * segmentSize;
    const segEnd = Math.min((seg + 1) * segmentSize, coords.length);
    const segCoords = coords.slice(segStart, segEnd);

    // まず300m以内で探す
    let segSpots = allPOIs
      .filter((s) => !picked.has(`${s.lat},${s.lng}`))
      .filter((s) => distanceToRoute(s.lat, s.lng, segCoords) <= 300)
      .slice(0, 5);

    // 見つからなければ1000mまで広げて最も近い1件を拾う
    if (segSpots.length === 0) {
      const nearest = allPOIs
        .filter((s) => !picked.has(`${s.lat},${s.lng}`))
        .map((s) => ({ ...s, dist: distanceToRoute(s.lat, s.lng, segCoords) }))
        .filter((s) => s.dist <= 1000)
        .sort((a, b) => a.dist - b.dist)[0];
      if (nearest) {
        segSpots = [{ name: nearest.name, lat: nearest.lat, lng: nearest.lng, category: nearest.category }];
      }
    }

    for (const s of segSpots) picked.add(`${s.lat},${s.lng}`);
    segmentSpots.push(segSpots);
  }

  // Placesで評価を引くのは合計8件まで。区間を順番にひとつずつ取り、区間ごとの偏りを抑える
  const spots: RouteSpot[] = [];
  for (let round = 0; spots.length < MAX_PLACES_LOOKUPS; round++) {
    let added = false;
    for (const segSpots of segmentSpots) {
      if (spots.length >= MAX_PLACES_LOOKUPS) break;
      if (round < segSpots.length) {
        spots.push(segSpots[round]);
        added = true;
      }
    }
    if (!added) break;
  }

  // 各スポットの評価をPlaces APIで並列取得
  let limited = false;
  const spotsWithRatings: RouteSpot[] = await Promise.all(
    spots.map(async (spot) => {
      const { rating, reviewCount, photoUrl, limited: hitLimit } = await fetchSpotInfo(spot.name, spot.lat, spot.lng);
      if (hitLimit) limited = true;
      return { ...spot, rating, reviewCount, photoUrl };
    })
  );

  // 上限超過のときは、評価・写真なしのまま正常に返す
  const spotsWithGoogleInfo = limited
    ? spotsWithRatings
    : spotsWithRatings.filter((s) => s.rating != null || s.photoUrl);

  return Response.json(limited ? { spots: spotsWithGoogleInfo, limited: true } : { spots: spotsWithGoogleInfo });
}
