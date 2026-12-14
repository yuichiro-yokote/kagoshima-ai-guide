"use client";

import { useEffect, useRef, useState, useCallback, useMemo, type CSSProperties } from "react";
import { MapContainer, TileLayer, Marker, Popup, Polyline, Polygon, Pane, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// globals.css の @theme と同じ値（Leafletのスタイル指定はCSS変数が使えない箇所があるため定数で持つ）
const COLOR = {
  ink: "#2b2926",
  inkSub: "#6b655e",
  line: "#ddd8d1",
  lineStrong: "#8a847c",
  surface: "#ffffff",
  primary: "#1e5a7a",
  accent: "#b3263e",
};
const FLOAT_SHADOW = "0 1px 2px rgba(43,41,38,0.16)";

// 地図ピンの中の線画（白・線の太さ2・16px）
const PIN_GLYPH: Record<string, string> = {
  // 観光・展望・文化財
  landmark:
    '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  // 飲食
  utensils:
    '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
};

function glyphSvg(name: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PIN_GLYPH[name]}</svg>`;
}

// 種類は絵柄で区別し、色は主色1つ（選択中のスポットだけ差し色）
const CATEGORY_GLYPH: Record<string, string | null> = {
  観光: "landmark",
  文化財: "landmark",
  展望: "landmark",
  飲食: "utensils",
  買い物: null,
  トイレ: null,
  駐車場: null,
  その他: null,
};

function circleIcon(bg: string, inner: string, size = 28) {
  return L.divIcon({
    className: "",
    html: `
      <div style="
        background:${bg};
        width:${size}px;height:${size}px;
        border-radius:50%;
        display:flex;align-items:center;justify-content:center;
        color:#fff;font-weight:700;font-size:13px;line-height:1;
        box-shadow:${FLOAT_SHADOW};
        border:2px solid #fff;
      ">${inner}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -(size / 2 + 4)],
  });
}

function makeCategoryIcon(category: string, selected = false) {
  const glyph = CATEGORY_GLYPH[category] ?? null;
  const inner = glyph
    ? glyphSvg(glyph)
    : '<span style="display:block;width:8px;height:8px;border-radius:50%;background:#fff"></span>';
  return circleIcon(selected ? COLOR.accent : COLOR.primary, inner);
}

const CHIP_STYLE: CSSProperties = {
  fontSize: "12px",
  color: COLOR.inkSub,
  border: `1px solid ${COLOR.line}`,
  borderRadius: "4px",
  padding: "1px 6px",
};

const KNOWN_CATEGORIES = new Set(Object.keys(CATEGORY_GLYPH));

