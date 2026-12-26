import { SPOTS, RESTAURANTS } from "@/lib/recommend";
import { fetchPlaceInfo } from "@/lib/places";
import type { PhotoAttribution } from "@/lib/placesPhoto";

export type RouteSpot = {
  name: string;
  lat: number;
  lng: number;
  category: string;
  detail?: string;
  minutes?: number;
  tags?: string[];
  rating?: number;
  reviewCount?: number;
  photoUrl?: string;
  photoAttribution?: PhotoAttribution;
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

// 1回の検索で返すスポットの上限。Placesで評価を引くのもこの件数まで
const MAX_SPOTS = 8;
// 道のりを分ける区間の数
const NUM_SEGMENTS = 5;
// 道のりからこの距離以内を「沿道」とみなす。なければ最も近い1件を、広げた距離まで探す
const NEAR_ROUTE_M = 300;
const FALLBACK_ROUTE_M = 1000;
// 入力の座標の上限
const MAX_COORD_POINTS = 2000;
const MAX_BBOX_SPAN_DEG = 2;

// tier が小さいほど先に選ぶ。定番の観光地と有名店を先に、銅像や石碑などの小さな史跡は後にする
type Candidate = { name: string; lat: number; lng: number; category: string; tier: number; detail: string; minutes: number; tags: string[] };

function buildCandidates(): Candidate[] {
  return [
    ...SPOTS.map((s) => ({
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      category: s.tags.includes("買い物") ? "買い物" : s.name.includes("展望") ? "展望" : "観光",
      tier: 4 - s.popularity,
      detail: s.description,
      minutes: s.minutes,
      tags: s.tags,
    })),
    ...RESTAURANTS.map((r) => ({
      name: r.name,
      lat: r.lat,
      lng: r.lng,
      category: "飲食",
      tier: r.popularity === 3 ? 1.5 : 2.5,
      detail: r.description,
      minutes: r.minutes,
      tags: [r.genre],
    })),
  ];
}

const CANDIDATES = buildCandidates();

function haversine(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// 道のりを距離で等分した区間ごとの座標列を返す（点の数ではなく道のりの距離で分ける）
function splitRoute(coords: [number, number][], numSegments: number) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversine(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  const total = cum[cum.length - 1];

  const pointAt = (d: number): [number, number] => {
    if (d <= 0) return coords[0];
    if (d >= total) return coords[coords.length - 1];
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const span = cum[i] - cum[i - 1];
    const t = span > 0 ? (d - cum[i - 1]) / span : 0;
    return [
      coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
      coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
    ];
  };

  const segments: [number, number][][] = [];
  for (let s = 0; s < numSegments; s++) {
    const d0 = (total * s) / numSegments;
    const d1 = (total * (s + 1)) / numSegments;
    const segCoords: [number, number][] = [pointAt(d0)];
    for (let i = 0; i < coords.length; i++) {
      if (cum[i] > d0 && cum[i] < d1) segCoords.push(coords[i]);
    }
    segCoords.push(pointAt(d1));
    segments.push(segCoords);
  }
  return segments;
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

  // 範囲が広すぎる検索は受け付けない
  {
    let lo = Infinity, hi = -Infinity, loX = Infinity, hiX = -Infinity;
    for (const [lng, lat] of validCoords) {
      if (lat < lo) lo = lat;
      if (lat > hi) hi = lat;
      if (lng < loX) loX = lng;
      if (lng > hiX) hiX = lng;
    }
    if (hi - lo > MAX_BBOX_SPAN_DEG || hiX - loX > MAX_BBOX_SPAN_DEG) {
      return Response.json({ error: "route area is too large" }, { status: 400 });
    }
  }

  // 点が多すぎるときは等間隔に間引く（最後の点は残す）
  let coords = validCoords;
  if (coords.length > MAX_COORD_POINTS) {
    const step = Math.ceil(coords.length / MAX_COORD_POINTS);
    coords = coords.filter((_, i) => i % step === 0);
    const last = validCoords[validCoords.length - 1];
    if (coords[coords.length - 1] !== last) coords.push(last);
  }
  if (coords.length === 1) coords = [coords[0], coords[0]];

  // 道のりを距離で5つの区間に分け、区間ごとに手元のデータから候補を拾う
  const segments = splitRoute(coords, NUM_SEGMENTS);
  const picked = new Set<Candidate>();
  const segmentSpots: Candidate[][] = segments.map((segCoords) => {
    // 区間の範囲（外側に約1000m）に入る候補だけを細かく測る
    const margin = FALLBACK_ROUTE_M / 111000;
    let loLat = Infinity, hiLat = -Infinity, loLng = Infinity, hiLng = -Infinity;
    for (const [lng, lat] of segCoords) {
      if (lat < loLat) loLat = lat;
      if (lat > hiLat) hiLat = lat;
      if (lng < loLng) loLng = lng;
      if (lng > hiLng) hiLng = lng;
    }
    loLat -= margin; hiLat += margin; loLng -= margin * 1.2; hiLng += margin * 1.2;

    const near: { c: Candidate; dist: number }[] = [];
    for (const c of CANDIDATES) {
      if (c.lat < loLat || c.lat > hiLat || c.lng < loLng || c.lng > hiLng) continue;
      if (picked.has(c)) continue;
      const dist = distanceToRoute(c.lat, c.lng, segCoords);
      if (dist <= FALLBACK_ROUTE_M) near.push({ c, dist });
    }

    let chosen = near.filter((n) => n.dist <= NEAR_ROUTE_M);
    chosen.sort((a, b) => a.c.tier - b.c.tier || a.dist - b.dist);
    if (chosen.length === 0) {
      chosen = near.sort((a, b) => a.dist - b.dist).slice(0, 1);
    }
    // 区間をまたいで同じ場所を出さない。先に出た区間に残す
    for (const n of chosen) picked.add(n.c);
    return chosen.map((n) => n.c);
  });

  // 区間を順番にひとつずつ取り、合計MAX_SPOTS件まで。区間ごとの偏りを抑える
  const spots: RouteSpot[] = [];
  for (let round = 0; spots.length < MAX_SPOTS; round++) {
    let added = false;
    for (const segSpots of segmentSpots) {
      if (spots.length >= MAX_SPOTS) break;
      if (round < segSpots.length) {
        const c = segSpots[round];
        spots.push({ name: c.name, lat: c.lat, lng: c.lng, category: c.category, detail: c.detail, minutes: c.minutes, tags: c.tags });
        added = true;
      }
    }
    if (!added) break;
  }

  // 各スポットの評価・写真をPlaces APIで並列取得（見つからなくてもスポットは残す）
  let limited = false;
  const spotsWithRatings: RouteSpot[] = await Promise.all(
    spots.map(async (spot) => {
      const { limited: hitLimit, lat, lng, ...info } = await fetchPlaceInfo(spot.name, spot.lat, spot.lng);
      if (hitLimit) limited = true;
      return { ...spot, ...info, lat: lat ?? spot.lat, lng: lng ?? spot.lng };
    })
  );

  return Response.json(limited ? { spots: spotsWithRatings, limited: true } : { spots: spotsWithRatings });
}
