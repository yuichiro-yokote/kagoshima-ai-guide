"use client";

import { useEffect, useRef, useState, useCallback, useMemo, type CSSProperties, type ReactNode } from "react";
import { categoryColor } from "@/lib/category";
import { localPhoto } from "@/lib/localPhotos";
import { APIProvider, Map as GoogleMap, AdvancedMarker, InfoWindow, Polyline, Polygon, useMap } from "@vis.gl/react-google-maps";

// globals.css の @theme と同じ値（ピンやポップアップのインラインスタイルはCSS変数が使えない箇所があるため定数で持つ）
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
const MIN_ZOOM = 5;

// ブラウザ用のキー（HTTPリファラーで制限し、Maps JavaScript APIだけに絞る）。サーバー側のPlacesキーとは別
const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "";
// 高度なマーカー（AdvancedMarker）にはマップIDが必要。未設定のときは試験用のDEMO_MAP_IDで動かす
const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || "DEMO_MAP_ID";

const KNOWN_CATEGORIES = new Set(["観光", "文化財", "展望", "飲食", "買い物", "トイレ", "駐車場", "その他"]);

const CHIP_STYLE: CSSProperties = {
  fontSize: "12px",
  color: COLOR.inkSub,
  border: `1px solid ${COLOR.line}`,
  borderRadius: "4px",
  padding: "1px 6px",
};

function CircleBody({ bg, size = 28, children }: { bg: string; size?: number; children: ReactNode }) {
  return (
    <div
      style={{
        background: bg,
        width: size,
        height: size,
        borderRadius: "50%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#fff",
        fontWeight: 700,
        fontSize: 13,
        lineHeight: 1,
        boxShadow: FLOAT_SHADOW,
        border: "2px solid #fff",
      }}
    >
      {children}
    </div>
  );
}

// 出発地(A)・経由地・目的地(B)のピン。文字を中に入れる
function TeardropBody({ label, color }: { label: string; color: string }) {
  return (
    <div
      style={{
        background: color,
        color: "#fff",
        fontWeight: 700,
        fontSize: 13,
        width: 28,
        height: 28,
        borderRadius: "50% 50% 50% 0",
        transform: "rotate(-45deg)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: FLOAT_SHADOW,
        border: "2px solid #fff",
      }}
    >
      <span style={{ transform: "rotate(45deg)" }}>{label}</span>
    </div>
  );
}

// スポットのピン。色は種類、番号は一覧のカードと同じ。選択中とカードに触れている間は大きくする
function SpotBody({ category, number, selected, active }: { category: string; number: number; selected: boolean; active: boolean }) {
  return (
    <div style={{ transform: selected || active ? "scale(1.2)" : undefined, transition: "transform 0.12s ease-out" }}>
      <CircleBody bg={selected ? COLOR.accent : categoryColor(category)} size={32}>
        <span style={{ fontVariantNumeric: "tabular-nums", fontSize: 14 }}>{number}</span>
      </CircleBody>
    </div>
  );
}