// 出発地(A)・経由地・目的地(B)のピン。文字を中に入れる
function makeLabelIcon(label: string, color: string) {
  return L.divIcon({
    className: "",
    html: `
      <div style="
        background:${color};
        color:#fff;
        font-weight:700;
        font-size:13px;
        width:28px;height:28px;
        border-radius:50% 50% 50% 0;
        transform:rotate(-45deg);
        display:flex;align-items:center;justify-content:center;
        box-shadow:${FLOAT_SHADOW};
        border:2px solid #fff;
      ">
        <span style="transform:rotate(45deg)">${label}</span>
      </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -30],
  });
}

// 初期表示の定番スポット用。経路・AI結果のピンより控えめな白地のリング
const featuredIcon = L.divIcon({
  className: "",
  html: `
    <div style="
      width:20px;height:20px;border-radius:50%;
      background:#fff;border:2px solid ${COLOR.primary};
      box-shadow:${FLOAT_SHADOW};
      display:flex;align-items:center;justify-content:center;
    "><div style="width:8px;height:8px;border-radius:50%;background:${COLOR.primary}"></div></div>`,
  iconSize: [20, 20],
  iconAnchor: [10, 10],
  popupAnchor: [0, -12],
});

const startIcon = makeLabelIcon("A", COLOR.primary);
const goalIcon = makeLabelIcon("B", COLOR.accent);
// 桜島（降灰シミュレーションの発生源）。経路やスポットと混ざらないよう無彩色の円に1文字
const sakurajimaIcon = circleIcon(COLOR.ink, "桜");

function makeWaypointIcon(num: number) {
  return makeLabelIcon(String(num), COLOR.primary);
}

const SAKURAJIMA: [number, number] = [31.5806, 130.6572];
const SPREAD_DEG = 35;

function calcAshFallCone(ashFallDirection: number, windSpeed: number): [number, number][] {
  let distKm: number;
  if (windSpeed < 3) distKm = 5;
  else if (windSpeed < 7) distKm = 12;
  else if (windSpeed < 14) distKm = 22;
  else distKm = 35;

  const [lat, lng] = SAKURAJIMA;
  const latRad = (lat * Math.PI) / 180;
  const points: [number, number][] = [SAKURAJIMA];

  for (let offset = -SPREAD_DEG; offset <= SPREAD_DEG; offset += 5) {
    const bearing = ((ashFallDirection + offset) % 360 + 360) % 360;
    const bRad = (bearing * Math.PI) / 180;
    const dy = (Math.cos(bRad) * distKm) / 111.0;
    const dx = (Math.sin(bRad) * distKm) / (111.0 * Math.cos(latRad));
    points.push([lat + dy, lng + dx]);
  }

  return points;
}

export type AshFallData = {
  windSpeed: number;
  windDirection: number;
  ashFallDirection: number;
  updatedAt: string;
};

export type Spot = {
  name: string;
  lat: number;
  lng: number;
  description: string;
  category?: string;
  durationMinutes?: number;
  tags?: string[];
  rating?: number;
  reviewCount?: number;
  photoUrl?: string;
  // 写真の出典（Google Places。写真を出すときは必ず一緒に表示する）
  photoAttribution?: { name: string; uri?: string };
};

export type LatLng = { lat: number; lng: number };
export type PickRole = "start" | "goal" | "waypoint";

// OSRM は [lng, lat] 順で返すので [lat, lng] に変換
function toLatLng(coords: [number, number][]): [number, number][] {
  return coords.map(([lng, lat]) => [lat, lng]);
}

function InvalidateSize() {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => map.invalidateSize(), 100);
    return () => clearTimeout(timer);
  });
  return null;
}

function FitBounds({
  spots,
  featured,
  route,
  start,
  goal,
}: {
  spots: Spot[];
  featured: Spot[];
  route: [number, number][] | null;
  start: LatLng | null;
  goal: LatLng | null;
}) {
  const map = useMap();
  const routeRef = useRef(route);
  const startRef = useRef(start);
  const goalRef = useRef(goal);
  const pendingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    routeRef.current = route;
    startRef.current = start;
    goalRef.current = goal;
  });

  // 地図が非表示（幅0）の間は fitBounds が正しく計算できないので、表示された時点で実行する
  const fit = useCallback(
    (action: () => void) => {
      if (map.getSize().x === 0 || map.getSize().y === 0) {
        pendingRef.current = action;
        return;
      }
      pendingRef.current = null;
      action();
    },
    [map]
  );

  useEffect(() => {
    const onResize = () => {
      if (!pendingRef.current) return;
      const action = pendingRef.current;
      if (map.getSize().x === 0 || map.getSize().y === 0) return;
      pendingRef.current = null;
      action();
    };
    map.on("resize", onResize);
    return () => { map.off("resize", onResize); };
  }, [map]);

  // 経路が変わったときだけ経路全体に合わせる（地点を選び直しても地図を勝手に動かさない）
  useEffect(() => {
    if (!route || route.length === 0) return;
    fit(() => map.fitBounds(L.latLngBounds(toLatLng(route)), { padding: [50, 50] }));
  }, [route, map, fit]);

  // 出発地・目的地が揃ったら両方が入る範囲に
  useEffect(() => {
    if (routeRef.current && routeRef.current.length > 0) return;
    if (!start || !goal) return;
    fit(() => map.fitBounds(L.latLngBounds([[start.lat, start.lng], [goal.lat, goal.lng]]), { padding: [80, 80] }));
  }, [start, goal, map, fit]);

  // それ以外はスポット（無ければ初期表示の定番スポット）に合わせる
  useEffect(() => {
    if (routeRef.current && routeRef.current.length > 0) return;
    if (startRef.current && goalRef.current) return;
    const points = spots.length > 0 ? spots : featured;
    if (points.length === 0) return;
    fit(() => map.fitBounds(L.latLngBounds(points.map((s) => [s.lat, s.lng])), { padding: [50, 50], maxZoom: 15 }));
  }, [spots, featured, map, fit]);

  return null;
}

