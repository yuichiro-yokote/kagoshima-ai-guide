// router.project-osrm.org の公開サーバーは driving のみ対応
// cycling・foot は距離から平均速度で推算する
const AVG_SPEED_KMH = { cycling: 15, foot: 4 };

const MAX_WAYPOINTS = 3;

// 空文字・null・NaN・Infinity を弾き、有限の数値だけ通す（緯度経度の範囲も確認）
function parseCoord(raw: string | null, max: number): number | null {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const latA = parseCoord(searchParams.get("latA"), 90);
  const lngA = parseCoord(searchParams.get("lngA"), 180);
  const latB = parseCoord(searchParams.get("latB"), 90);
  const lngB = parseCoord(searchParams.get("lngB"), 180);

  if (latA === null || lngA === null || latB === null || lngB === null) {
    return Response.json({ error: "latA, lngA, latB, lngB must be valid numbers" }, { status: 400 });
  }

  // 経由地（最大3件）: JSON配列 [{ lat, lng }, ...]
  type WaypointParam = { lat: number; lng: number };
  const waypointsRaw = searchParams.get("waypoints");
  let waypoints: WaypointParam[] = [];
  if (waypointsRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(waypointsRaw);
    } catch {
      return Response.json({ error: "waypoints must be valid JSON" }, { status: 400 });
    }
    if (!Array.isArray(parsed) || parsed.length > MAX_WAYPOINTS) {
      return Response.json({ error: `waypoints must be an array of up to ${MAX_WAYPOINTS} items` }, { status: 400 });
    }
    const isValidWaypoint = (w: unknown): w is WaypointParam => {
      if (typeof w !== "object" || w === null) return false;
      const { lat, lng } = w as Record<string, unknown>;
      return (
        typeof lat === "number" && Number.isFinite(lat) && Math.abs(lat) <= 90 &&
        typeof lng === "number" && Number.isFinite(lng) && Math.abs(lng) <= 180
      );
    };
    if (!parsed.every(isValidWaypoint)) {
      return Response.json({ error: "each waypoint needs finite lat and lng" }, { status: 400 });
    }
    waypoints = parsed;
  }

  // OSRM 座標文字列: A; wp1; wp2; ...; B
  const coords = [
    `${lngA},${latA}`,
    ...waypoints.map((w) => `${w.lng},${w.lat}`),
    `${lngB},${latB}`,
  ].join(";");

  const alternatives = waypoints.length === 0 ? "&alternatives=3" : "";
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson${alternatives}`;
  let data;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "kagoshima-ai-guide/1.0" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`OSRM responded ${res.status}`);
    data = await res.json();
  } catch (e) {
    console.error("[route] OSRM failed:", e instanceof Error ? e.message : "unknown error");
    return Response.json(
      { error: "経路の検索サービスに接続できませんでした。時間をおいて、もう一度お試しください。" },
      { status: 502 },
    );
  }
  if (data.code !== "Ok" || !data.routes?.length) {
    return Response.json({ error: "経路が見つかりませんでした。出発地と目的地を変えてお試しください。" }, { status: 404 });
  }

  type Leg = { distance: number; duration: number };
  type OSRMRoute = { geometry: { coordinates: [number, number][] }; legs: Leg[] };

  const routes = (data.routes as OSRMRoute[]).map((route) => {
    const totalDistance: number = route.legs.reduce((sum: number, leg: Leg) => sum + leg.distance, 0);
    const totalDuration: number = route.legs.reduce((sum: number, leg: Leg) => sum + leg.duration, 0);
    return {
      coordinates: route.geometry.coordinates as [number, number][],
      distance: totalDistance,
      durations: {
        driving: totalDuration,
        cycling: (totalDistance / 1000) / AVG_SPEED_KMH.cycling * 3600,
        foot:    (totalDistance / 1000) / AVG_SPEED_KMH.foot    * 3600,
      },
    };
  });

  return Response.json({ routes });
}
