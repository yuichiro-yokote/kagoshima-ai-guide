import { buildPhoto } from "@/lib/placesPhoto";
import { findLocalPlace } from "@/lib/localPlaces";

const MAX_SPOTS = 8;
const MAX_NAME_LENGTH = 100;
// 旧Places APIは上限超過でもHTTP 200で返し、statusに理由を入れる
const LIMIT_STATUSES = new Set(["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT"]);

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
    return known ? { ...s, lat: known.lat, lng: known.lng } : s;
  });

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey || spots.length === 0) return Response.json({ spots: [] });

  let limited = false;

  const enriched = await Promise.all(
    spots.map(async (spot) => {
      try {
        const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
        url.searchParams.set("location", `${spot.lat},${spot.lng}`);
        url.searchParams.set("radius", "200");
        url.searchParams.set("keyword", spot.name);
        url.searchParams.set("key", apiKey);

        const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
        if (res.status === 429) {
          limited = true;
          return spot;
        }
        if (!res.ok) return spot;
        const data = await res.json();
        if (LIMIT_STATUSES.has(data.status)) {
          limited = true;
          return spot;
        }
        const top = data.results?.[0];
        if (!top) return spot;

        // 写真はキーが外に出ないよう、自サーバーの /api/photo 経由で配る
        const { photoUrl, photoAttribution } = buildPhoto(top.photos?.[0], 300);

        return {
          ...spot,
          rating: top.rating,
          reviewCount: top.user_ratings_total ?? 0,
          photoUrl,
          photoAttribution,
        };
      } catch {
        return spot;
      }
    })
  );

  return Response.json(limited ? { spots: enriched, limited: true } : { spots: enriched });
}