// 地図の空白部分をクリック/タップしたら、出発地・目的地・経由地に設定するポップアップを出す
function MapPicker({
  onPick,
  canAddWaypoint,
}: {
  onPick: (role: PickRole, point: LatLng) => void;
  canAddWaypoint: boolean;
}) {
  const [picked, setPicked] = useState<LatLng | null>(null);
  const map = useMap();
  // ポップアップのボタンを押した直後に、同じ操作が地図クリックとして二重に届くことがあるため抑止する
  const ignoreClicksUntilRef = useRef(0);
  useMapEvents({
    click: (e) => {
      if (Date.now() < ignoreClicksUntilRef.current) return;
      const target = e.originalEvent?.target as Element | null | undefined;
      if (target?.closest?.(".leaflet-popup")) return;
      setPicked({ lat: e.latlng.lat, lng: e.latlng.lng });
    },
  });

  if (!picked) return null;
  const choose = (role: PickRole) => {
    ignoreClicksUntilRef.current = Date.now() + 500;
    onPick(role, picked);
    setPicked(null);
    map.closePopup();
  };
  const btn: CSSProperties = {
    display: "block",
    width: "100%",
    textAlign: "left",
    fontSize: "13px",
    fontWeight: 500,
    padding: "7px 10px",
    marginTop: "4px",
    borderRadius: "6px",
    border: `1px solid ${COLOR.lineStrong}`,
    background: COLOR.surface,
    color: COLOR.ink,
    cursor: "pointer",
  };
  return (
    <Popup
      key={`${picked.lat},${picked.lng}`}
      position={[picked.lat, picked.lng]}
      // 右上の降灰カードや左上のズーム操作に隠れないよう、上側に余白を取って自動で動かす
      autoPanPaddingTopLeft={[10, 100]}
      autoPanPaddingBottomRight={[10, 40]}
    >
      <div style={{ minWidth: "150px" }}>
        <div style={{ fontSize: "11px", color: COLOR.inkSub, marginBottom: "2px" }}>この地点を…</div>
        <button type="button" style={btn} onClick={() => choose("start")}>ここを出発地に</button>
        <button type="button" style={btn} onClick={() => choose("goal")}>ここを目的地に</button>
        {canAddWaypoint && (
          <button type="button" style={btn} onClick={() => choose("waypoint")}>経由地に追加</button>
        )}
      </div>
    </Popup>
  );
}

function getMaxSpots(zoom: number): number {
  if (zoom >= 16) return Infinity;
  if (zoom >= 14) return 30;
  if (zoom >= 12) return 15;
  return 5;
}

// ズームに応じて表示するスポット（評価の高い順に上限まで）
function getVisibleSpots(spots: Spot[], zoom: number): Spot[] {
  return [...spots].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, getMaxSpots(zoom));
}

