"use client";

import { useChat } from "@ai-sdk/react";
import { useState, useEffect, useRef, useMemo, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import dynamicImport from "next/dynamic";
import type { Spot, AshFallData, LatLng, PickRole } from "@/components/Map";
import type { UIMessage } from "ai";
import LocationInput from "@/components/LocationInput";
import Markdown from "react-markdown";
import featuredSpotsData from "@/data/featured_spots.json";
import {
  ChatIcon, SearchIcon, MapIcon, MapPinIcon, RouteIcon, CloudRainIcon, UsersIcon, UtensilsIcon, LandmarkIcon, ArrowRightIcon,
} from "@/components/Icons";

const Map = dynamicImport(() => import("@/components/Map"), { ssr: false });

type Mode = "chat" | "route";
type Tab = Mode | "map";

// 初回表示で地図に出す定番スポット（kagoshima_spots.json の観光スポットから抜粋）
const FEATURED_SPOTS: Spot[] = featuredSpotsData.map((s) => ({
  name: s.name,
  lat: s.lat,
  lng: s.lng,
  description: s.description,
}));

// 横幅768px未満をスマホレイアウトとして扱う（ウィンドウの実幅に追従）
const PHONE_QUERY = "(max-width: 767px)";
function subscribePhoneLayout(onChange: () => void) {
  const mql = window.matchMedia(PHONE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
const getPhoneLayout = () => window.matchMedia(PHONE_QUERY).matches;
const getServerPhoneLayout = () => false;

// 地図で選んだ地点の表示名（座標は別に保持し、検索時はジオコーディングしない）
const MAP_PICK_LABEL = "地図で選んだ地点";

const EXAMPLE_ROUTES = [
  { a: "鹿児島中央駅", b: "仙巌園" },
  { a: "天文館", b: "城山展望台" },
  { a: "鹿児島中央駅", b: "桜島港" },
];

const SITUATION_CHIPS = [
  { text: "雨の日でも楽しめる場所は？", Icon: CloudRainIcon },
  { text: "家族連れで半日楽しむなら？", Icon: UsersIcon },
  { text: "天文館周辺でおすすめのランチは？", Icon: UtensilsIcon },
  { text: "半日で回れる歴史スポットを教えて", Icon: LandmarkIcon },
];

const PRIMARY_BUTTON =
  "bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800 shadow-md hover:shadow-lg " +
  "disabled:bg-gray-200 disabled:text-gray-500 disabled:shadow-none disabled:cursor-not-allowed " +
  "transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2";

const CATEGORIES = ["観光", "展望", "飲食", "買い物", "トイレ", "駐車場", "その他"] as const;
type Category = typeof CATEGORIES[number];
const DEFAULT_CATEGORIES: Category[] = ["観光", "展望", "飲食"];
const CATEGORY_EMOJI: Record<Category, string> = {
  観光: "🏛", 展望: "🔭", 飲食: "🍜", 買い物: "🛍", トイレ: "🚻", 駐車場: "🅿", その他: "📍",
};
const SPOT_CATEGORY_EMOJI: Record<string, string> = {
  観光: "🏛",
  文化財: "🏯",
  飲食: "🍜",
  展望: "🔭",
  その他: "📍",
};

type SortBy = "none" | "rating" | "reviewCount";
type Waypoint = { value: string; coord: { lat: number; lng: number } | null };

const MAX_WAYPOINTS = 3;

const CHAT_ERROR_TEXT = "ただいまAIチャットが混み合っているか、利用上限に達しています。時間をおいてお試しください。";
const PLACES_LIMITED_TEXT = "評価・写真は本日の上限に達したため表示できません。";

const ROUTE_FALLBACK_ERROR = "経路の検索に失敗しました。時間をおいてお試しください。";

// 失敗レスポンスの本文が空・非JSONでも落ちないようにエラー文言を取り出す
async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.error === "string" && body.error) return body.error;
  } catch {
    // 本文が空またはJSONでない
  }
  return ROUTE_FALLBACK_ERROR;
}

function getTextContent(msg: UIMessage): string {
  return msg.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("");
}

function parseSpots(text: string): Spot[] {
  const regex = /<!--SPOTS_JSON(\[.*?\])SPOTS_JSON-->/gs;
  const spots: Spot[] = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      spots.push(...parsed);
    } catch {
      // ignore
    }
  }
  return spots;
}

function cleanText(text: string): string {
  return text
    .replace(/<!--SPOTS_JSON\[.*?\]SPOTS_JSON-->/gs, "")
    .replace(/<!--SPOTS_JSON.*/gs, "")
    .replace(/<!--ROUTE_CONTEXT.*?ROUTE_CONTEXT-->/gs, "")
    .replace(/<!--ROUTE_CONTEXT.*/gs, "")
    .trim();
}

function renderStars(rating: number) {
  const full = Math.round(rating);
  return "★".repeat(full) + "☆".repeat(5 - full);
}

function getSpotCategory(spot: Spot): string {
  return spot.category ?? (CATEGORIES.includes(spot.description as Category) ? spot.description : "観光");
}

function getSpotEmoji(spot: Spot): string {
  return SPOT_CATEGORY_EMOJI[getSpotCategory(spot)] ?? "📍";
}