// 初期表示の定番スポット用。経路・AI結果のピンより控えめな白地のリング
function FeaturedBody() {
  return (
    <div
      style={{
        width: 20,
        height: 20,
        borderRadius: "50%",
        background: "#fff",
        border: `2px solid ${COLOR.primary}`,
        boxShadow: FLOAT_SHADOW,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div style={{ width: 8, height: 8, borderRadius: "50%", background: COLOR.primary }} />
    </div>
  );
}

// マーカーの基準点。円は中心、しずく型は先端（下端中央）が座標
const ANCHOR_CENTER = { anchorLeft: "-50%", anchorTop: "-50%" } as const;

// 吹き出しをピンの上に出すための縦のずれ（ピンの大きさに合わせる）
// （InfoWindow は pixelOffset の配列が毎回新しくなると開き直すので、値は定数として使い回す）
const POPUP_OFFSET: Record<"none" | "circle" | "teardrop" | "featured", [number, number]> = {
  none: [0, 0],
  circle: [0, -18],
  teardrop: [0, -36],
  featured: [0, -12],
};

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
  // 手元のデータの説明文（経路沿いの一覧で使う）
  detail?: string;
  address?: string;
  // 手元のデータで実在を確かめた場所
  known?: boolean;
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

// OSRM は [lng, lat] 順で返すので {lat, lng} に変換（同じ配列には同じ結果を返し、再描画で経路を描き直さない）
const pathCache = new WeakMap<[number, number][], LatLng[]>();
function toPath(coords: [number, number][]): LatLng[] {
  let path = pathCache.get(coords);
  if (!path) {
    path = coords.map(([lng, lat]) => ({ lat, lng }));
    pathCache.set(coords, path);
  }
  return path;
}

// ウェブメルカトル（Googleの地図・Leafletと同じ256pxタイル）。ズームzでの世界座標(px)
const TILE_SIZE = 256;
function worldPoint(lat: number, lng: number, zoom: number) {
  const scale = TILE_SIZE * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}
function unprojectWorld(x: number, y: number, zoom: number): LatLng {
  const scale = TILE_SIZE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / scale))) * 180) / Math.PI;
  return { lat, lng };
}

function mapSize(map: google.maps.Map) {
  const div = map.getDiv();
  return { w: div.clientWidth, h: div.clientHeight };
}

// 点がすべて入る（四方にpaddingを残す。上だけ広く取るときは padTop）ズームの整数値と中心に合わせる。maxZoomで寄りすぎを防ぐ
function fitView(map: google.maps.Map, points: LatLng[], padding: number, maxZoom = 18, padTop = padding) {
  const { w, h } = mapSize(map);
  const px = points.map((p) => worldPoint(p.lat, p.lng, 0));
  const xs = px.map((p) => p.x);
  const ys = px.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const availW = Math.max(w - padding * 2, 1);
  const availH = Math.max(h - padding - padTop, 1);
  const zx = maxX > minX ? Math.log2(availW / (maxX - minX)) : Infinity;
  const zy = maxY > minY ? Math.log2(availH / (maxY - minY)) : Infinity;
  const zoom = Math.max(MIN_ZOOM, Math.min(maxZoom, Math.floor(Math.min(zx, zy))));
  // 上を広く空けるぶん、中心を北へずらす
  const shiftY = (padTop - padding) / 2 / 2 ** zoom;
  const center = unprojectWorld((minX + maxX) / 2, (minY + maxY) / 2 - shiftY, 0);
  map.moveCamera({ center, zoom });
}

// 点が画面の端や上のカードに隠れないよう、必要なぶんだけ地図を動かす（Leafletのautopanのpaddingに相当）
function panPointIntoView(
  map: google.maps.Map,
  point: LatLng,
  margin: { top: number; bottom: number; left: number; right: number }
) {
  const center = map.getCenter();
  const zoom = map.getZoom();
  if (!center || zoom == null) return;
  const { w, h } = mapSize(map);
  const c = worldPoint(center.lat(), center.lng(), zoom);
  const p = worldPoint(point.lat, point.lng, zoom);
  const x = p.x - c.x + w / 2;
  const y = p.y - c.y + h / 2;
  let dx = 0;
  let dy = 0;
  if (y < margin.top) dy = y - margin.top;
  else if (y > h - margin.bottom) dy = y - (h - margin.bottom);
  if (x < margin.left) dx = x - margin.left;
  else if (x > w - margin.right) dx = x - (w - margin.right);
  if (dx !== 0 || dy !== 0) map.panBy(dx, dy);
}