function ZoomAwareSpots({ spots, focusedSpotName, focusKey }: { spots: Spot[]; focusedSpotName?: string | null; focusKey?: number }) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());

  const onZoom = useCallback(() => setZoom(map.getZoom()), [map]);
  useEffect(() => {
    map.on("zoomend", onZoom);
    return () => { map.off("zoomend", onZoom); };
  }, [map, onZoom]);

  useEffect(() => {
    if (!focusedSpotName) return;
    const spot = spots.find((s) => s.name === focusedSpotName);
    if (!spot) return;

    const onMoveEnd = () => {
      map.off("moveend", onMoveEnd);
      setTimeout(() => {
        map.eachLayer((layer) => {
          if (layer instanceof L.Marker) {
            const ll = layer.getLatLng();
            if (Math.abs(ll.lat - spot.lat) < 0.0001 && Math.abs(ll.lng - spot.lng) < 0.0001) {
              layer.openPopup();
            }
          }
        });
      }, 100);
    };

    // タブ切替で地図が hidden→visible になる場合があるため遅延してサイズ再計算
    const timer = setTimeout(() => {
      map.invalidateSize();
      map.flyTo([spot.lat, spot.lng], Math.max(map.getZoom(), 15), { duration: 0.5 });
      map.on("moveend", onMoveEnd);
    }, 200);

    return () => {
      clearTimeout(timer);
      map.off("moveend", onMoveEnd);
    };
  }, [focusedSpotName, focusKey, spots, map]);

  const visible = getVisibleSpots(spots, zoom);

  return (
    <>
      {visible.map((spot, i) => {
        const category = spot.category ?? (KNOWN_CATEGORIES.has(spot.description) ? spot.description : undefined);
        const isCategory = Boolean(category);
        return (
          <Marker
            key={`${spot.name}-${i}`}
            position={[spot.lat, spot.lng]}
            icon={makeCategoryIcon(category ?? "その他", spot.name === focusedSpotName)}
            zIndexOffset={spot.name === focusedSpotName ? 1000 : 0}
          >
            <Popup>
              <strong>{spot.name}</strong>
              {category && (
                <span style={{ marginLeft: "6px", fontSize: "12px", color: COLOR.inkSub }}>
                  {category}
                </span>
              )}
              {spot.description && !KNOWN_CATEGORIES.has(spot.description) && <><br />{spot.description}</>}
              {(spot.durationMinutes || spot.tags?.length) && (
                <div style={{ marginTop: "6px", display: "flex", gap: "4px", flexWrap: "wrap" }}>
                  {spot.durationMinutes && (
                    <span style={CHIP_STYLE}>
                      目安{spot.durationMinutes}分
                    </span>
                  )}
                  {spot.tags?.slice(0, 4).map((tag) => (
                    <span key={tag} style={CHIP_STYLE}>
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {spot.photoUrl && (
                <div style={{ marginTop: "6px" }}>
                  <img src={spot.photoUrl} alt={spot.name} style={{ width: "100%", borderRadius: "6px", maxHeight: "120px", objectFit: "cover" }} />
                  {spot.photoAttribution && (
                    <div style={{ marginTop: "2px", fontSize: "11px", lineHeight: 1.4, color: COLOR.inkSub }}>
                      写真:{" "}
                      {spot.photoAttribution.uri ? (
                        <a href={spot.photoAttribution.uri} target="_blank" rel="noopener noreferrer" style={{ color: COLOR.inkSub, textDecoration: "underline" }}>
                          {spot.photoAttribution.name}
                        </a>
                      ) : (
                        spot.photoAttribution.name
                      )}
                    </div>
                  )}
                </div>
              )}
              {spot.rating != null && (
                <div style={{ marginTop: "4px", fontSize: "12px", color: COLOR.ink, fontVariantNumeric: "tabular-nums" }}>
                  {"★".repeat(Math.round(spot.rating))}{"☆".repeat(5 - Math.round(spot.rating))}
                  {" "}{spot.rating.toFixed(1)}
                  <span style={{ color: COLOR.inkSub }}>（{spot.reviewCount?.toLocaleString()}件）</span>
                </div>
              )}
              {(spot.rating != null || spot.photoUrl) && (
                <div style={{ marginTop: "4px", fontSize: "12px", color: COLOR.inkSub }}>
                  評価・写真: <span translate="no" className="attr-google-maps">Google Maps</span>
                </div>
              )}
            </Popup>
          </Marker>
        );
      })}
    </>
  );
}

type RouteLabel = { coordinates: [number, number][]; label: string };

function makeRouteLabelIcon(label: string, selected: boolean) {
  return L.divIcon({
    className: "",
    html: `
      <div style="
        background:${selected ? COLOR.primary : COLOR.surface};
        color:${selected ? "#fff" : COLOR.ink};
        font-size:14px;
        font-weight:700;
        font-variant-numeric:tabular-nums;
        line-height:20px;
        text-align:center;
        box-sizing:border-box;
        width:100%;
        padding:5px 12px;
        border-radius:6px;
        box-shadow:${FLOAT_SHADOW};
        border:1px solid ${selected ? COLOR.primary : COLOR.lineStrong};
        white-space:nowrap;
        cursor:pointer;
        pointer-events:auto;
      ">${label}</div>`,
    iconSize: [80, 32],
    iconAnchor: [40, 16],
  });
}

// Leafletの既定の出典（国旗つき）を、リンクだけの表記にする
function AttributionPrefix() {
  const map = useMap();
  useEffect(() => {
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
  }, [map]);
  return null;
}

// 経路上の時間ラベルの大きさ（makeRouteLabelIcon の iconSize と同じ）と、ピンの大きさ
const LABEL_W = 80;
const LABEL_H = 32;
const PIN_SIZE = 28;

type Obstacle = { x: number; y: number; w: number; h: number };
// ラベルとピンの間に最低限あけたい余白（画面上のpx）
const LABEL_GAP = 8;
// 出発地・目的地・経由地のピンは先端が座標なので、見た目の中心は上にずれる
const TEARDROP_DY = -PIN_SIZE / 2;

// 経路に沿って候補点を取り、ピンや他のラベルから最も離れた点を選ぶ（距離が十分なら経路の中央に近い点を優先）。
// 距離は現在のズームでの画面上の位置で測る
function pickLabelPoint(
  coords: [number, number][],
  zoom: number,
  obstacles: Obstacle[]
): { latlng: [number, number]; obstacle: Obstacle } {
  const pts = coords.map(([lng, lat]) => L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lng), zoom));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];

  const at = (f: number) => {
    if (pts.length === 1 || total === 0) return { p: pts[0], ll: coords[0] };
    const target = total * f;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < target) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const t = (target - cum[i - 1]) / seg;
    return {
      p: L.point(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t),
      ll: [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t] as [number, number],
    };
  };

  let best: { score: number; p: L.Point; ll: [number, number] } | null = null;
  const STEPS = 80;
  for (let k = 0; k <= STEPS; k++) {
    const f = 0.12 + (0.76 * k) / STEPS;
    const { p, ll } = at(f);
    // 1以上なら重ならない（長方形どうしの隙間を正規化した値の最小）
    let clearance = Infinity;
    for (const o of obstacles) {
      const nx = Math.abs(p.x - o.x) / ((LABEL_W + o.w + LABEL_GAP) / 2);
      const ny = Math.abs(p.y - o.y) / ((LABEL_H + o.h + LABEL_GAP) / 2);
      clearance = Math.min(clearance, Math.max(nx, ny));
    }
    const score = Math.min(clearance, 1.6) - 0.1 * Math.abs(f - 0.5);
    if (!best || score > best.score) best = { score, p, ll };
  }
  const chosen = best ?? { score: 0, ...at(0.5) };
  return {
    latlng: [chosen.ll[1], chosen.ll[0]],
    obstacle: { x: chosen.p.x, y: chosen.p.y, w: LABEL_W, h: LABEL_H },
  };
}