export default function Home() {
  const { messages, sendMessage, status, error } = useChat();
  const [input, setInput] = useState("");
  const [chatSpotDetails, setChatSpotDetails] = useState<Record<string, Spot>>({});
  // 評価・写真の取得を一度依頼したスポット名（同じスポットで何度もPlacesを呼ばないため）
  const requestedSpotNamesRef = useRef<Set<string>>(new Set());
  const [placesLimited, setPlacesLimited] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // 左パネルの表示（チャット/経路検索）。PC・スマホ共通の唯一の状態
  const [mode, setMode] = useState<Mode>("chat");
  // スマホのみ：地図タブを開いているか。表示中のタブは mode と合わせて activeTab で一意に決まる
  const [spMapOpen, setSpMapOpen] = useState(false);
  const isPhone = useSyncExternalStore(subscribePhoneLayout, getPhoneLayout, getServerPhoneLayout);
  const activeTab: Tab = isPhone && spMapOpen ? "map" : mode;
  // 地図タブを最後に見た時点の結果の署名（それと違えばバッジを出す）
  const [seenMapSignature, setSeenMapSignature] = useState("");
  const [toast, setToast] = useState<{ message: string; showRouteLink: boolean } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pointA, setPointA] = useState("");
  const [pointB, setPointB] = useState("");
  const [coordA, setCoordA] = useState<LatLng | null>(null);
  const [coordB, setCoordB] = useState<LatLng | null>(null);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  type RouteData = {
    coordinates: [number, number][];
    distance: number;
    durations: { driving: number; cycling: number; foot: number };
  };
  const [allRoutes, setAllRoutes] = useState<RouteData[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const routeCoords = allRoutes[selectedRouteIndex]?.coordinates ?? null;
  const routeInfo = allRoutes[selectedRouteIndex] ?? null;
  const [routeSpots, setRouteSpots] = useState<Spot[]>([]);
  const [isSpotsLoading, setIsSpotsLoading] = useState(false);
  const [enabledCategories, setEnabledCategories] = useState<Set<Category>>(new Set(DEFAULT_CATEGORIES));
  const [routeError, setRouteError] = useState<string | null>(null);
  const [isRouteLoading, setIsRouteLoading] = useState(false);

  const [sortBy, setSortBy] = useState<SortBy>("none");
  const [filterHighRating, setFilterHighRating] = useState(false);
  const [spareTime, setSpareTime] = useState("30");

  const [showAshFall, setShowAshFall] = useState(false);
  const [ashFallData, setAshFallData] = useState<AshFallData | null>(null);
  const [ashFallError, setAshFallError] = useState<string | null>(null);
  const ashFallLoading = showAshFall && !ashFallData && !ashFallError;

  const [focusedSpot, setFocusedSpot] = useState<Spot | null>(null);
  const [focusKey, setFocusKey] = useState(0);

  const isLoading = status === "streaming" || status === "submitted";

  const spots = useMemo(() => {
    const allSpots: Spot[] = [];
    for (const msg of messages) {
      if (msg.role === "assistant") {
        allSpots.push(...parseSpots(getTextContent(msg)));
      }
    }
    return allSpots;
  }, [messages]);

  useEffect(() => {
    // 新しいスポットがあればGoogle Places APIで詳細取得
    const newSpots = spots.filter((s) => !chatSpotDetails[s.name] && !requestedSpotNamesRef.current.has(s.name));
    if (newSpots.length > 0) {
      for (const s of newSpots) requestedSpotNamesRef.current.add(s.name);
      fetch("/api/spot-info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spots: newSpots }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.limited) setPlacesLimited(true);
          setChatSpotDetails((prev) => {
            const next = { ...prev };
            for (const s of data.spots) next[s.name] = s;
            return next;
          });
        })
        .catch(() => {});
    }
  }, [spots]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (!showAshFall) return;
    if (ashFallData) return;
    fetch("/api/ashfall")
      .then((r) => {
        if (!r.ok) throw new Error("データ取得失敗");
        return r.json();
      })
      .then((d) => setAshFallData(d))
      .catch((e) => setAshFallError(e.message));
  }, [showAshFall, ashFallData]);

  const displayedSpots = useMemo(() => {
    let list = routeSpots.filter((s) => enabledCategories.has(s.description as Category));
    if (filterHighRating) list = list.filter((s) => s.rating != null && s.rating >= 4.0);
    if (sortBy === "rating") {
      list = [...list].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    } else if (sortBy === "reviewCount") {
      list = [...list].sort((a, b) => (b.reviewCount ?? 0) - (a.reviewCount ?? 0));
    }
    return list;
  }, [routeSpots, enabledCategories, filterHighRating, sortBy]);

  // チャットのスポットにGoogle Places情報（写真・評価）をマージし、情報が取れたものだけに限定
  const enrichedChatSpots = useMemo(
    () =>
      spots
        .map((s) => chatSpotDetails[s.name] ?? s)
        .filter((s) => s.rating != null || s.photoUrl),
    [spots, chatSpotDetails]
  );

  // 経由地スロット追加
  const addWaypointSlot = () => {
    if (waypoints.length >= MAX_WAYPOINTS) return;
    setWaypoints((prev) => [...prev, { value: "", coord: null }]);
  };

  // スポットカードから経由地に追加（次の空きスロットへ、なければスロット作成）
  const addWaypointWithCoord = (value: string, coord: LatLng) => {
    setWaypoints((prev) => {
      const emptyIdx = prev.findIndex((w) => !w.coord);
      if (emptyIdx !== -1) {
        return prev.map((w, i) => (i === emptyIdx ? { value, coord } : w));
      }
      if (prev.length >= MAX_WAYPOINTS) return prev;
      return [...prev, { value, coord }];
    });
  };

  const addWaypointFromSpot = (spot: Spot) => {
    addWaypointWithCoord(spot.name, { lat: spot.lat, lng: spot.lng });
  };

  // 経路検索タブの入力例：A/Bを埋めるだけで、検索は実行しない（座標は検索時にジオコーディング）
  const applyExampleRoute = (a: string, b: string) => {
    setPointA(a);
    setCoordA(null);
    setPointB(b);
    setCoordB(null);
    setRouteError(null);
  };

  const showToast = (message: string, showRouteLink: boolean) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, showRouteLink });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  };

  // 地図のタップで選んだ地点を、出発地・目的地・経由地に設定する（座標を保持するので検索時のジオコーディングは不要）
  const handlePickPoint = (role: PickRole, point: LatLng) => {
    if (role === "start") {
      setPointA(MAP_PICK_LABEL);
      setCoordA(point);
    } else if (role === "goal") {
      setPointB(MAP_PICK_LABEL);
      setCoordB(point);
    } else {
      addWaypointWithCoord(MAP_PICK_LABEL, point);
    }
    const label = role === "start" ? "出発地" : role === "goal" ? "目的地" : "経由地";
    showToast(`${label}に設定しました`, isPhone);
  };

  const removeWaypoint = (index: number) => {
    setWaypoints((prev) => prev.filter((_, i) => i !== index));
  };

  const updateWaypointValue = (index: number, value: string) => {
    setWaypoints((prev) =>
      prev.map((w, i) => (i === index ? { value, coord: null } : w))
    );
  };

  const updateWaypointCoord = (index: number, value: string, coord: { lat: number; lng: number }) => {
    setWaypoints((prev) =>
      prev.map((w, i) => (i === index ? { value, coord } : w))
    );
  };

  const fetchSpotsForRoute = async (coordinates: [number, number][]) => {
    setIsSpotsLoading(true);
    try {
      const spotsRes = await fetch("/api/spots-along-route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates }),
      });
      if (spotsRes.ok) {
        const spotsData = await spotsRes.json();
        if (spotsData.limited) setPlacesLimited(true);
        setRouteSpots(
          spotsData.spots.map((s: { name: string; lat: number; lng: number; category: string; rating?: number; reviewCount?: number; photoUrl?: string }) => ({
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            description: s.category,
            rating: s.rating,
            reviewCount: s.reviewCount,
            photoUrl: s.photoUrl,
          }))
        );
      }
    } finally {
      setIsSpotsLoading(false);
    }
  };

  const handleSelectRoute = async (index: number) => {
    if (index === selectedRouteIndex) return;
    setSelectedRouteIndex(index);
    await fetchSpotsForRoute(allRoutes[index].coordinates);
  };

  // 地図タブに「まだ見ていない結果」があるか（スマホのバッジ用）
  const mapSignature = `${enrichedChatSpots.length}:${routeSpots.length}:${routeCoords ? 1 : 0}`;
  const hasMapResults = enrichedChatSpots.length > 0 || routeSpots.length > 0 || routeCoords !== null;
  const showMapBadge = isPhone && activeTab !== "map" && hasMapResults && seenMapSignature !== mapSignature;

  const openMapTab = (spot?: Spot) => {
    if (spot) {
      setFocusedSpot(spot);
      setFocusKey((k) => k + 1);
    }
    setSeenMapSignature(mapSignature);
    setSpMapOpen(true);
  };

  const selectTab = (tab: Tab) => {
    if (tab === "map") {
      openMapTab();
      return;
    }
    if (activeTab === "map") setSeenMapSignature(mapSignature);
    setMode(tab);
    setSpMapOpen(false);
  };

  const handleAshFallToggle = (checked: boolean) => {
    if (checked) setAshFallError(null);
    setShowAshFall(checked);
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;
    sendMessage({ text: input });
    setInput("");
  };

  const handleAskAI = () => {
    if (!routeInfo || !pointA || !pointB) return;
    const distKm = (routeInfo.distance / 1000).toFixed(1);
    const drivingMin = Math.ceil(routeInfo.durations.driving / 60);
    // 地図で選んだ地点は名前がないので、座標つきでAIに伝える
    const describePoint = (label: string, coord: LatLng | null) =>
      label === MAP_PICK_LABEL && coord ? `${label}（緯度${coord.lat.toFixed(4)}・経度${coord.lng.toFixed(4)}）` : label;
    const resolvedWaypoints = waypoints.filter((w) => w.coord);
    const waypointStr = resolvedWaypoints.length > 0
      ? `（経由: ${resolvedWaypoints.map((w) => describePoint(w.value, w.coord)).join(" → ")}）`
      : "";
    const spotLines = routeSpots
      .map((s) => {
        const ratingStr = s.rating != null
          ? ` ★${s.rating.toFixed(1)}（口コミ${s.reviewCount?.toLocaleString()}件）`
          : "";
        return `・${s.name}（${s.description}${ratingStr}）`;
      })
      .join("\n");
    const spareLabel = spareTime === "10" ? "約10分" : spareTime === "30" ? "約30分" : spareTime === "60" ? "約1時間" : "1時間以上";
    const spareAdvice = spareTime === "10" ? "テイクアウトやちょっとした景観スポットなど、さっと寄れる場所を中心に" : spareTime === "30" ? "カフェやお土産屋、小さな名所など、短時間で楽しめる場所を中心に" : spareTime === "60" ? "飲食店でのランチや庭園、博物館など、じっくり楽しめる場所を中心に" : "本格的な観光地や体験型施設、複数スポットの周遊も含めて幅広く";
    const prompt = `${describePoint(pointA, coordA)}から${describePoint(pointB, coordB)}まで${waypointStr}、余裕時間${spareLabel}でおすすめの寄り道を教えて！<!--ROUTE_CONTEXT${JSON.stringify({ distKm, drivingMin, spareLabel, spareAdvice, spotLines })}ROUTE_CONTEXT-->`;
    setMode("chat");
    setSpMapOpen(false);
    sendMessage({ text: prompt });
  };

  const handleRouteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pointA.trim() || !pointB.trim()) return;

    setRouteError(null);
    setIsRouteLoading(true);

    try {
      const resolvedA = coordA ?? await (async () => {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(pointA)}`);
        if (!res.ok) throw new Error(`地点A: ${await readErrorMessage(res)}`);
        return res.json();
      })();
      const resolvedB = coordB ?? await (async () => {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(pointB)}`);
        if (!res.ok) throw new Error(`地点B: ${await readErrorMessage(res)}`);
        return res.json();
      })();

      // 値が入力されている経由地を Geocoding（候補選択済みなら coord を流用）
      const resolvedWaypoints = await Promise.all(
        waypoints
          .filter((w) => w.value.trim())
          .map(async (w) => {
            if (w.coord) return { ...w.coord, name: w.value };
            const res = await fetch(`/api/geocode?q=${encodeURIComponent(w.value)}`);
            if (!res.ok) throw new Error(`経由地「${w.value}」: ${await readErrorMessage(res)}`);
            const data = await res.json();
            return { ...data, name: w.value };
          })
      );

      const waypointsParam = resolvedWaypoints.length > 0
        ? `&waypoints=${encodeURIComponent(JSON.stringify(resolvedWaypoints.map((w) => ({ lat: w.lat, lng: w.lng }))))}`
        : "";

      const routeRes = await fetch(
        `/api/route?latA=${resolvedA.lat}&lngA=${resolvedA.lng}&latB=${resolvedB.lat}&lngB=${resolvedB.lng}${waypointsParam}`
      );
      if (!routeRes.ok) throw new Error(await readErrorMessage(routeRes));
      const routeData = await routeRes.json();
      const routes: RouteData[] = routeData.routes;
      setAllRoutes(routes);
      setSelectedRouteIndex(0);

      // 最初のルートでスポット検索
      await fetchSpotsForRoute(routes[0].coordinates);
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : "エラーが発生しました");
    } finally {
      setIsRouteLoading(false);
    }
  };

  // マップに渡す経由地マーカー（coord が確定しているもののみ）
  const waypointMarkers = waypoints
    .filter((w) => w.coord)
    .map((w) => ({ lat: w.coord!.lat, lng: w.coord!.lng, name: w.value }));

  // 結果（チャットのピン・経路）が出るまでは定番スポットを地図に出す
  const showFeatured = enrichedChatSpots.length === 0 && routeSpots.length === 0 && routeCoords === null;

  const tabs: { id: Tab; label: string; icon: ReactNode }[] = [
    { id: "chat", label: "チャット", icon: <ChatIcon /> },
    { id: "route", label: "経路検索", icon: <SearchIcon /> },
    { id: "map", label: "地図", icon: <MapIcon /> },
  ];

  // 地図タブ（スマホ）への導線ボタン。結果のピンが出たときに表示する
  const showOnMapButton = (
    <button
      type="button"
      onClick={() => openMapTab()}
      className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
    >
      <MapPinIcon size={14} />
      地図で見る
    </button>
  );

  return (
    <div className="flex flex-col h-dvh bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 overflow-hidden">
      <header className="relative text-white flex-shrink-0 overflow-hidden">
        <img src="/header-bg.png" alt="" className="absolute inset-0 w-full h-full object-cover scale-105" />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-900/80 via-blue-900/70 to-indigo-900/60 backdrop-blur-[2px]" />
        <div className={`relative z-10 flex items-center ${isPhone ? "h-14 px-4" : "px-6 py-5"}`}>
          <div className="flex items-center gap-3">
            <div className={`bg-white/20 backdrop-blur-md rounded-xl flex items-center justify-center ${isPhone ? "w-9 h-9 text-lg" : "w-10 h-10 text-xl"}`} aria-hidden="true">🌋</div>
            <div>
              <h1 className={`font-extrabold tracking-tight ${isPhone ? "text-lg leading-tight" : "text-xl"}`}>かごしまAIガイド</h1>
              {!isPhone && <p className="text-[11px] text-white/60 tracking-widest uppercase">AI-Powered Travel Concierge</p>}
            </div>
          </div>
        </div>
      </header>

      <div className={`flex flex-1 min-h-0 overflow-hidden ${isPhone ? "flex-col" : ""}`}>

        {/* スマホ用タブバー（表示中のタブは activeTab と一致） */}
        {isPhone && (
          <div className="flex-shrink-0 flex bg-white border-b border-gray-200" role="tablist" aria-label="表示の切り替え">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => selectTab(t.id)}
                className={`relative flex-1 py-2.5 text-sm font-medium transition-colors flex items-center justify-center gap-1.5 ${
                  activeTab === t.id ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {t.icon}{t.label}
                {t.id === "map" && showMapBadge && (
                  <span className="absolute top-2 right-[22%] w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white" role="status" aria-label="地図に新しい結果があります" />
                )}
              </button>
            ))}
          </div>
        )}

        {/* Left/Top panel */}
        <div className={`flex flex-col min-h-0 ${
          !isPhone ? "w-1/2 border-r border-gray-200/50" : activeTab !== "map" ? "flex-1" : "hidden"
        } bg-white/70 backdrop-blur-xl`}>

          {/* Mode toggle - PC only */}
          {!isPhone &&
          <div className="flex-shrink-0 flex border-b border-gray-100 bg-white" role="tablist" aria-label="表示の切り替え">
            {tabs.filter((t) => t.id !== "map").map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={mode === t.id}
                onClick={() => selectTab(t.id)}
                className={`flex-1 py-3 text-sm font-semibold transition-all flex items-center justify-center gap-2 ${
                  mode === t.id
                    ? "text-blue-600 border-b-2 border-blue-600 bg-blue-50/50"
                    : "text-gray-400 hover:text-gray-600 hover:bg-gray-50"
                }`}
              >
                {t.icon}{t.label}
              </button>
            ))}
          </div>}

          {/* Chat mode */}
          {mode === "chat" && (
            <>
              <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                {messages.length === 0 && (
                  <div className="text-center mt-4 md:mt-10 px-3 pb-2">
                    <p className="text-4xl mb-3" aria-hidden="true">🌋</p>
                    <p className="text-lg md:text-xl font-bold text-gray-700 mb-1.5">鹿児島の観光をAIがご案内します</p>
                    <p className="text-sm text-gray-500 mb-4">行きたい場所や状況を伝えると、おすすめを地図つきで紹介します</p>
                    <p className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-xs text-gray-500 bg-blue-50/70 border border-blue-100 rounded-full px-3.5 py-1.5 mb-5">
                      <ChatIcon size={13} className="text-blue-500" />
                      <span>チャットで相談</span>
                      <span className="text-gray-300">／</span>
                      <RouteIcon size={13} className="text-blue-500" />
                      <button type="button" onClick={() => selectTab("route")} className="text-blue-600 font-semibold underline underline-offset-2 hover:text-blue-800">
                        経路沿いのスポットを探す
                      </button>
                    </p>
                    <p className="text-xs font-semibold text-gray-400 mb-2 text-left">こんなときに聞いてみる</p>
                    <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-2">
                      {SITUATION_CHIPS.map(({ text, Icon }) => (
                        <button
                          key={text}
                          type="button"
                          onClick={() => { sendMessage({ text }); }}
                          disabled={isLoading}
                          className="flex items-center gap-2.5 text-left text-sm text-gray-600 bg-white border border-gray-200 rounded-xl px-3.5 py-3 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                        >
                          <span className="shrink-0 w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                            <Icon size={17} />
                          </span>
                          <span className="leading-snug">{text}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {messages.map((msg) => {
                  const text = getTextContent(msg);
                  const parsedSpots = (msg.role === "assistant" ? parseSpots(text) : []).filter((spot) => {
                    const detail = chatSpotDetails[spot.name];
                    return detail && (detail.rating != null || detail.photoUrl);
                  });
                  return (
                    <div key={msg.id} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[85%] rounded-2xl px-5 py-3.5 whitespace-pre-wrap text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-500/20"
                          : "bg-white/90 backdrop-blur-sm text-gray-700 shadow-lg shadow-gray-200/50 border border-white/80"
                      }`}>
                        {msg.role === "assistant" ? <div className="prose-chat"><Markdown>{cleanText(text)}</Markdown></div> : cleanText(text)}
                        {parsedSpots.length > 0 && (
                          <div className="mt-3 grid gap-2">
                            {parsedSpots.slice(0, 6).map((spot, j) => (
                              <div
                                key={`${spot.name}-${j}`}
                                onClick={() => { if (isPhone) openMapTab(spot); else { setFocusedSpot(spot); setFocusKey((k) => k + 1); } }}
                                className={`rounded-xl border bg-white px-3 py-2 shadow-sm cursor-pointer hover:shadow-md transition-all ${focusedSpot?.name === spot.name && focusedSpot?.lat === spot.lat ? "border-blue-400 ring-2 ring-blue-200" : "border-gray-100"}`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-base shrink-0">{getSpotEmoji(spot)}</span>
                                      <span className="text-sm font-semibold text-gray-800 truncate">{spot.name}</span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-1.5">
                                      <span className="text-[11px] rounded-full bg-gray-100 text-gray-600 px-2 py-0.5">{getSpotCategory(spot)}</span>
                                      {spot.durationMinutes && (
                                        <span className="text-[11px] rounded-full bg-amber-50 text-amber-700 px-2 py-0.5">目安{spot.durationMinutes}分</span>
                                      )}
                                      {spot.tags?.slice(0, 4).map((tag) => (
                                        <span key={tag} className="text-[11px] rounded-full bg-blue-50 text-blue-700 px-2 py-0.5">{tag}</span>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {isPhone && msg.role === "assistant" && parsedSpots.length > 0 && showOnMapButton}
                        {msg.role === "assistant" && (() => {
                          const cleaned = cleanText(text);
                          const allAvailable = [
                            ...routeSpots.filter((s) => s.photoUrl),
                            ...Object.values(chatSpotDetails).filter((s) => s.photoUrl),
                          ];
                          const seen = new Set<string>();
                          const mentioned = allAvailable.filter((s) => {
                            if (seen.has(s.name) || !cleaned.includes(s.name)) return false;
                            seen.add(s.name);
                            return true;
                          });
                          if (mentioned.length === 0) return null;
                          return (
                            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                              {mentioned.map((s, j) => (
                                <div
                                  key={j}
                                  onClick={() => { if (isPhone) openMapTab(s); else { setFocusedSpot(s); setFocusKey((k) => k + 1); } }}
                                  className={`shrink-0 w-36 rounded-xl border overflow-hidden bg-white shadow-sm hover:shadow-md transition-all cursor-pointer ${focusedSpot?.name === s.name && focusedSpot?.lat === s.lat ? "border-blue-400 ring-2 ring-blue-200" : "border-gray-100"}`}
                                >
                                  <img src={s.photoUrl} alt={s.name} className="w-full h-24 object-cover" />
                                  <div className="px-2 py-1.5">
                                    <p className="text-xs font-semibold text-gray-700 truncate">{s.name}</p>
                                    {s.rating != null && (
                                      <p className="text-xs text-amber-600">★{s.rating.toFixed(1)} <span className="text-gray-400">({s.reviewCount?.toLocaleString()}件)</span></p>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
                {isLoading && messages[messages.length - 1]?.role !== "assistant" && (
                  <div className="flex justify-start">
                    <div className="bg-white rounded-2xl px-4 py-3 shadow-md border border-gray-100 text-sm text-gray-400 flex items-center gap-2">
                      <span className="flex gap-1">
                        <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                        <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                        <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                      </span>
                      考え中...
                    </div>
                  </div>
                )}
                {error && (
                  <div className="flex justify-start">
                    <div className="max-w-[85%] bg-red-50 rounded-2xl px-5 py-3.5 text-sm text-red-600 border border-red-100">
                      {CHAT_ERROR_TEXT}
                    </div>
                  </div>
                )}
                {placesLimited && (
                  <p className="text-center text-xs text-gray-400 px-4 py-1">{PLACES_LIMITED_TEXT}</p>
                )}
                <div ref={messagesEndRef} />
              </div>

              <form onSubmit={handleChatSubmit} className="flex-shrink-0 border-t border-gray-100/50 p-3 md:p-4 bg-white/50 backdrop-blur-xl">
                <div className="flex gap-2">
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={isPhone ? "例: 天文館のランチは？" : "鹿児島の観光について質問してください..."}
                    aria-label="質問を入力"
                    className="flex-1 min-w-0 rounded-full border border-gray-200 px-4 md:px-5 py-2.5 text-sm bg-gray-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent transition-all"
                    disabled={isLoading}
                  />
                  <button
                    type="submit"
                    disabled={isLoading || !input.trim()}
                    className={`${PRIMARY_BUTTON} shrink-0 rounded-full px-5 md:px-6 py-2.5 text-sm font-semibold`}
                  >
                    送信
                  </button>
                </div>
              </form>
            </>
          )}

          {/* Route mode */}
          {mode === "route" && (
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              <form onSubmit={handleRouteSubmit} className="space-y-0">

                {/* 地点A */}
                <div className="flex items-start gap-2">
                  <div className="flex flex-col items-center pt-7 shrink-0">
                    <div className="w-7 h-7 rounded-full bg-green-600 text-white text-xs font-bold flex items-center justify-center shadow">A</div>
                    <div className="w-0.5 h-4 bg-gray-300 mt-1" />
                  </div>
                  <div className="flex-1">
                    <LocationInput
                      label="現在地"
                      placeholder="例: 鹿児島中央駅"
                      value={pointA}
                      onChange={(v) => { setPointA(v); setCoordA(null); }}
                      onSelect={(s) => { setPointA(s.display_name.split(",")[0].trim()); setCoordA(s); }}
                      suppressSuggestions={coordA !== null && pointA === MAP_PICK_LABEL}
                    />
                  </div>
                </div>

                {/* 経由地 */}
                {waypoints.map((wp, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <div className="flex flex-col items-center pt-7 shrink-0">
                      <div className="w-7 h-7 rounded-full bg-violet-600 text-white text-xs font-bold flex items-center justify-center shadow">{i + 1}</div>
                      <div className="w-0.5 h-4 bg-gray-300 mt-1" />
                    </div>
                    <div className="flex-1">
                      <LocationInput
                        label={`経由地 ${i + 1}`}
                        placeholder="スポット名や住所を入力"
                        value={wp.value}
                        onChange={(v) => updateWaypointValue(i, v)}
                        onSelect={(s) => updateWaypointCoord(i, s.display_name.split(",")[0].trim(), s)}
                        suppressSuggestions={wp.coord !== null && wp.value === MAP_PICK_LABEL}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeWaypoint(i)}
                      className="mt-7 text-gray-300 hover:text-red-400 transition-colors text-xl leading-none px-1 shrink-0"
                      aria-label={`経由地${i + 1}を削除`}
                    >
                      ×
                    </button>
                  </div>
                ))}

                {/* 経由地追加ボタン */}
                {waypoints.length < MAX_WAYPOINTS && (
                  <div className="flex items-start gap-2">
                    <div className="flex flex-col items-center shrink-0" style={{ paddingTop: "2px" }}>
                      <div className="w-0.5 h-3 bg-gray-300" />
                    </div>
                    <button
                      type="button"
                      onClick={addWaypointSlot}
                      className="ml-9 text-xs text-blue-500 hover:text-blue-700 flex items-center gap-1 py-1 transition-colors"
                    >
                      <span className="text-base leading-none">＋</span> 経由地を追加
                      <span className="text-gray-300 ml-1">（あと{MAX_WAYPOINTS - waypoints.length}件）</span>
                    </button>
                  </div>
                )}

                {/* 地点B */}
                <div className="flex items-start gap-2 mt-1">
                  <div className="flex flex-col items-center pt-7 shrink-0">
                    <div className="w-7 h-7 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center shadow">B</div>
                  </div>
                  <div className="flex-1">
                    <LocationInput
                      label="目的地"
                      placeholder="例: 仙巌園"
                      value={pointB}
                      onChange={(v) => { setPointB(v); setCoordB(null); }}
                      onSelect={(s) => { setPointB(s.display_name.split(",")[0].trim()); setCoordB(s); }}
                      suppressSuggestions={coordB !== null && pointB === MAP_PICK_LABEL}
                    />
                  </div>
                </div>

                <p className="mt-2 flex items-start gap-1.5 text-xs text-gray-500">
                  <MapPinIcon size={14} className="mt-px shrink-0 text-blue-500" />
                  地図をタップして出発地・目的地を選ぶこともできます
                </p>

                <div className="pt-3 space-y-2">
                  <button
                    type="submit"
                    disabled={!pointA.trim() || !pointB.trim() || isRouteLoading}
                    className={`${PRIMARY_BUTTON} w-full rounded-xl px-4 py-3 text-sm font-semibold flex items-center justify-center gap-2`}
                  >
                    <SearchIcon size={16} />
                    {isRouteLoading ? "検索中..." : "経路を検索"}
                  </button>
                  {routeError && <p className="text-red-500 text-sm">{routeError}</p>}
                </div>
              </form>

              {routeInfo && (
                <>
                  {allRoutes.length > 1 && (
                    <div className="flex gap-2 mb-2">
                      {allRoutes.map((r, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => handleSelectRoute(i)}
                          className={`flex-1 text-xs px-2 py-2 rounded-lg border transition-colors ${
                            i === selectedRouteIndex
                              ? "bg-blue-600 text-white border-blue-600"
                              : "bg-white text-gray-600 border-gray-200 hover:border-blue-300"
                          }`}
                        >
                          ルート{i + 1}: {(r.distance / 1000).toFixed(1)}km・{Math.ceil(r.durations.driving / 60)}分
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl p-4 text-sm text-blue-800 space-y-1.5 border border-blue-100/50 shadow-sm">
                    <p className="font-medium">距離: {(routeInfo.distance / 1000).toFixed(1)} km</p>
                    <p>🚗 車: 約 {Math.ceil(routeInfo.durations.driving / 60)} 分</p>
                    <p>🚲 自転車: 約 {Math.ceil(routeInfo.durations.cycling / 60)} 分</p>
                    <p>🚶 徒歩: 約 {Math.ceil(routeInfo.durations.foot / 60)} 分</p>
                    {isPhone && (
                      <button
                        type="button"
                        onClick={() => openMapTab()}
                        className="mt-3! w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-white border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 transition-colors"
                      >
                        <MapPinIcon size={15} />
                        地図で見る
                      </button>
                    )}
                  </div>
                  {isSpotsLoading && (
                    <div className="text-center text-sm text-gray-400 py-2">スポットを検索中...</div>
                  )}
                  {placesLimited && (
                    <p className="text-center text-xs text-gray-400 py-1">{PLACES_LIMITED_TEXT}</p>
                  )}

                  {routeSpots.length > 0 && (
                    <div>
                      <p className="text-sm font-medium text-gray-700 mb-2">
                        表示するスポット
                        <span className="ml-2 text-gray-400 font-normal">
                          ({displayedSpots.length}/{routeSpots.length}件)
                        </span>
                      </p>

                      <div className="flex flex-wrap gap-2">
                        {CATEGORIES.filter((cat) => routeSpots.some((s) => s.description === cat)).map((cat) => (
                          <label key={cat} className="flex items-center gap-1.5 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={enabledCategories.has(cat)}
                              onChange={(e) => {
                                setEnabledCategories((prev) => {
                                  const next = new Set(prev);
                                  e.target.checked ? next.add(cat) : next.delete(cat);
                                  return next;
                                });
                              }}
                              className="accent-blue-600"
                            />
                            <span className="text-sm text-gray-700">{CATEGORY_EMOJI[cat]} {cat}</span>
                          </label>
                        ))}
                      </div>

                      <div className="mt-3 space-y-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs text-gray-500 shrink-0">並び替え:</span>
                          {(["none", "rating", "reviewCount"] as SortBy[]).map((s) => (
                            <button
                              key={s}
                              onClick={() => setSortBy(s)}
                              className={`text-xs px-2 py-0.5 rounded-full border transition-colors ${
                                sortBy === s
                                  ? "bg-blue-600 text-white border-blue-600"
                                  : "text-gray-600 border-gray-300 hover:border-blue-400"
                              }`}
                            >
                              {s === "none" ? "デフォルト" : s === "rating" ? "評価順" : "口コミ数順"}
                            </button>
                          ))}
                        </div>
                        <label className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={filterHighRating}
                            onChange={(e) => setFilterHighRating(e.target.checked)}
                            className="accent-blue-600"
                          />
                          <span className="text-xs text-gray-700">★4.0以上のみ表示</span>
                        </label>
                      </div>

                      <div className="mt-3 space-y-2">
                        <label className="block text-sm font-medium text-gray-700">
                          ⏱ 寄り道に使える余裕時間
                        </label>
                        <select
                          value={spareTime}
                          onChange={(e) => setSpareTime(e.target.value)}
                          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="10">約10分（さっと寄れる場所）</option>
                          <option value="30">約30分（カフェ・お土産屋など）</option>
                          <option value="60">約1時間（ランチ・観光地など）</option>
                          <option value="over60">1時間以上（じっくり観光）</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={handleAskAI}
                        className="mt-3 w-full bg-gradient-to-r from-orange-500 to-amber-500 text-white rounded-xl px-4 py-3 text-sm font-semibold hover:from-orange-600 hover:to-amber-600 shadow-md hover:shadow-lg transition-all hover:scale-[1.01]"
                      >
                        ✨ AIにこの経路のおすすめを聞く
                      </button>

                      {/* スポット一覧 */}
                      <div className="mt-3 space-y-2">
                        {displayedSpots.map((spot, i) => {
                          const alreadyAdded = waypoints.some((w) => w.coord?.lat === spot.lat && w.coord?.lng === spot.lng);
                          const atLimit = waypoints.length >= MAX_WAYPOINTS && !waypoints.some((w) => !w.coord);
                          return (
                            <div key={`${spot.name}-${i}`} onClick={() => { if (isPhone) openMapTab(spot); else { setFocusedSpot(spot); setFocusKey((k) => k + 1); } }} className={`bg-white rounded-xl border shadow-sm hover:shadow-md flex overflow-hidden transition-all cursor-pointer ${focusedSpot?.name === spot.name && focusedSpot?.lat === spot.lat ? "border-blue-400 ring-2 ring-blue-200" : "border-gray-100 hover:border-gray-200"}`}>
                              {spot.photoUrl && (
                                <img src={spot.photoUrl} alt={spot.name} className="w-20 h-20 object-cover shrink-0" />
                              )}
                              <div className="flex-1 px-3 py-2 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="text-base shrink-0">
                                      {CATEGORY_EMOJI[spot.description as Category] ?? "📍"}
                                    </span>
                                    <span className="text-sm font-medium text-gray-800 truncate">{spot.name}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); addWaypointFromSpot(spot); }}
                                    disabled={alreadyAdded || atLimit}
                                    className={`shrink-0 text-xs px-2 py-0.5 rounded-full border transition-colors ${
                                      alreadyAdded
                                        ? "bg-violet-50 text-violet-600 border-violet-300 cursor-default"
                                        : atLimit
                                        ? "text-gray-300 border-gray-200 cursor-not-allowed"
                                        : "text-violet-600 border-violet-300 hover:bg-violet-50"
                                    }`}
                                  >
                                    {alreadyAdded ? "✓ 経由済み" : "＋ 経由"}
                                  </button>
                                </div>
                                <div className="mt-0.5 flex items-center gap-2">
                                  <span className="text-xs text-gray-400">{spot.description}</span>
                                  {spot.rating != null ? (
                                    <span className="text-xs text-amber-600">
                                      {renderStars(spot.rating)} {spot.rating.toFixed(1)}
                                      <span className="text-gray-400 ml-1">({spot.reviewCount?.toLocaleString()}件)</span>
                                    </span>
                                  ) : (
                                    <span className="text-xs text-gray-300">評価なし</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {!routeInfo && !isRouteLoading && (
                <div className="pt-4 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-gray-400 mb-2">例から試す（入力欄に入ります）</p>
                    <div className="flex flex-col gap-2">
                      {EXAMPLE_ROUTES.map((ex) => (
                        <button
                          key={`${ex.a}-${ex.b}`}
                          type="button"
                          onClick={() => applyExampleRoute(ex.a, ex.b)}
                          className="flex items-center gap-2 text-left text-sm text-gray-600 bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                        >
                          <RouteIcon size={16} className="shrink-0 text-blue-500" />
                          <span>{ex.a}</span>
                          <ArrowRightIcon size={14} className="shrink-0 text-gray-400" />
                          <span>{ex.b}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 leading-relaxed bg-blue-50/70 border border-blue-100 rounded-xl px-3.5 py-2.5">
                    出発地と目的地を入れると、経路沿いのスポットを探せます。気になる場所は
                    <button type="button" onClick={() => selectTab("chat")} className="text-blue-600 font-semibold underline underline-offset-2 hover:text-blue-800 mx-0.5">チャットで相談</button>
                    もできます。
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Map */}
        <div className={`relative isolate min-h-0 ${!isPhone ? "w-1/2" : activeTab === "map" ? "flex-1 w-full" : "hidden"}`}>
          <Map
            spots={mode === "route" ? displayedSpots : enrichedChatSpots}
            route={routeCoords}
            altRoutes={mode === "route" && allRoutes.length > 1 ? allRoutes
              .filter((_, i) => i !== selectedRouteIndex)
              .map((r) => ({ coordinates: r.coordinates, label: `${Math.ceil(r.durations.driving / 60)}分` }))
              : null}
            selectedRouteLabel={routeInfo ? `${Math.ceil(routeInfo.durations.driving / 60)}分` : undefined}
            onSelectRoute={(i) => {
              const others = allRoutes.map((_, j) => j).filter((j) => j !== selectedRouteIndex);
              handleSelectRoute(others[i]);
            }}
            start={coordA}
            goal={coordB}
            waypointMarkers={mode === "route" ? waypointMarkers : undefined}
            ashFall={showAshFall ? ashFallData : null}
            focusedSpot={focusedSpot}
            focusKey={focusKey}
            featuredSpots={showFeatured ? FEATURED_SPOTS : undefined}
            onPickPoint={mode === "route" ? handlePickPoint : undefined}
            canAddWaypoint={waypoints.length < MAX_WAYPOINTS || waypoints.some((w) => !w.coord)}
          />

          {/* 降灰シミュレーション（地図上のコントロール） */}
          <label
            title="桜島の降灰予測（風向き）を地図に表示します"
            className="absolute top-3 right-3 z-[1000] flex items-start gap-2 max-w-[210px] cursor-pointer select-none rounded-xl border border-gray-200 bg-white/95 px-3 py-2 shadow-md backdrop-blur-sm"
          >
            <input
              type="checkbox"
              checked={showAshFall}
              onChange={(e) => handleAshFallToggle(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-red-500"
            />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-gray-700">🌋 降灰シミュレーション</span>
              <span className="block text-[11px] leading-snug text-gray-500">桜島の降灰予測（風向き）を地図に表示</span>
              {ashFallLoading && <span className="block text-[11px] text-gray-400">取得中...</span>}
              {ashFallData && showAshFall && (
                <span className="block text-[11px] text-gray-400">
                  風速 {ashFallData.windSpeed.toFixed(1)}m/s・{ashFallData.windDirection}°
                </span>
              )}
              {ashFallError && <span className="block text-[11px] text-red-500">{ashFallError}</span>}
            </span>
          </label>

          {showFeatured && (
            <div className="pointer-events-none absolute bottom-7 left-3 z-[1000] flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[11px] text-gray-600 shadow">
              <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-indigo-500 bg-white" aria-hidden="true" />
              鹿児島の定番スポット
            </div>
          )}

          {toast && (
            <div role="status" className="absolute bottom-14 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-3 rounded-full bg-gray-900/90 px-4 py-2 text-sm text-white shadow-lg">
              <span>{toast.message}</span>
              {toast.showRouteLink && (
                <button type="button" onClick={() => selectTab("route")} className="font-semibold text-blue-200 underline underline-offset-2">
                  経路検索へ
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
