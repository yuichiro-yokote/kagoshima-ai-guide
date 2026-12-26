import { findLocalPlace, searchLocalPlaces, type LocalPlace } from "@/lib/localPlaces";

// 鹿児島市周辺のバウンディングボックス（西,南,東,北）
const KAGOSHIMA_BBOX = "129.8,31.0,131.5,32.5";
// 鹿児島市中心座標（location bias用）
const KAGOSHIMA_LAT = 31.5889;
const KAGOSHIMA_LNG = 130.5478;

type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    city?: string;
    state?: string;
    country?: string;
    postcode?: string;
    street?: string;
    housenumber?: string;
  };
};

function buildDisplayName(props: PhotonFeature["properties"]): string {
  const parts = [props.name, props.city, props.state].filter(Boolean);
  return parts.join(", ");
}

// 候補の一覧に出す手元のデータの件数の上限（残りは外部の検索結果にゆずる）
const MAX_LOCAL_SUGGESTIONS = 3;

type GeocodeResult = { lat: number; lng: number; display_name: string };

const fromLocal = (p: LocalPlace): GeocodeResult => ({ lat: p.lat, lng: p.lng, display_name: p.name });

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q");

  if (!q) {
    return Response.json({ error: "q is required" }, { status: 400 });
  }
  if (q.length > 100) {
    return Response.json({ error: "q is too long" }, { status: 400 });
  }

  const parsedLimit = parseInt(searchParams.get("limit") ?? "1", 10);
  const limit = Number.isNaN(parsedLimit) ? 1 : Math.min(Math.max(parsedLimit, 1), 5);

  // 1件だけ求める検索（経路検索の実行時）は、手元のデータに同じ名前があればそれで決める
  if (limit === 1) {
    const exact = findLocalPlace(q);
    if (exact) return Response.json(fromLocal(exact));
  }
  const local = searchLocalPlaces(q, limit).map(fromLocal);

  // Photon API: prefix検索対応、鹿児島エリアにlocation biasをかける
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("bbox", KAGOSHIMA_BBOX);
  url.searchParams.set("lat", String(KAGOSHIMA_LAT));
  url.searchParams.set("lon", String(KAGOSHIMA_LNG));

  const UPSTREAM_TIMEOUT_MS = 8000;

  // Photon（失敗しても「結果なし」として扱い、Nominatimへフォールバックする）
  let features: PhotonFeature[] = [];
  let photonFailed = false;
  try {
    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "kagoshima-ai-guide/1.0" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Photon responded ${res.status}`);
    const data = await res.json();
    features = Array.isArray(data?.features) ? data.features : [];
  } catch (e) {
    photonFailed = true;
    console.error("[geocode] Photon failed:", e instanceof Error ? e.message : "unknown error");
  }

  // Photonで見つからず、手元のデータにもなければNominatimにフォールバック
  if (!features.length && local.length > 0) {
    return Response.json(limit === 1 ? local[0] : local);
  }
  if (!features.length) {
    const nomUrl = new URL("https://nominatim.openstreetmap.org/search");
    nomUrl.searchParams.set("q", `鹿児島 ${q}`);
    nomUrl.searchParams.set("format", "json");
    nomUrl.searchParams.set("limit", String(limit));
    nomUrl.searchParams.set("viewbox", "129.8,32.5,131.5,31.0");
    nomUrl.searchParams.set("bounded", "1");
    try {
      const nomRes = await fetch(nomUrl.toString(), {
        headers: { "User-Agent": "kagoshima-ai-guide/1.0" },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!nomRes.ok) throw new Error(`Nominatim responded ${nomRes.status}`);
      const nomData = await nomRes.json();
      if (Array.isArray(nomData) && nomData.length > 0) {
        const nomResults = nomData.map((r: { lat: string; lon: string; display_name: string }) => ({
          lat: parseFloat(r.lat),
          lng: parseFloat(r.lon),
          display_name: r.display_name,
        }));
        if (limit === 1) return Response.json(nomResults[0]);
        return Response.json(nomResults);
      }
    } catch (e) {
      console.error("[geocode] Nominatim failed:", e instanceof Error ? e.message : "unknown error");
      // 両方とも失敗した場合のみ502。Photonが正常に「0件」を返していれば404のまま
      if (photonFailed) {
        return Response.json(
          { error: "場所の検索サービスに接続できませんでした。時間をおいて、もう一度お試しください。" },
          { status: 502 },
        );
      }
    }
    return Response.json({ error: "場所が見つかりませんでした。別の名前や住所でお試しください。" }, { status: 404 });
  }

  const remote: GeocodeResult[] = features.map((f) => ({
    lat: f.geometry.coordinates[1],
    lng: f.geometry.coordinates[0],
    display_name: buildDisplayName(f.properties),
  }));

  if (limit === 1) return Response.json(remote[0]);

  // 候補の一覧は手元のデータを先に並べ、同じ名前の外部の結果は省く
  const head = local.slice(0, MAX_LOCAL_SUGGESTIONS);
  const names = new Set(head.map((r) => r.display_name));
  const rest = remote.filter((r) => !names.has(r.display_name.split(",")[0].trim()));
  return Response.json([...head, ...rest].slice(0, limit));
}
