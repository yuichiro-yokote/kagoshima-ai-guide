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
  ChatIcon, SearchIcon, MapPinIcon, RouteIcon, SwapIcon, LocateIcon, StopIcon, SendIcon, NewChatIcon, CloseIcon,
} from "@/components/Icons";
import { SpotCard, SpotListItem, GoogleMapsAttribution, hasGoogleContent } from "@/components/SpotCard";
import { RouteTable } from "@/components/RouteTable";
import { HomePanel } from "@/components/HomePanel";
import { BottomSheet, SHEET_HEIGHT, type SheetSize } from "@/components/BottomSheet";
import { PRIMARY_BUTTON, INPUT, FOCUS_RING, HEADER_IMAGE, LOADING_TEXT, PILL, PILL_ON, CARD_BUTTON } from "@/components/ui";

const Map = dynamicImport(() => import("@/components/Map"), { ssr: false });

type Mode = "chat" | "route";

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

const CURRENT_LOCATION_LABEL = "現在地";

// 回答のあとに出す、続きの質問。すでに聞いたものは出さない
const FOLLOW_UPS: { label: string; asked: RegExp }[] = [
  { label: "ほかにはありますか？", asked: /^ほかには/ },
  { label: "近くで食事するなら？", asked: /食事|ごはん|ランチ|お店|食べ/ },
  { label: "もっと近い場所は？", asked: /もっと近/ },
  { label: "雨でも行ける場所は？", asked: /雨/ },
  { label: "車なしで行ける場所は？", asked: /車なし/ },
  { label: "子どもと一緒ならどこがいい？", asked: /子ども|家族/ },
];
const MAX_FOLLOW_UPS = 4;

const SPARE_TIMES = [
  { value: "10", label: "10分" },
  { value: "30", label: "30分" },
  { value: "60", label: "1時間" },
  { value: "over60", label: "1時間以上" },
];

const CATEGORIES = ["観光", "展望", "飲食", "買い物", "トイレ", "駐車場", "その他"] as const;
type Category = typeof CATEGORIES[number];
const DEFAULT_CATEGORIES: Category[] = ["観光", "展望", "飲食", "買い物"];

type SortBy = "none" | "rating" | "reviewCount";
type Waypoint = { value: string; coord: { lat: number; lng: number } | null };

const NO_SPOTS: Spot[] = [];
const MAX_WAYPOINTS = 3;
const MAX_CHAT_SPOT_ROWS = 6;

const CHAT_ERROR_TEXT = "AIチャットが混み合っているか、利用上限に達しています。時間をおいて、もう一度お試しください。";
const PLACES_LIMITED_TEXT = "Googleの評価と写真は、本日の取得上限に達したため表示していません。";

const ASHFALL_ERROR_TEXT = "降灰データを取得できませんでした。時間をおいて、もう一度お試しください。";
const ROUTE_FALLBACK_ERROR = "経路を検索できませんでした。時間をおいて、もう一度お試しください。";
const SPOTS_ERROR_TEXT = "スポットを取得できませんでした。時間をおいて、もう一度検索してください。";

// 画面にそのまま出してよいエラー（それ以外の例外は一般的な文言に置き換える）
class UserFacingError extends Error {}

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
    // 書いている途中の目印（「<!--SPO」など）を一瞬でも見せない
    .replace(/<(!(-(-[A-Z_]*)?)?)?$/, "")
    .trim();
}

function getSpotCategory(spot: Spot): string {
  return spot.category ?? (CATEGORIES.includes(spot.description as Category) ? spot.description : "観光");
}