// 時間ラベル。ピンより前面の専用ペインに置き、置く位置もピンを避けて決める
function RouteLabels({
  route,
  selectedLabel,
  altRoutes,
  onSelectRoute,
  spots,
  fixedPoints,
}: {
  route?: [number, number][] | null;
  selectedLabel?: string;
  altRoutes?: RouteLabel[] | null;
  onSelectRoute?: (index: number) => void;
  // ズームで出し分けられるスポットのピン
  spots: Spot[];
  // 出発地・目的地・経由地などの常に出ているピン（しずく型は teardrop）
  fixedPoints: (LatLng & { teardrop?: boolean })[];
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useEffect(() => {
    const onZoom = () => setZoom(map.getZoom());
    map.on("zoomend", onZoom);
    return () => { map.off("zoomend", onZoom); };
  }, [map]);

  const placed = useMemo(() => {
    const obstacles: Obstacle[] = [...fixedPoints, ...getVisibleSpots(spots, zoom)].map((m) => {
      const p = L.CRS.EPSG3857.latLngToPoint(L.latLng(m.lat, m.lng), zoom);
      const teardrop = "teardrop" in m && m.teardrop;
      return { x: p.x, y: p.y + (teardrop ? TEARDROP_DY : 0), w: PIN_SIZE, h: PIN_SIZE };
    });
    const out: { key: string; position: [number, number]; label: string; selected: boolean; index: number }[] = [];
    if (route && route.length > 0 && selectedLabel) {
      const r = pickLabelPoint(route, zoom, obstacles);
      obstacles.push(r.obstacle);
      out.push({ key: "main", position: r.latlng, label: selectedLabel, selected: true, index: -1 });
    }
    (altRoutes ?? []).forEach((alt, i) => {
      if (alt.coordinates.length === 0) return;
      const r = pickLabelPoint(alt.coordinates, zoom, obstacles);
      obstacles.push(r.obstacle);
      out.push({ key: `alt-${i}`, position: r.latlng, label: alt.label, selected: false, index: i });
    });
    return out;
  }, [route, selectedLabel, altRoutes, spots, fixedPoints, zoom]);

  return (
    <Pane name="route-labels" style={{ zIndex: 640 }}>
      {placed.map((l) => (
        <Marker
          key={l.key}
          position={l.position}
          icon={makeRouteLabelIcon(l.label, l.selected)}
          interactive={!l.selected}
          eventHandlers={l.selected ? undefined : { click: () => onSelectRoute?.(l.index) }}
        />
      ))}
    </Pane>
  );
}

const NO_SPOTS: Spot[] = [];

export default function Map({
  spots,
  route,
  altRoutes,
  altRouteLabels,
  selectedRouteLabel,
  onSelectRoute,
  start,
  goal,
  waypointMarkers,
  ashFall,
  focusedSpot,
  focusKey,
  featuredSpots,
  onPickPoint,
  canAddWaypoint = true,
}: {
  spots: Spot[];
  route?: [number, number][] | null;
  altRoutes?: RouteLabel[] | null;
  altRouteLabels?: string[];
  selectedRouteLabel?: string;
  onSelectRoute?: (index: number) => void;
  start?: LatLng | null;
  goal?: LatLng | null;
  waypointMarkers?: (LatLng & { name: string })[];
  ashFall?: AshFallData | null;
  focusedSpot?: Spot | null;
  focusKey?: number;
  // 初期表示用の定番スポット（結果が出るまでの間だけ渡される）
  featuredSpots?: Spot[];
  // 指定すると、地図クリックで出発地・目的地・経由地を選べる
  onPickPoint?: (role: PickRole, point: LatLng) => void;
  canAddWaypoint?: boolean;
}) {
  const featured = featuredSpots ?? NO_SPOTS;
  const fixedPoints = useMemo<(LatLng & { teardrop?: boolean })[]>(
    () => [
      ...(start ? [{ ...start, teardrop: true }] : []),
      ...(goal ? [{ ...goal, teardrop: true }] : []),
      ...(waypointMarkers ?? []).map((w) => ({ lat: w.lat, lng: w.lng, teardrop: true })),
      ...(ashFall ? [{ lat: SAKURAJIMA[0], lng: SAKURAJIMA[1] }] : []),
      ...featured,
    ],
    [start, goal, waypointMarkers, ashFall, featured]
  );
  return (
    <MapContainer
      center={[31.5889, 130.5478]}
      zoom={13}
      className="h-full w-full"
    >
      <TileLayer
        className="tile-quiet"
        attribution='<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>'
        url="https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"
        minZoom={5}
        maxZoom={18}
        maxNativeZoom={18}
      />
      <AttributionPrefix />
      {altRoutes && altRoutes.map((alt, i) => (
        <Polyline
          key={`alt-${i}`}
          positions={toLatLng(alt.coordinates)}
          pathOptions={{ color: COLOR.lineStrong, weight: 6, opacity: 0.7, bubblingMouseEvents: false }}
          eventHandlers={{ click: () => onSelectRoute?.(i) }}
        />
      ))}
      {route && route.length > 0 && (
        <Polyline
          positions={toLatLng(route)}
          pathOptions={{ color: COLOR.primary, weight: 6, opacity: 0.9 }}
        />
      )}
      {start && (
        <Marker position={[start.lat, start.lng]} icon={startIcon}>
          <Popup>出発地点</Popup>
        </Marker>
      )}
      {waypointMarkers && waypointMarkers.map((wp, i) => (
        <Marker key={`wp-${i}`} position={[wp.lat, wp.lng]} icon={makeWaypointIcon(i + 1)}>
          <Popup>経由地{i + 1}: {wp.name}</Popup>
        </Marker>
      ))}
      {goal && (
        <Marker position={[goal.lat, goal.lng]} icon={goalIcon}>
          <Popup>目的地</Popup>
        </Marker>
      )}
      {ashFall && (
        <>
          <Polygon
            positions={calcAshFallCone(ashFall.ashFallDirection, ashFall.windSpeed)}
            pathOptions={{
              color: COLOR.inkSub,
              fillColor: COLOR.lineStrong,
              fillOpacity: 0.3,
              weight: 1,
              opacity: 0.5,
              dashArray: "4 4",
              bubblingMouseEvents: false,
            }}
          >
            <Popup>
              <div style={{ fontSize: "12px", lineHeight: "1.6" }}>
                <strong>桜島 降灰シミュレーション</strong>
                <br />
                風向き: {ashFall.windDirection}°、降灰方向: {ashFall.ashFallDirection}°
                <br />
                風速: {ashFall.windSpeed.toFixed(1)} m/s
                <br />
                <span style={{ color: COLOR.inkSub, fontSize: "12px" }}>
                  更新: {new Date(ashFall.updatedAt).toLocaleString("ja-JP")}
                </span>
                <br />
                <span style={{ color: COLOR.inkSub, fontSize: "12px" }}>
                  ※気象データを基にした近似表示です
                </span>
              </div>
            </Popup>
          </Polygon>
          <Marker position={SAKURAJIMA} icon={sakurajimaIcon}>
            <Popup>桜島</Popup>
          </Marker>
        </>
      )}
      {featured.map((spot) => (
        <Marker key={`featured-${spot.name}`} position={[spot.lat, spot.lng]} icon={featuredIcon} title={spot.name}>
          <Popup>
            <strong>{spot.name}</strong>
            {spot.description && <><br /><span style={{ fontSize: "12px" }}>{spot.description}</span></>}
          </Popup>
        </Marker>
      ))}
      <ZoomAwareSpots spots={spots} focusedSpotName={focusedSpot?.name} focusKey={focusKey} />
      <RouteLabels
        route={route}
        selectedLabel={selectedRouteLabel}
        altRoutes={altRoutes}
        onSelectRoute={onSelectRoute}
        spots={spots}
        fixedPoints={fixedPoints}
      />
      {onPickPoint && <MapPicker onPick={onPickPoint} canAddWaypoint={canAddWaypoint} />}
      <InvalidateSize />
      <FitBounds spots={spots} featured={featured} route={route ?? null} start={start ?? null} goal={goal ?? null} />
    </MapContainer>
  );
}