// 経路が変わったときなどに、地図の表示範囲を合わせる
function FitBounds({
  map,
  spots,
  featured,
  route,
  start,
  goal,
  compact,
}: {
  map: google.maps.Map;
  spots: Spot[];
  featured: Spot[];
  route: [number, number][] | null;
  start: LatLng | null;
  goal: LatLng | null;
  compact: boolean;
}) {
  const padTop = compact ? ROUTE_PAD_TOP_COMPACT : ROUTE_PAD_TOP;
  const routeRef = useRef(route);
  const startRef = useRef(start);
  const goalRef = useRef(goal);
  const pendingRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    routeRef.current = route;
    startRef.current = start;
    goalRef.current = goal;
  });

  // 地図が非表示（幅0）の間は範囲を正しく計算できないので、表示された時点で実行する
  const fit = useCallback(
    (action: () => void) => {
      const { w, h } = mapSize(map);
      if (w === 0 || h === 0) {
        pendingRef.current = action;
        return;
      }
      pendingRef.current = null;
      action();
    },
    [map]
  );

  useEffect(() => {
    const div = map.getDiv();
    const observer = new ResizeObserver(() => {
      const action = pendingRef.current;
      if (!action) return;
      const { w, h } = mapSize(map);
      if (w === 0 || h === 0) return;
      pendingRef.current = null;
      action();
    });
    observer.observe(div);
    return () => observer.disconnect();
  }, [map]);

  // 経路が変わったときだけ経路全体に合わせる（地点を選び直しても地図を勝手に動かさない）
  useEffect(() => {
    if (!route || route.length === 0) return;
    fit(() => fitView(map, toPath(route), compact ? 32 : 50, 18, padTop));
  }, [route, map, fit, padTop, compact]);

  // 出発地・目的地が揃ったら両方が入る範囲に
  useEffect(() => {
    if (routeRef.current && routeRef.current.length > 0) return;
    if (!start || !goal) return;
    fit(() => fitView(map, [start, goal], compact ? 48 : 80, 18, padTop));
  }, [start, goal, map, fit, padTop, compact]);

  const pointsKey = (spots.length > 0 ? spots : featured).map((s) => `${s.lat},${s.lng}`).join("|");
  // それ以外はスポット（無ければ初期表示の定番スポット）に合わせる
  useEffect(() => {
    if (routeRef.current && routeRef.current.length > 0) return;
    if (startRef.current && goalRef.current) return;
    const points = spots.length > 0 ? spots : featured.slice(0, compact ? 11 : undefined);
    if (points.length === 0) return;
    fit(() => fitView(map, points, compact ? 36 : 50, 15, compact ? 56 : 50));
    // 評価や写真が届いただけでは動かさない（場所が変わったときだけ合わせ直す）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointsKey, map, fit]);

  return null;
}

function spotCategory(spot: Spot): string | undefined {
  return spot.category ?? (KNOWN_CATEGORIES.has(spot.description) ? spot.description : undefined);
}

// 地図のズームを状態として持つ（操作が止まった時点の値。ピンの出し分けと時間ラベルの置き場所に使う）
function useZoom(map: google.maps.Map): number {
  const [zoom, setZoom] = useState(13);
  useEffect(() => {
    const listener = map.addListener("idle", () => setZoom(map.getZoom() ?? 13));
    return () => listener.remove();
  }, [map]);
  return zoom;
}

type RouteLabel = { coordinates: [number, number][]; label: string };

// 経路上の時間ラベルの大きさと、ピンの大きさ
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
): { latlng: LatLng; obstacle: Obstacle } {
  const pts = coords.map(([lng, lat]) => worldPoint(lat, lng, zoom));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = cum[cum.length - 1];

  const at = (f: number) => {
    if (pts.length === 1 || total === 0) return { p: pts[0], ll: coords[0] };
    const target = total * f;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < target) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const t = (target - cum[i - 1]) / seg;
    return {
      p: { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t },
      ll: [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t] as [number, number],
    };
  };

  let best: { score: number; p: { x: number; y: number }; ll: [number, number] } | null = null;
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
    latlng: { lat: chosen.ll[1], lng: chosen.ll[0] },
    obstacle: { x: chosen.p.x, y: chosen.p.y, w: LABEL_W, h: LABEL_H },
  };
}

