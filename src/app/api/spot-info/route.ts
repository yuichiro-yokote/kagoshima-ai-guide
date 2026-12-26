import { fetchPlaceInfo } from "@/lib/places";
import { findLocalPlace } from "@/lib/localPlaces";
import { RESTAURANTS, SPOTS } from "@/lib/recommend";

const MAX_SPOTS = 8;
const MAX_NAME_LENGTH = 100;
type Detail = { minutes: number; tags: string[]; address: string };
const DETAILS = new Map<string, Detail>();
for (const r of RESTAURANTS) DETAILS.set(r.name, { minutes: r.minutes, tags: [r.genre], address: r.address });
for (const s of SPOTS) DETAILS.set(s.name, { minutes: s.minutes, tags: s.tags, address: s.address });

type SpotInput = { name: string; lat: number; lng: number; description: string };

function isValidSpot(s: unknown): s is SpotInput {
  if (typeof s !== "object" || s === null) return false;
  const { name, lat, lng } = s as Record<string, unknown>;
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= MAX_NAME_LENGTH &&
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    typeof lng === "number" &&
    Number.isFinite(lng)
  );
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }

  const rawSpots = (body as { spots?: unknown } | null)?.spots;
  if (!Array.isArray(rawSpots)) {
    return Response.json({ error: "spots must be an array" }, { status: 400 });
  }
  // 座標はAIの回答から来るので、手元のデータにある場所は正しい座標に置き換える（近くの別の場所の評価・写真を拾わないため）
  const spots = rawSpots.filter(isValidSpot).slice(0, MAX_SPOTS).map((s) => {
    const known = findLocalPlace(s.name);
    if (!known) return s;
    const detail = DETAILS.get(known.name) ?? DETAILS.get(s.name);
    // known: 手元のデータで実在を確かめた場所。評価や写真が取れなくても画面に出せる
    return { ...s, lat: known.lat, lng: known.lng, known: true, durationMinutes: detail?.minutes, tags: detail?.tags, address: detail?.address };
  });

  let limited = false;
  const enriched = await Promise.all(
    spots.map(async (spot) => {
      const { limited: hitLimit, lat, lng, ...info } = await fetchPlaceInfo(spot.name, spot.lat, spot.lng);
      if (hitLimit) limited = true;
      return { ...spot, ...info, lat: lat ?? spot.lat, lng: lng ?? spot.lng };
    })
  );

  return Response.json(limited ? { spots: enriched, limited: true } : { spots: enriched });
}