export default function Home() {
  const { messages, sendMessage, setMessages, stop, status, error } = useChat();
  const [input, setInput] = useState("");
  const [chatSpotDetails, setChatSpotDetails] = useState<Record<string, Spot>>({});
  // 評価・写真の取得を一度依頼したスポット名（同じスポットで何度もPlacesを呼ばないため）
  const requestedSpotNamesRef = useRef<Set<string>>(new Set());
  const [failedSpotNames, setFailedSpotNames] = useState<Set<string>>(new Set());
  const [placesLimited, setPlacesLimited] = useState(false);
  const routeResultRef = useRef<HTMLDivElement>(null);
  const lastQuestionRef = useRef<HTMLDivElement>(null);

  // 左パネルの表示（チャット/経路検索）。PC・スマホ共通の唯一の状態
  const [mode, setMode] = useState<Mode>("chat");
  const isPhone = useSyncExternalStore(subscribePhoneLayout, getPhoneLayout, getServerPhoneLayout);
  // スマホのみ：地図の上に重ねた引き出しの大きさ
  const [sheet, setSheet] = useState<SheetSize>("half");
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pointA, setPointA] = useState("");
  const [pointB, setPointB] = useState("");
  const [coordA, setCoordA] = useState<LatLng | null>(null);
  const [coordB, setCoordB] = useState<LatLng | null>(null);
  // 検索中に入力欄が書き換えられたかを確かめるための、最新の入力値
  const pointsRef = useRef({ a: "", b: "" });
  useEffect(() => {
    pointsRef.current = { a: pointA, b: pointB };
  }, [pointA, pointB]);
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
  const [spotsError, setSpotsError] = useState(false);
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

  // AIが回答を返さずに終わったとき（空の返答）も、何も出ないままにしない
  const lastMessage = messages[messages.length - 1];
  const emptyReply = status === "ready" && lastMessage?.role === "assistant" && !cleanText(getTextContent(lastMessage));

  const spots = useMemo(
    () => messages.flatMap((msg) => (msg.role === "assistant" ? parseSpots(getTextContent(msg)) : [])),
    [messages]
  );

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
        .catch(() => setFailedSpotNames((prev) => new Set([...prev, ...newSpots.map((s) => s.name)])));
    }
  }, [spots]);

  // 経路が見つかったら、結果が見える位置まで送る
  useEffect(() => {
    if (allRoutes.length > 0) routeResultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [allRoutes]);

  // 質問を送ったら、その質問が上に来るようにする（回答は上から読めるよう、書いている間は動かさない）
  const questionCount = messages.filter((m) => m.role === "user").length;
  useEffect(() => {
    if (questionCount > 0) lastQuestionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [questionCount]);

  useEffect(() => {
    if (!showAshFall) return;
    if (ashFallData) return;
    fetch("/api/ashfall")
      .then((r) => {
        if (!r.ok) throw new Error(ASHFALL_ERROR_TEXT);
        return r.json();
      })
      .then((d) => setAshFallData(d))
      .catch(() => setAshFallError(ASHFALL_ERROR_TEXT));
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

  // 1つの回答で紹介したスポット。評価・写真・住所を足し、実在を確かめられなかったものは外す（同名は1件）
  const getChatSpotCards = (text: string): { spot: Spot; loading: boolean }[] => {
    const cards: { spot: Spot; loading: boolean }[] = [];
    const seen = new Set<string>();
    for (const spot of parseSpots(text)) {
      if (seen.has(spot.name)) continue;
      seen.add(spot.name);
      const detail = chatSpotDetails[spot.name];
      if (!detail) {
        if (!failedSpotNames.has(spot.name)) cards.push({ spot, loading: true });
        continue;
      }
      if (!detail.known && detail.rating == null && !detail.photoUrl) continue;
      cards.push({ spot: { ...spot, ...detail, description: spot.description, category: spot.category }, loading: false });
    }
    return cards.slice(0, MAX_CHAT_SPOT_ROWS);
  };

  // 地図に出すのは、いちばん新しい回答のスポット。番号はカードと同じ並び
  const lastAnswerText = [...messages].reverse().find((m) => m.role === "assistant" && parseSpots(getTextContent(m)).length > 0);
  const chatSpotsOnMap = lastAnswerText
    ? getChatSpotCards(getTextContent(lastAnswerText)).filter((c) => !c.loading).map((c) => c.spot)
    : NO_SPOTS;

  // 地図でスポットを開く。スマホは地図が見える大きさまで引き出しを下げる
  const selectSpotOnMap = (spot: Spot) => {
    if (isPhone && sheet === "full") setSheet("half");
    setFocusedSpot(spot);
    setFocusKey((k) => k + 1);
  };

  const ask = (text: string) => {
    if (isLoading) return;
    setMode("chat");
    if (isPhone) setSheet("full");
    setFocusedSpot(null);
    sendMessage({ text });
  };

  const startNewChat = () => {
    stop();
    setMessages([]);
    setInput("");
    setFocusedSpot(null);
  };

  // カードの「ここへ行く」。目的地に入れて経路検索を開く
  const setAsGoal = (spot: Spot) => {
    setPointB(spot.name);
    setCoordB({ lat: spot.lat, lng: spot.lng });
    setMode("route");
    if (isPhone) setSheet("half");
    showToast(`目的地を${spot.name}にしました`);
  };

  const swapPoints = () => {
    setPointA(pointB);
    setCoordA(coordB);
    setPointB(pointA);
    setCoordB(coordA);
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setRouteError("このブラウザでは現在地を取得できません。");
      return;
    }
    setIsLocating(true);
    setRouteError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPointA(CURRENT_LOCATION_LABEL);
        setCoordA({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setIsLocating(false);
      },
      () => {
        setRouteError("現在地を取得できませんでした。ブラウザの位置情報の設定をご確認ください。");
        setIsLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  };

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

  const showToast = (message: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(message);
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
    showToast(`${label}に設定しました`);
    if (isPhone && sheet === "peek") setSheet("half");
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
    setSpotsError(false);
    try {
      const spotsRes = await fetch("/api/spots-along-route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coordinates }),
      });
      if (spotsRes.ok) {
        const spotsData = await spotsRes.json();
        if (spotsData.limited) setPlacesLimited(true);
        const found: Spot[] = spotsData.spots.map((s: { name: string; lat: number; lng: number; category: string; detail?: string; minutes?: number; tags?: string[]; rating?: number; reviewCount?: number; photoUrl?: string; photoAttribution?: Spot["photoAttribution"] }) => ({
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            description: s.category,
            detail: s.detail,
            durationMinutes: s.minutes,
            tags: s.tags,
            known: true,
            rating: s.rating,
            reviewCount: s.reviewCount,
            photoUrl: s.photoUrl,
            photoAttribution: s.photoAttribution,
          }));
        setRouteSpots(found);
        // 同じ場所をチャットで紹介したときも、ここで取った座標・評価・写真を使う（Placesを呼び直さない）
        setChatSpotDetails((prev) => ({ ...prev, ...Object.fromEntries(found.map((s) => [s.name, s])) }));
      } else {
        setRouteSpots([]);
        setSpotsError(true);
      }
    } catch {
      setRouteSpots([]);
      setSpotsError(true);
    } finally {
      setIsSpotsLoading(false);
    }
  };

  const handleSelectRoute = async (index: number) => {
    if (index === selectedRouteIndex) return;
    setSelectedRouteIndex(index);
    await fetchSpotsForRoute(allRoutes[index].coordinates);
  };

  const selectMode = (next: Mode) => {
    setMode(next);
    if (isPhone && sheet === "peek") setSheet("half");
  };

  const handleAshFallToggle = (checked: boolean) => {
    if (checked) setAshFallError(null);
    setShowAshFall(checked);
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;
    ask(input);
    setInput("");
  };

  const handleAskAI = () => {
    if (!routeInfo || !pointA || !pointB) return;
    const distKm = (routeInfo.distance / 1000).toFixed(1);
    const drivingMin = Math.ceil(routeInfo.durations.driving / 60);
    // 地図で選んだ地点は名前がないので、座標つきでAIに伝える
    const describePoint = (label: string, coord: LatLng | null) =>
      (label === MAP_PICK_LABEL || label === CURRENT_LOCATION_LABEL) && coord ? `${label}（緯度${coord.lat.toFixed(4)}・経度${coord.lng.toFixed(4)}）` : label;
    const resolvedWaypoints = waypoints.filter((w) => w.coord);
    const waypointStr = resolvedWaypoints.length > 0
      ? `（経由: ${resolvedWaypoints.map((w) => describePoint(w.value, w.coord)).join("、")}）`
      : "";
    const spotLines = routeSpots
      .map((s) => {
        const ratingStr = s.rating != null
          ? ` ★${s.rating.toFixed(1)}（${s.reviewCount?.toLocaleString()}件）`
          : "";
        const stay = s.durationMinutes ? `・滞在の目安${s.durationMinutes}分` : "";
        return `・${s.name}（${s.description}${stay}${ratingStr}） (${s.lat}, ${s.lng})`;
      })
      .join("\n");
    const spareLabel = spareTime === "10" ? "約10分" : spareTime === "30" ? "約30分" : spareTime === "60" ? "約1時間" : "1時間以上";
    const spareAdvice = spareTime === "10" ? "テイクアウトやちょっとした景観スポットなど、さっと寄れる場所を中心に" : spareTime === "30" ? "カフェやお土産屋、小さな名所など、短時間で楽しめる場所を中心に" : spareTime === "60" ? "飲食店でのランチや庭園、博物館など、じっくり楽しめる場所を中心に" : "本格的な観光地や体験型施設、複数スポットの周遊も含めて幅広く";
    const prompt = `${describePoint(pointA, coordA)}から${describePoint(pointB, coordB)}まで${waypointStr}の経路で、寄り道に使える時間は${spareLabel}です。経路沿いのおすすめのスポットを教えてください。<!--ROUTE_CONTEXT${JSON.stringify({ distKm, drivingMin, spareLabel, spareAdvice, spotLines })}ROUTE_CONTEXT-->`;
    ask(prompt);
  };

  const handleRouteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pointA.trim() || !pointB.trim()) return;

    setRouteError(null);
    setIsRouteLoading(true);

    try {
      const resolvedA = coordA ?? await (async () => {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(pointA)}`);
        if (!res.ok) throw new UserFacingError(`出発地: ${await readErrorMessage(res)}`);
        return res.json();
      })();
      const resolvedB = coordB ?? await (async () => {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(pointB)}`);
        if (!res.ok) throw new UserFacingError(`目的地: ${await readErrorMessage(res)}`);
        return res.json();
      })();

      // 値が入力されている経由地を Geocoding（候補選択済みなら coord を流用）
      const resolvedWaypoints = await Promise.all(
        waypoints
          .filter((w) => w.value.trim())
          .map(async (w) => {
            if (w.coord) return { ...w.coord, name: w.value };
            const res = await fetch(`/api/geocode?q=${encodeURIComponent(w.value)}`);
            if (!res.ok) throw new UserFacingError(`経由地「${w.value}」: ${await readErrorMessage(res)}`);
            const data = await res.json();
            return { ...data, name: w.value };
          })
      );

      // 調べた座標を状態に戻し、文字で入力した地点も地図に目印を出す（検索中に書き換えられた欄は触らない）
      if (pointsRef.current.a === pointA) setCoordA({ lat: resolvedA.lat, lng: resolvedA.lng });
      if (pointsRef.current.b === pointB) setCoordB({ lat: resolvedB.lat, lng: resolvedB.lng });
      setWaypoints((prev) =>
        prev.map((w) => {
          if (w.coord) return w;
          const hit = resolvedWaypoints.find((r) => r.name === w.value);
          return hit ? { ...w, coord: { lat: hit.lat, lng: hit.lng } } : w;
        })
      );

      const waypointsParam = resolvedWaypoints.length > 0
        ? `&waypoints=${encodeURIComponent(JSON.stringify(resolvedWaypoints.map((w) => ({ lat: w.lat, lng: w.lng }))))}`
        : "";

      const routeRes = await fetch(
        `/api/route?latA=${resolvedA.lat}&lngA=${resolvedA.lng}&latB=${resolvedB.lat}&lngB=${resolvedB.lng}${waypointsParam}`
      );
      if (!routeRes.ok) throw new UserFacingError(await readErrorMessage(routeRes));
      const routeData = await routeRes.json();
      const routes: RouteData[] = routeData.routes;
      setAllRoutes(routes);
      setSelectedRouteIndex(0);
      if (isPhone) setSheet("half");

      // 最初の経路でスポット検索
      await fetchSpotsForRoute(routes[0].coordinates);
    } catch (err) {
      setRouteError(err instanceof UserFacingError ? err.message : ROUTE_FALLBACK_ERROR);
    } finally {
      setIsRouteLoading(false);
    }
  };

  // マップに渡す経由地マーカー（coord が確定しているもののみ）
  const waypointMarkers = waypoints
    .filter((w) => w.coord)
    .map((w) => ({ lat: w.coord!.lat, lng: w.coord!.lng, name: w.value }));

  // 結果（チャットのピン・経路）が出るまでは定番スポットを地図に出す
  const showFeatured = (mode === "chat" ? chatSpotsOnMap.length === 0 : routeSpots.length === 0) && routeCoords === null;

  const tabs: { id: Mode; label: string; icon: ReactNode }[] = [
    { id: "chat", label: "AIに相談", icon: <ChatIcon /> },
    { id: "route", label: "経路から探す", icon: <RouteIcon /> },
  ];

  const askedText = messages.filter((m) => m.role === "user").map((m) => cleanText(getTextContent(m)));
  const followUps = FOLLOW_UPS.filter((f) => !askedText.some((q) => f.asked.test(q))).slice(0, MAX_FOLLOW_UPS);
  const showFollowUps = status === "ready" && lastMessage?.role === "assistant" && !emptyReply;
  const lastUserId = [...messages].reverse().find((m) => m.role === "user")?.id;

  const modeTabs = (
    <div className="flex shrink-0 border-b border-line bg-surface" role="tablist" aria-label="表示の切り替え">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={mode === t.id}
          onClick={() => selectMode(t.id)}
          className={`-mb-px flex h-12 flex-1 items-center justify-center gap-2 border-b-2 text-sm font-bold transition-colors ${FOCUS_RING} ${
            mode === t.id ? "border-primary text-primary" : "border-transparent text-ink-sub hover:text-ink"
          }`}
        >
          {t.icon}{t.label}
        </button>
      ))}
    </div>
  );

  const chatPanel = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
        {messages.length === 0 && (
          <HomePanel featured={FEATURED_SPOTS} onAsk={ask} onSelectSpot={selectSpotOnMap} onOpenRoute={() => selectMode("route")} />
        )}
        <div className="space-y-5">
          {messages.map((msg) => {
            const text = getTextContent(msg);
            if (msg.role === "user") {
              return (
                <div key={msg.id} ref={msg.id === lastUserId ? lastQuestionRef : undefined} className="flex scroll-mt-4 justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-panel bg-primary-tint px-4 py-2.5 text-[15px] text-ink">
                    {cleanText(text)}
                  </div>
                </div>
              );
            }
            const cards = getChatSpotCards(text);
            const isLatest = msg.id === lastAnswerText?.id;
            return (
              <div key={msg.id} className="min-w-0 text-[15px] text-ink">
                <div className="prose-chat"><Markdown>{cleanText(text)}</Markdown></div>
                {cards.length > 0 && (
                  <div className="mt-4">
                    <ul className="card-rail -mx-4 scroll-px-4 px-4 pb-1" aria-label="紹介したスポット">
                      {cards.map(({ spot, loading }, i) => (
                        <SpotCard
                          key={spot.name}
                          spot={spot}
                          number={isLatest ? i + 1 : undefined}
                          category={getSpotCategory(spot)}
                          selected={focusedSpot?.name === spot.name}
                          loading={loading}
                          onSelect={() => selectSpotOnMap(spot)}
                          onHover={(on) => setHoveredName(on ? spot.name : null)}
                          action={
                            <button type="button" onClick={() => setAsGoal(spot)} className={CARD_BUTTON}>
                              <RouteIcon />ここへ行く
                            </button>
                          }
                        />
                      ))}
                    </ul>
                    <div className="mt-1.5 flex items-center justify-between gap-3">
                      {isPhone && isLatest ? (
                        <button type="button" onClick={() => setSheet("half")} className={CARD_BUTTON}><MapPinIcon />地図で見る</button>
                      ) : <span />}
                      {hasGoogleContent(cards.map((c) => c.spot)) && <GoogleMapsAttribution />}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {isLoading && lastMessage?.role !== "assistant" && (
            <p className={`text-sm text-ink-sub ${LOADING_TEXT}`} role="status">場所を探しています</p>
          )}
          {(error || emptyReply) && (
            <div className="rounded-panel border border-accent bg-surface px-4 py-3 text-sm text-accent" role="alert">
              {CHAT_ERROR_TEXT}
            </div>
          )}
          {messages.length > 0 && !isLoading && !error && !emptyReply && (
            <p className="text-xs leading-relaxed text-ink-sub">
              回答は生成AIによるものです。営業時間や料金は公式サイトでご確認ください。{placesLimited && PLACES_LIMITED_TEXT}
            </p>
          )}
          {showFollowUps && (
            <div className="flex flex-wrap gap-2" aria-label="続けて聞く">
              {followUps.map((f) => (
                <button key={f.label} type="button" onClick={() => ask(f.label)} className={PILL}>{f.label}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      <form onSubmit={handleChatSubmit} className="shrink-0 border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-2">
          {messages.length > 0 && (
            <button type="button" onClick={startNewChat} aria-label="新しい相談を始める" title="新しい相談を始める" className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line-strong text-ink transition-colors hover:bg-ground ${FOCUS_RING}`}>
              <NewChatIcon size={20} />
            </button>
          )}
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onFocus={() => { if (isPhone) setSheet("full"); }}
            placeholder={messages.length === 0 ? "例: 天文館のランチは？" : "続けて質問する"}
            aria-label="質問を入力"
            enterKeyHint="send"
            maxLength={500}
            // 16px未満だとiPhoneで入力時に画面が拡大されるため、スマホは16pxにする
            className={`h-11 min-w-0 flex-1 px-3.5 text-base md:text-sm ${INPUT}`}
          />
          {isLoading ? (
            <button type="button" onClick={() => stop()} aria-label="回答を止める" title="回答を止める" className={`${PRIMARY_BUTTON} flex h-11 w-11 shrink-0 items-center justify-center rounded-full`}>
              <StopIcon size={20} />
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()} aria-label="送信" title="送信" className={`${PRIMARY_BUTTON} flex h-11 w-11 shrink-0 items-center justify-center rounded-full`}>
              <SendIcon size={20} />
            </button>
          )}
        </div>
      </form>
    </>
  );

  const pointMark = (label: string, accent = false) => (
    <span className={`mt-7 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${accent ? "bg-accent" : "bg-primary"}`} aria-hidden="true">{label}</span>
  );

  const routePanel = (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4">
      <form onSubmit={handleRouteSubmit} className="space-y-3">
        <div className="flex items-start gap-2.5">
          {pointMark("A")}
          <div className="min-w-0 flex-1">
            <LocationInput
              label="出発地"
              placeholder="例: 鹿児島中央駅"
              value={pointA}
              onChange={(v) => { setPointA(v); setCoordA(null); }}
              onSelect={(s) => { setPointA(s.display_name.split(",")[0].trim()); setCoordA(s); }}
            />
          </div>
          <button type="button" onClick={useCurrentLocation} disabled={isLocating} aria-label="現在地を出発地にする" title="現在地を出発地にする" className={`mt-7 flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl border border-line-strong text-primary transition-colors hover:bg-primary-tint disabled:text-ink-sub md:h-10 md:w-10 ${FOCUS_RING} ${isLocating ? LOADING_TEXT : ""}`}>
            <LocateIcon size={20} />
          </button>
        </div>

        {waypoints.map((wp, i) => (
          <div key={i} className="flex items-start gap-2.5">
            {pointMark(String(i + 1))}
            <div className="min-w-0 flex-1">
              <LocationInput
                label={`経由地 ${i + 1}`}
                placeholder="スポット名や住所を入力"
                value={wp.value}
                onChange={(v) => updateWaypointValue(i, v)}
                onSelect={(s) => updateWaypointCoord(i, s.display_name.split(",")[0].trim(), s)}
              />
            </div>
            <button type="button" onClick={() => removeWaypoint(i)} aria-label={`経由地 ${i + 1}を削除`} title="削除" className={`mt-7 flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl border border-line text-ink-sub transition-colors hover:bg-ground hover:text-accent md:h-10 md:w-10 ${FOCUS_RING}`}>
              <CloseIcon size={20} />
            </button>
          </div>
        ))}

        <div className="flex items-start gap-2.5">
          {pointMark("B", true)}
          <div className="min-w-0 flex-1">
            <LocationInput
              label="目的地"
              placeholder="例: 仙巌園"
              value={pointB}
              onChange={(v) => { setPointB(v); setCoordB(null); }}
              onSelect={(s) => { setPointB(s.display_name.split(",")[0].trim()); setCoordB(s); }}
            />
          </div>
          <button type="button" onClick={swapPoints} disabled={!pointA && !pointB} aria-label="出発地と目的地を入れ替える" title="出発地と目的地を入れ替える" className={`mt-7 flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl border border-line-strong text-primary transition-colors hover:bg-primary-tint disabled:border-line disabled:text-line-strong md:h-10 md:w-10 ${FOCUS_RING}`}>
            <SwapIcon size={20} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pl-[38px] text-xs">
          {waypoints.length < MAX_WAYPOINTS && (
            <button type="button" onClick={addWaypointSlot} className={`min-h-9 font-medium text-primary hover:text-primary-hover ${FOCUS_RING}`}>
              ＋ 経由地を追加
            </button>
          )}
          <span className="inline-flex items-center gap-1 text-ink-sub"><MapPinIcon />地図を押しても選べます</span>
        </div>

        <button
          type="submit"
          disabled={!pointA.trim() || !pointB.trim() || isRouteLoading}
          className={`${PRIMARY_BUTTON} flex h-12 w-full items-center justify-center gap-2 rounded-ctl text-sm font-bold`}
        >
          <SearchIcon />
          {isRouteLoading ? "検索しています" : "経路とスポットを探す"}
        </button>
        {routeError && <p className="text-sm text-accent" role="alert">{routeError}</p>}
      </form>

      {!routeInfo && !isRouteLoading && (
        <section aria-labelledby="route-examples">
          <h3 id="route-examples" className="mb-2 text-sm font-bold text-ink">よく使われる組み合わせ</h3>
          <ul className="space-y-2">
            {EXAMPLE_ROUTES.map((ex) => (
              <li key={`${ex.a}-${ex.b}`}>
                <button type="button" onClick={() => applyExampleRoute(ex.a, ex.b)} className={`flex min-h-11 w-full items-center gap-2 rounded-panel border border-line bg-surface px-3.5 text-left text-sm text-ink transition-colors hover:border-primary hover:bg-primary-tint ${FOCUS_RING}`}>
                  <RouteIcon className="shrink-0 text-primary" />
                  {ex.a}<span className="text-ink-sub">から</span>{ex.b}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {routeInfo && (
        <>
          <div ref={routeResultRef} className="scroll-mt-3">
          <RouteTable routes={allRoutes} selectedIndex={selectedRouteIndex} onSelect={handleSelectRoute} />
          </div>

          {routeSpots.length > 0 && !isSpotsLoading && (
            <section className="space-y-3 rounded-panel border border-line bg-ground p-3.5" aria-labelledby="spare-time">
              <h3 id="spare-time" className="text-sm font-bold text-ink">寄り道に使える時間</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-labelledby="spare-time">
                {SPARE_TIMES.map((s) => (
                  <button key={s.value} type="button" aria-pressed={spareTime === s.value} onClick={() => setSpareTime(s.value)} className={spareTime === s.value ? PILL_ON : PILL}>{s.label}</button>
                ))}
              </div>
              <button type="button" onClick={handleAskAI} disabled={isLoading} className={`${PRIMARY_BUTTON} flex h-11 w-full items-center justify-center gap-2 rounded-ctl text-sm font-bold`}>
                <ChatIcon />AIに寄り道を選んでもらう
              </button>
            </section>
          )}

          <section aria-labelledby="route-spots">
            <h3 id="route-spots" className="mb-2 text-sm font-bold text-ink">
              沿道のスポット
              {routeSpots.length > 0 && !isSpotsLoading && <span className="ml-2 font-normal text-ink-sub tabular-nums">{displayedSpots.length}件</span>}
            </h3>
            {isSpotsLoading && (
              <div role="status" aria-label="スポットを探しています" className="space-y-2.5">
                {[0, 1, 2].map((i) => <div key={i} className="skeleton h-[126px] rounded-panel" />)}
              </div>
            )}
            {spotsError && !isSpotsLoading && <p className="text-sm text-accent" role="alert">{SPOTS_ERROR_TEXT}</p>}
            {!spotsError && !isSpotsLoading && routeSpots.length === 0 && (
              <p className="text-sm text-ink-sub">この経路の近くに、表示できるスポットが見つかりませんでした。</p>
            )}
            {placesLimited && !isSpotsLoading && <p className="mb-2 text-xs text-ink-sub">{PLACES_LIMITED_TEXT}</p>}

            {routeSpots.length > 0 && !isSpotsLoading && (
              <>
                <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="絞り込みと並べ替え">
                  {CATEGORIES.filter((cat) => routeSpots.some((s) => s.description === cat)).map((cat) => {
                    const on = enabledCategories.has(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setEnabledCategories((prev) => {
                            const next = new Set(prev);
                            if (on) next.delete(cat);
                            else next.add(cat);
                            return next;
                          })
                        }
                        className={on ? PILL_ON : PILL}
                      >
                        {cat}
                      </button>
                    );
                  })}
                  <button type="button" aria-pressed={filterHighRating} onClick={() => setFilterHighRating((v) => !v)} className={filterHighRating ? PILL_ON : PILL}>★4.0以上</button>
                  <button type="button" aria-pressed={sortBy === "rating"} onClick={() => setSortBy((s) => (s === "rating" ? "none" : "rating"))} className={sortBy === "rating" ? PILL_ON : PILL}>評価順</button>
                  <button type="button" aria-pressed={sortBy === "reviewCount"} onClick={() => setSortBy((s) => (s === "reviewCount" ? "none" : "reviewCount"))} className={sortBy === "reviewCount" ? PILL_ON : PILL}>口コミ数順</button>
                </div>
                {displayedSpots.length === 0 && <p className="py-2 text-sm text-ink-sub">条件に合うスポットがありません。絞り込みを変えてください。</p>}
                <ul className="space-y-2.5">
                  {displayedSpots.map((spot, i) => {
                    const alreadyAdded = waypoints.some((w) => w.coord?.lat === spot.lat && w.coord?.lng === spot.lng);
                    const atLimit = waypoints.length >= MAX_WAYPOINTS && !waypoints.some((w) => !w.coord);
                    return (
                      <SpotListItem
                        key={spot.name}
                        spot={spot}
                        number={i + 1}
                        category={spot.description}
                        selected={focusedSpot?.name === spot.name}
                        onSelect={() => selectSpotOnMap(spot)}
                        onHover={(on) => setHoveredName(on ? spot.name : null)}
                        action={
                          <button
                            type="button"
                            onClick={() => { addWaypointFromSpot(spot); showToast(`${spot.name}を経由地に追加しました`); }}
                            disabled={alreadyAdded || atLimit}
                            title={atLimit && !alreadyAdded ? `経由地は${MAX_WAYPOINTS}件までです` : undefined}
                            className={CARD_BUTTON}
                          >
                            {alreadyAdded ? "追加済み" : "経由地に追加"}
                          </button>
                        }
                      />
                    );
                  })}
                </ul>
                {hasGoogleContent(displayedSpots) && <GoogleMapsAttribution />}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );

  const panel = mode === "chat" ? chatPanel : routePanel;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ground">
      <header className="relative shrink-0 bg-ink bg-cover" style={{ backgroundImage: `url(${HEADER_IMAGE})`, backgroundPosition: "center 45%" }}>
        {/* 文字を読みやすくするための単色のベール（グラデーション・ぼかしは使わない） */}
        <div className="absolute inset-0 bg-ink/45" aria-hidden="true" />
        <div className={`relative flex items-center gap-2.5 ${isPhone ? "h-[52px] px-4" : "h-16 px-6"}`}>
          <svg width="20" height="20" viewBox="0 0 20 20" className="shrink-0 text-white" aria-hidden="true">
            <path d="M1 17 L7.5 4 H12.5 L19 17 Z" fill="currentColor" />
          </svg>
          <h1 className="text-lg font-bold leading-none text-white">かごしまAIガイド</h1>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {!isPhone && (
          <div className="flex min-h-0 w-[44%] min-w-[380px] max-w-[540px] shrink-0 flex-col border-r border-line bg-surface">
            {modeTabs}
            {panel}
          </div>
        )}

        {/* 地図。スマホでは、引き出しに隠れない部分だけの大きさにする（全開のときは半分の大きさのまま） */}
        <div
          className={isPhone ? "absolute inset-x-0 top-0 isolate" : "relative isolate min-h-0 flex-1"}
          style={isPhone ? { height: `calc(100% - ${SHEET_HEIGHT[sheet === "full" ? "half" : sheet]})` } : undefined}
        >
          <Map
            spots={mode === "route" ? displayedSpots : chatSpotsOnMap}
            route={mode === "route" ? routeCoords : null}
            altRoutes={mode === "route" && allRoutes.length > 1 ? allRoutes
              .filter((_, i) => i !== selectedRouteIndex)
              .map((r) => ({ coordinates: r.coordinates, label: `${Math.ceil(r.durations.driving / 60)}分` }))
              : null}
            selectedRouteLabel={routeInfo ? `${Math.ceil(routeInfo.durations.driving / 60)}分` : undefined}
            onSelectRoute={(i) => {
              const others = allRoutes.map((_, j) => j).filter((j) => j !== selectedRouteIndex);
              handleSelectRoute(others[i]);
            }}
            start={mode === "route" ? coordA : null}
            goal={mode === "route" ? coordB : null}
            startName={pointA}
            goalName={pointB}
            waypointMarkers={mode === "route" ? waypointMarkers : undefined}
            ashFall={showAshFall ? ashFallData : null}
            focusedSpot={focusedSpot}
            hoveredName={hoveredName}
            focusKey={focusKey}
            compact={isPhone}
            featuredSpots={showFeatured ? FEATURED_SPOTS : undefined}
            onPickPoint={mode === "route" ? handlePickPoint : undefined}
            canAddWaypoint={waypoints.length < MAX_WAYPOINTS || waypoints.some((w) => !w.coord)}
          />

          {/* 降灰シミュレーション（地図上のコントロール） */}
          <label
            title="桜島の灰が降りそうな範囲を、風向きから地図に表示します"
            className="absolute right-3 top-3 z-10 flex max-w-[210px] cursor-pointer select-none items-start gap-2 rounded-panel border border-line bg-surface px-3 py-2 shadow-float"
          >
            <input
              type="checkbox"
              checked={showAshFall}
              onChange={(e) => handleAshFallToggle(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            />
            <span className="min-w-0">
              <span className="block text-xs font-bold text-ink">桜島の降灰予測</span>
              {ashFallLoading && <span className={`block text-xs text-ink-sub ${LOADING_TEXT}`} role="status">取得しています</span>}
              {ashFallData && showAshFall && (
                <span className="block text-xs text-ink-sub tabular-nums">
                  風速 {ashFallData.windSpeed.toFixed(1)}m/s・{ashFallData.windDirection}°
                </span>
              )}
              {ashFallError && <span className="block text-xs text-accent">{ashFallError}</span>}
            </span>
          </label>
        </div>

        {isPhone && (
          <BottomSheet size={sheet} onSizeChange={setSheet} header={modeTabs}>
            {panel}
          </BottomSheet>
        )}

        {toast && (
          <div role="status" className="absolute left-1/2 top-3 z-30 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-panel bg-ink px-4 py-2 text-sm text-white shadow-overlay">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