function RouteLabelBody({ label, selected }: { label: string; selected: boolean }) {
  return (
    <div
      style={{
        background: selected ? COLOR.primary : COLOR.surface,
        color: selected ? "#fff" : COLOR.ink,
        fontSize: 14,
        fontWeight: 700,
        fontVariantNumeric: "tabular-nums",
        lineHeight: "20px",
        textAlign: "center",
        boxSizing: "border-box",
        width: LABEL_W,
        padding: "5px 12px",
        borderRadius: 6,
        boxShadow: FLOAT_SHADOW,
        border: `1px solid ${selected ? COLOR.primary : COLOR.lineStrong}`,
        whiteSpace: "nowrap",
        cursor: selected ? "default" : "pointer",
      }}
    >
      {label}
    </div>
  );
}

// 時間ラベル。ピンより前面（zIndex）に置き、置く位置もピンを避けて決める
function RouteLabels({
  zoom,
  route,
  selectedLabel,
  altRoutes,
  onSelectRoute,
  spots,
  fixedPoints,
}: {
  zoom: number;
  route?: [number, number][] | null;
  selectedLabel?: string;
  altRoutes?: RouteLabel[] | null;
  onSelectRoute?: (index: number) => void;
  // ズームで出し分けられるスポットのピン
  spots: Spot[];
  // 出発地・目的地・経由地などの常に出ているピン（しずく型は teardrop）
  fixedPoints: (LatLng & { teardrop?: boolean })[];
}) {
  const placed = useMemo(() => {
    const obstacles: Obstacle[] = [...fixedPoints, ...spots].map((m) => {
      const p = worldPoint(m.lat, m.lng, zoom);
      const teardrop = "teardrop" in m && m.teardrop;
      return { x: p.x, y: p.y + (teardrop ? TEARDROP_DY : 0), w: PIN_SIZE, h: PIN_SIZE };
    });
    const out: { key: string; position: LatLng; label: string; selected: boolean; index: number }[] = [];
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
    <>
      {placed.map((l) => (
        <AdvancedMarker
          key={l.key}
          position={l.position}
          zIndex={2000}
          {...ANCHOR_CENTER}
          clickable={!l.selected}
          onClick={l.selected ? undefined : () => onSelectRoute?.(l.index)}
        >
          <RouteLabelBody label={l.label} selected={l.selected} />
        </AdvancedMarker>
      ))}
    </>
  );
}

function SpotPopup({ spot }: { spot: Spot }) {
  const category = spotCategory(spot);
  return (
    <div style={{ fontSize: 13, lineHeight: 1.5, color: COLOR.ink, minWidth: 150 }}>
      {category && (
        <span style={{ fontSize: "12px", color: COLOR.inkSub }}>
          {category}
        </span>
      )}
      {spot.description && !KNOWN_CATEGORIES.has(spot.description) && <div>{spot.description}</div>}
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
          {/* eslint-disable-next-line @next/next/no-img-element */}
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
      {/* Googleの地図の上に出すので「Google Maps」の帰属表示は足さない（写真の撮影者の表記は必須なので上に残している） */}
    </div>
  );
}

function FeaturedPopup({ spot }: { spot: Spot }) {
  const photo = localPhoto(spot.name);
  return (
    <div style={{ fontSize: 12, lineHeight: 1.5, color: COLOR.ink, minWidth: 180 }}>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo.src} alt="" style={{ width: "100%", height: 110, objectFit: "cover", borderRadius: 6, marginBottom: 6 }} />
      )}
      {spot.description}
      {photo && (
        <div style={{ marginTop: 2, fontSize: 11, color: COLOR.inkSub }}>
          写真: <a href={photo.page} target="_blank" rel="noopener noreferrer" style={{ color: COLOR.inkSub, textDecoration: "underline" }}>{photo.author} / {photo.license}</a>
        </div>
      )}
    </div>
  );
}

function AshFallPopup({ ashFall }: { ashFall: AshFallData }) {
  return (
    <div style={{ fontSize: "12px", lineHeight: "1.6", color: COLOR.ink }}>
      風向き: {ashFall.windDirection}°、降灰方向: {ashFall.ashFallDirection}°
      <br />
      風速: {ashFall.windSpeed.toFixed(1)} m/s
      <br />
      <span style={{ color: COLOR.inkSub, fontSize: "12px" }}>
        更新: {new Date(ashFall.updatedAt).toLocaleString("ja-JP")}
      </span>
      <br />
      <span style={{ color: COLOR.inkSub, fontSize: "12px" }}>
        気象データをもとにした近似表示です
      </span>
    </div>
  );
}

const PICK_BUTTON: CSSProperties = {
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

// いま開いている吹き出し（Leafletと同じく同時に1つだけ）
type PopupTarget =
  | { kind: "spot"; name: string }
  | { kind: "featured"; name: string }
  | { kind: "start" }
  | { kind: "goal" }
  | { kind: "waypoint"; index: number }
  | { kind: "sakurajima" }
  | { kind: "ash"; at: LatLng }
  | { kind: "pick"; point: LatLng };

// 経路・地点に合わせるときの上の余白。右上の降灰カードと、点の上に伸びるA/Bの目印のぶん
const ROUTE_PAD_TOP = 100;
const ROUTE_PAD_TOP_COMPACT = 70;
// 出発地・目的地・経由地の目印は、スポットのピンより前に出す（選択中のスポットは1000）
const POINT_Z = 900;

const NO_SPOTS: Spot[] = [];

type SceneProps = {
  spots: Spot[];
  route?: [number, number][] | null;
  altRoutes?: RouteLabel[] | null;
  selectedRouteLabel?: string;
  onSelectRoute?: (index: number) => void;
  start?: LatLng | null;
  goal?: LatLng | null;
  startName?: string;
  goalName?: string;
  waypointMarkers?: (LatLng & { name: string })[];
  ashFall?: AshFallData | null;
  focusedSpot?: Spot | null;
  // 一覧で指しているスポット（ピンを大きくする）
  hoveredName?: string | null;
  // スマホの小さい地図。経路に合わせるときの余白を減らす
  compact?: boolean;
  focusKey?: number;
  // 初期表示用の定番スポット（結果が出るまでの間だけ渡される）
  featuredSpots?: Spot[];
  // 指定すると、地図クリックで出発地・目的地・経由地を選べる
  onPickPoint?: (role: PickRole, point: LatLng) => void;
  canAddWaypoint?: boolean;
};

// 地図ができてから描くもの（ピン・経路・降灰・吹き出し）。地図の本体は MapView で1回だけ作る
function Scene(props: SceneProps) {
  const map = useMap();
  if (!map) return null;
  return <SceneInner map={map} {...props} />;
}

function SceneInner({
  map,
  spots,
  route,
  altRoutes,
  selectedRouteLabel,
  onSelectRoute,
  start,
  goal,
  startName,
  goalName,
  waypointMarkers,
  ashFall,
  focusedSpot,
  hoveredName,
  compact = false,
  focusKey,
  featuredSpots,
  onPickPoint,
  canAddWaypoint = true,
}: SceneProps & { map: google.maps.Map }) {
  const featured = featuredSpots ?? NO_SPOTS;
  const zoom = useZoom(map);
  const [popup, setPopup] = useState<PopupTarget | null>(null);
  // 吹き出しのボタンを押した直後に、同じ操作が地図クリックとして二重に届くことがあるため抑止する
  const ignoreClicksUntilRef = useRef(0);
  const onPickPointRef = useRef(onPickPoint);
  useEffect(() => {
    onPickPointRef.current = onPickPoint;
  });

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

  // 地図の空白部分をクリック/タップしたら、出発地・目的地・経由地に設定する吹き出しを出す
  // （POIのクリックは clickableIcons: false で止めてあるので、ここに届くのは空白のクリックだけ）
  useEffect(() => {
    const listener = map.addListener("click", (e: google.maps.MapMouseEvent) => {
      if (Date.now() < ignoreClicksUntilRef.current) return;
      if (!e.latLng) return;
      if (!onPickPointRef.current) {
        setPopup(null);
        return;
      }
      setPopup({ kind: "pick", point: { lat: e.latLng.lat(), lng: e.latLng.lng() } });
    });
    return () => listener.remove();
  }, [map]);

  // 右上の降灰カードや画面の端に隠れないよう、吹き出しが入る余白を取って地図を動かす
  const pickKey = popup?.kind === "pick" ? `${popup.point.lat},${popup.point.lng}` : null;
  useEffect(() => {
    if (!pickKey) return;
    const [lat, lng] = pickKey.split(",").map(Number);
    panPointIntoView(map, { lat, lng }, { top: 240, bottom: 40, left: 100, right: 100 });
  }, [pickKey, map]);

  // 一覧から選ばれたスポットへ寄って吹き出しを開く（評価が届いて spots が作り直されただけでは動かさない）
  useEffect(() => {
    if (!focusedSpot?.name) return;
    const listed = spots.find((s) => s.name === focusedSpot.name);
    const spot = listed ?? featured.find((s) => s.name === focusedSpot.name);
    if (!spot) return;
    const kind = listed ? "spot" : "featured";

    let opened = false;
    let idleListener: google.maps.MapsEventListener | null = null;
    const open = () => {
      if (opened) return;
      opened = true;
      idleListener?.remove();
      setPopup({ kind, name: spot.name });
    };

    // タブ切替で地図が非表示→表示になる場合があるため少し遅らせて動かす
    const timer = setTimeout(() => {
      map.panTo({ lat: spot.lat, lng: spot.lng });
      if ((map.getZoom() ?? 0) < 15) map.setZoom(15);
      idleListener = map.addListener("idle", open);
      // 動かす必要がなく idle が来ない場合の保険
      setTimeout(open, 1200);
    }, 200);

    return () => {
      clearTimeout(timer);
      idleListener?.remove();
      opened = true;
    };
  }, [focusedSpot?.name, focusKey, map]);

  const focusedName = focusedSpot?.name;
  const ashPath = useMemo(
    () => (ashFall ? calcAshFallCone(ashFall.ashFallDirection, ashFall.windSpeed).map(([lat, lng]) => ({ lat, lng })) : null),
    [ashFall]
  );

  const choose = (role: PickRole, point: LatLng) => {
    ignoreClicksUntilRef.current = Date.now() + 500;
    onPickPoint?.(role, point);
    setPopup(null);
  };

  // 開いている吹き出しの位置・内容
  let popupView: { position: LatLng; offset: [number, number]; header: string; body?: ReactNode; autoPan?: boolean } | null = null;
  if (popup) {
    switch (popup.kind) {
      case "spot": {
        const s = spots.find((x) => x.name === popup.name);
        if (s) popupView = { position: s, offset: POPUP_OFFSET.circle, header: s.name, body: <SpotPopup spot={s} /> };
        break;
      }
      case "featured": {
        const s = featured.find((x) => x.name === popup.name);
        if (s) {
          popupView = {
            position: s,
            offset: POPUP_OFFSET.featured,
            header: s.name,
            body: <FeaturedPopup spot={s} />,
          };
        }
        break;
      }
      case "start":
        if (start) popupView = { position: start, offset: POPUP_OFFSET.teardrop, header: "出発地", body: pointName(startName) };
        break;
      case "goal":
        if (goal) popupView = { position: goal, offset: POPUP_OFFSET.teardrop, header: "目的地", body: pointName(goalName) };
        break;
      case "waypoint": {
        const wp = waypointMarkers?.[popup.index];
        if (wp) {
          popupView = {
            position: wp,
            offset: POPUP_OFFSET.teardrop,
            header: `経由地 ${popup.index + 1}`,
            body: pointName(wp.name),
          };
        }
        break;
      }
      case "sakurajima":
        if (ashFall) popupView = { position: { lat: SAKURAJIMA[0], lng: SAKURAJIMA[1] }, offset: POPUP_OFFSET.circle, header: "桜島" };
        break;
      case "ash":
        if (ashFall) popupView = { position: popup.at, offset: POPUP_OFFSET.none, header: "桜島 降灰シミュレーション", body: <AshFallPopup ashFall={ashFall} /> };
        break;
      case "pick":
        if (onPickPoint) {
          const point = popup.point;
          popupView = {
            position: point,
            offset: POPUP_OFFSET.none,
            autoPan: false,
            header: "この地点を設定",
            body: (
              <div style={{ minWidth: "150px", color: COLOR.ink }}>
                <button type="button" style={PICK_BUTTON} onClick={() => choose("start", point)}>出発地にする</button>
                <button type="button" style={PICK_BUTTON} onClick={() => choose("goal", point)}>目的地にする</button>
                {canAddWaypoint && (
                  <button type="button" style={PICK_BUTTON} onClick={() => choose("waypoint", point)}>経由地に追加</button>
                )}
              </div>
            ),
          };
        }
        break;
    }
  }
  const popupKey = popup ? JSON.stringify(popup) : "";

  return (
    <>
      {/* 経路。代わりの経路は灰色で、押すと切り替わる（主経路は押しても地図クリックとして扱う） */}
      {altRoutes && altRoutes.map((alt, i) => (
        <Polyline
          key={`alt-${i}`}
          path={toPath(alt.coordinates)}
          strokeColor={COLOR.lineStrong}
          strokeWeight={6}
          strokeOpacity={0.7}
          zIndex={1}
          clickable
          onClick={() => onSelectRoute?.(i)}
        />
      ))}
      {route && route.length > 0 && (
        <Polyline
          path={toPath(route)}
          strokeColor={COLOR.primary}
          strokeWeight={6}
          strokeOpacity={0.9}
          zIndex={2}
          clickable={false}
        />
      )}

      {start && (
        <AdvancedMarker position={start} zIndex={POINT_Z} onClick={() => setPopup({ kind: "start" })}>
          <TeardropBody label="A" color={COLOR.primary} />
        </AdvancedMarker>
      )}
      {waypointMarkers && waypointMarkers.map((wp, i) => (
        <AdvancedMarker key={`wp-${i}`} position={wp} zIndex={POINT_Z} onClick={() => setPopup({ kind: "waypoint", index: i })}>
          <TeardropBody label={String(i + 1)} color={COLOR.primary} />
        </AdvancedMarker>
      ))}
      {goal && (
        <AdvancedMarker position={goal} zIndex={POINT_Z} onClick={() => setPopup({ kind: "goal" })}>
          <TeardropBody label="B" color={COLOR.accent} />
        </AdvancedMarker>
      )}

      {ashFall && ashPath && (
        <>
          {/* 塗りは多角形、破線の縁は別の線で描く（多角形の縁は破線にできないため） */}
          <Polygon
            paths={ashPath}
            strokeWeight={0}
            fillColor={COLOR.lineStrong}
            fillOpacity={0.3}
            zIndex={1}
            clickable
            onClick={(e) => {
              if (e.latLng) setPopup({ kind: "ash", at: { lat: e.latLng.lat(), lng: e.latLng.lng() } });
            }}
          />
          <Polyline
            path={[...ashPath, ashPath[0]]}
            strokeOpacity={0}
            icons={[{ icon: { path: "M 0,-2 0,2", strokeColor: COLOR.inkSub, strokeOpacity: 0.5, strokeWeight: 1, scale: 1 }, offset: "0", repeat: "8px" }]}
            zIndex={1}
            clickable={false}
          />
          <AdvancedMarker
            position={{ lat: SAKURAJIMA[0], lng: SAKURAJIMA[1] }}
            {...ANCHOR_CENTER}
            onClick={() => setPopup({ kind: "sakurajima" })}
          >
            <CircleBody bg={COLOR.ink}>桜</CircleBody>
          </AdvancedMarker>
        </>
      )}

      {featured.map((spot) => (
        <AdvancedMarker
          key={`featured-${spot.name}`}
          position={spot}
          title={spot.name}
          {...ANCHOR_CENTER}
          onClick={() => setPopup({ kind: "featured", name: spot.name })}
        >
          <FeaturedBody />
        </AdvancedMarker>
      ))}

      {spots.map((spot, i) => {
        const selected = spot.name === focusedName;
        const active = spot.name === hoveredName;
        return (
          <AdvancedMarker
            key={`${spot.name}-${i}`}
            position={spot}
            title={spot.name}
            zIndex={active ? 1100 : selected ? 1000 : 100 - i}
            {...ANCHOR_CENTER}
            onClick={() => setPopup({ kind: "spot", name: spot.name })}
          >
            <SpotBody category={spotCategory(spot) ?? "その他"} number={i + 1} selected={selected} active={active} />
          </AdvancedMarker>
        );
      })}

      <RouteLabels
        zoom={zoom}
        route={route}
        selectedLabel={selectedRouteLabel}
        altRoutes={altRoutes}
        onSelectRoute={onSelectRoute}
        spots={spots}
        fixedPoints={fixedPoints}
      />

      {popupView && (
        <InfoWindow
          key={popupKey}
          position={popupView.position}
          pixelOffset={popupView.offset}
          maxWidth={280}
          // 見出しを閉じるボタンと同じ行に置き、上の空白をなくす
          headerContent={<strong style={{ fontSize: 13, color: COLOR.ink }}>{popupView.header}</strong>}
          disableAutoPan={popupView.autoPan === false}
          onCloseClick={() => setPopup(null)}
        >
          {popupView.body}
        </InfoWindow>
      )}

      <FitBounds map={map} spots={spots} featured={featured} route={route ?? null} start={start ?? null} goal={goal ?? null} compact={compact} />
    </>
  );
}

function pointName(name?: string): ReactNode {
  return name ? <div style={{ fontSize: 12, color: COLOR.ink }}>{name}</div> : undefined;
}

function MapUnavailable() {
  return (
    <div className="flex h-full w-full items-center justify-center bg-ground px-6 text-center text-sm text-ink-sub">
      地図を表示できません（APIキーが未設定です）
    </div>
  );
}

export default function MapView(sceneProps: SceneProps) {
  if (!API_KEY) return <MapUnavailable />;

  return (
    <APIProvider apiKey={API_KEY} language="ja" region="JP">
      <GoogleMap
        className="h-full w-full"
        mapId={MAP_ID}
        defaultCenter={{ lat: 31.5889, lng: 130.5478 }}
        defaultZoom={13}
        minZoom={MIN_ZOOM}
        // 地図が画面いっぱいでページはスクロールしないので、1本指で動かせる greedy にする
        gestureHandling="greedy"
        // 店・施設のアイコンを押しても Google の標準ポップアップを出さず、こちらの地点選択に回す
        clickableIcons={false}
        zoomControl={!sceneProps.compact}
        cameraControl={false}
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        // 北が上のまま（傾き・回転を許すと時間ラベルの置き場所の計算が合わなくなる）
        tiltInteractionEnabled={false}
        headingInteractionEnabled={false}
      >
        <Scene {...sceneProps} />
      </GoogleMap>
    </APIProvider>
  );
}
