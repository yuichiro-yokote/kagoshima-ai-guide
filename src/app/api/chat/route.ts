import { streamText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import type { ModelMessage } from "ai";
import { findLocalPlace } from "@/lib/localPlaces";
import { recommend, type Recommendation, type RestaurantCandidate, type SpotCandidate, type Situation } from "@/lib/recommend";
import { getTodayWeather, describeWeather, japanNow } from "@/lib/weather";

function buildSpotLines(spots: SpotCandidate[]): string {
  return spots
    .map((s) => `- ${s.name}: ${s.description.slice(0, 120)}【${s.area}・${s.indoor}・目安${s.minutes}分・${s.tags.join("/")}】 (${s.lat}, ${s.lng})`)
    .join("\n");
}

function buildRestaurantLines(restaurants: RestaurantCandidate[]): string {
  return restaurants
    .map((r) => `- ${r.name}: ${r.genre}。${r.description.slice(0, 110)}【${r.area}・目安${r.minutes}分】 (${r.lat}, ${r.lng})`)
    .join("\n");
}

function getMessageText(message: IncomingMessage): string {
  return message.parts
    .filter((p) => p.type === "text" && p.text)
    .map((p) => p.text!)
    .join("");
}

// 定義済みエリア外の地名を抽出（例: 「鹿児島大学周辺のランチは？」→「鹿児島大学」）
function extractAreaQuery(text: string): string | null {
  const m1 = text.match(/([\p{L}\p{N}ー・]{2,20}?)(?:周辺|付近|近く|あたり|エリア)/u);
  if (m1) return m1[1];
  const m2 = text.match(/([\p{L}\p{N}ー・]{2,20})の(?:ランチ|グルメ|観光|食事|ご飯|ごはん|スポット|お店|飲食店)/u);
  if (m2) return m2[1];
  return null;
}

async function geocodeArea(query: string): Promise<{ lat: number; lng: number } | null> {
  const local = findLocalPlace(query);
  if (local) return { lat: local.lat, lng: local.lng };
  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", query);
    url.searchParams.set("limit", "1");
    url.searchParams.set("bbox", "129.8,31.0,131.5,32.5");
    url.searchParams.set("lat", "31.5889");
    url.searchParams.set("lon", "130.5478");
    const res = await fetch(url.toString(), {
      headers: { "User-Agent": "kagoshima-ai-guide/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      const f = data.features?.[0];
      if (f) return { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
    }
  } catch {
    // フォールバックへ
  }
  try {
    const nomUrl = new URL("https://nominatim.openstreetmap.org/search");
    nomUrl.searchParams.set("q", `鹿児島 ${query}`);
    nomUrl.searchParams.set("format", "json");
    nomUrl.searchParams.set("limit", "1");
    nomUrl.searchParams.set("viewbox", "129.8,32.5,131.5,31.0");
    nomUrl.searchParams.set("bounded", "1");
    const res = await fetch(nomUrl.toString(), {
      headers: { "User-Agent": "kagoshima-ai-guide/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data[0]) return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
    }
  } catch {
    // 諦める
  }
  return null;
}

type PlaceResult = { name: string; address: string; lat: number; lng: number; rating?: number; reviewCount?: number };

async function searchNearbyPlaces(lat: number, lng: number, type: "restaurant" | "tourist_attraction"): Promise<PlaceResult[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return [];
  try {
    const url = new URL("https://maps.googleapis.com/maps/api/place/nearbysearch/json");
    url.searchParams.set("location", `${lat},${lng}`);
    url.searchParams.set("radius", "1000");
    url.searchParams.set("type", type);
    url.searchParams.set("language", "ja");
    url.searchParams.set("key", apiKey);
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return [];
    const data = await res.json();
    type NearbyResult = {
      name: string;
      vicinity?: string;
      geometry?: { location?: { lat: number; lng: number } };
      rating?: number;
      user_ratings_total?: number;
    };
    return ((data.results ?? []) as NearbyResult[])
      .filter((r) => r.geometry?.location)
      .slice(0, 8)
      .map((r) => ({
        name: r.name,
        address: r.vicinity ?? "",
        lat: r.geometry!.location!.lat,
        lng: r.geometry!.location!.lng,
        rating: r.rating,
        reviewCount: r.user_ratings_total,
      }));
  } catch {
    return [];
  }
}

function buildPlaceLines(places: PlaceResult[]): string {
  return places
    .map((p) => `- ${p.name}${p.rating != null ? ` ★${p.rating}（${p.reviewCount?.toLocaleString()}件）` : ""} 住所:${p.address} (${p.lat}, ${p.lng})`)
    .join("\n");
}

// 手元のデータにない地域を聞かれたときだけ、周りの実在する店・施設をGoogleで調べる
async function buildDynamicSection(userText: string, { intent }: Recommendation): Promise<string> {
  if (intent.place || intent.city || intent.wide) return "";
  const areaQuery = extractAreaQuery(userText);
  if (!areaQuery) return "";
  const coord = await geocodeArea(areaQuery);
  if (!coord) return "";

  const [restaurants, spots] = await Promise.all([
    intent.wantsFood ? searchNearbyPlaces(coord.lat, coord.lng, "restaurant") : Promise.resolve([]),
    intent.wantsSpots ? searchNearbyPlaces(coord.lat, coord.lng, "tourist_attraction") : Promise.resolve([]),
  ]);

  if (restaurants.length === 0 && spots.length === 0) return "";

  return `

## 「${areaQuery}」周辺のリアルタイム検索結果（Google Places、実在の店舗・施設）
${restaurants.length ? `### 飲食店\n${buildPlaceLines(restaurants)}` : ""}
${spots.length ? `### 観光・施設\n${buildPlaceLines(spots)}` : ""}`;
}

// 今日・今からの話のときだけ、時刻と天気を候補の点数に反映する
function readSituation(userText: string, shown: Set<string>, rainy: boolean): Situation {
  const { hour, month } = japanNow();
  const now = /今から|いまから|これから|この後|このあと/.test(userText);
  return {
    shown,
    month,
    hour: now ? hour : undefined,
    rainingNow: rainy && (now || /今日|本日/.test(userText)),
  };
}

async function buildSystemPrompt(userTexts: string[], shown: Set<string>): Promise<string> {
  const userText = userTexts[userTexts.length - 1] ?? "";
  const weather = await getTodayWeather();
  const result = recommend(userTexts, readSituation(userText, shown, weather?.rainy ?? false));
  const dynamicSection = await buildDynamicSection(userText, result);
  const { label: nowLabel } = japanNow();

  return `あなたは「かごしまAIガイド」です。鹿児島の観光・食事・移動を案内します。鹿児島以外の旅行の質問にも、分かる範囲で答えてください。

## 答え方
- 最初の1文で、質問への答えを言い切ってください。前置きやあいさつは要りません
- 続けて3〜4件を箇条書きで紹介します。1件は「**場所の名前**: その人の条件に合う理由」を1〜2文で書いてください。候補の説明をそのまま写さず、質問の条件（天気・同行者・時間・移動手段など）に結びつけて書きます
- 半日や1日の回り方を聞かれたら、近い場所どうしをまとめ、回る順番に番号を付けて、目安の時間も書いてください
- 前のやり取りで出た条件（場所・同行者・天気・移動手段）は、変わったと言われないかぎり続いているものとして答えてください
- 丁寧な「です・ます」調で、全体を400字程度に収めてください。見出し（#）、絵文字、装飾の記号は使わないでください
- 「最新の情報は公式サイトでご確認ください」のような注意書きは画面に出しているので、書かないでください

## 守ること
- 紹介するのは、下の候補かリアルタイム検索結果にある場所だけです。候補は条件に合う順に並んでいるので、上にあるものから選んでください
- 候補に合うものがないときは、ないことを正直に伝え、店名や場所を作らないでください。「観光案内所に聞いてください」「検索してください」で済ませず、条件を少し広げた案を出してください
- 場所を指定されたら、その場所にあるものだけを紹介してください
- 口コミの文章は渡されていません。「○○と評判」のように、口コミの内容を推測して書かないでください
- 下に書かれていない営業時間・料金・混雑・季節の情報を、確かなことのように書かないでください

## 場所の情報
場所を紹介したときは、回答のいちばん最後に、紹介した順に次の形で付けてください。name と緯度経度は候補の表記をそのまま写します。category は「観光」か「飲食」です。
<!--SPOTS_JSON[{"name":"場所の名前","category":"観光","lat":緯度,"lng":経度,"description":"条件に合う理由を20〜30字で"}]SPOTS_JSON-->

## いまの状況
- 日時: ${nowLabel}（日本時間）
- 鹿児島市の今日の天気: ${weather ? describeWeather(weather) : "取得できませんでした"}
- 天気の話は、今日や今からの相談のときだけ触れてください

## 読み取った条件
${result.summary || "はっきりした条件はありません"}

## 観光の候補
${result.spots.length ? buildSpotLines(result.spots) : "- 条件に合う候補がありません"}
${result.restaurants.length ? `\n## 食事の候補\n${buildRestaurantLines(result.restaurants)}` : ""}${dynamicSection}

## 市内の交通
- 鹿児島市電（路面電車）: 鹿児島中央駅、天文館、騎射場、谷山などを結ぶ
- 桜島フェリー: 鹿児島港と桜島港を約15分で結ぶ
- カゴシマシティビュー（観光バス）: 城山、仙巌園、水族館前などを巡回
`;
}

// これまでに紹介した場所の名前（「ほかには？」と聞かれたときに外す）
function readShownNames(messages: IncomingMessage[]): Set<string> {
  const names = new Set<string>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const [, json] of getMessageText(m).matchAll(/<!--SPOTS_JSON(\[.*?\])SPOTS_JSON-->/gs)) {
      try {
        for (const s of JSON.parse(json)) if (typeof s?.name === "string") names.add(s.name);
      } catch {
        // 途中で切れたJSONは無視する
      }
    }
  }
  return names;
}

interface UIMessagePart {
  type: string;
  text?: string;
}

interface IncomingMessage {
  role: "user" | "assistant";
  parts: UIMessagePart[];
}

function expandRouteContext(text: string): string {
  const match = text.match(/<!--ROUTE_CONTEXT(.*?)ROUTE_CONTEXT-->/s);
  if (!match) return text;
  try {
    const ctx = JSON.parse(match[1]);
    const visible = text.replace(/<!--ROUTE_CONTEXT.*?ROUTE_CONTEXT-->/s, "").trim();
    return `${visible}

【経路情報】約${ctx.distKm}km・車で約${ctx.drivingMin}分

経路沿いには以下のスポットがあります:
${ctx.spotLines}

以下の条件でおすすめを提案してください:
- 余裕時間${ctx.spareLabel}で立ち寄れるスポットに絞って提案してください
- ${ctx.spareAdvice}提案してください
- 全部は並べず、時間内に無理なく寄れる3〜4件を選んでください。評価の高さと、種類のバランスを考慮してください
- 評価は「★4.2（112件）」のように、渡された点数と件数だけを書いてください
- 場所情報のJSONの緯度経度は、上の一覧の値をそのまま使ってください
- 各スポットへの寄り道にかかるおおよその時間も教えてください`;
  } catch {
    return text;
  }
}

function toCoreMessages(messages: IncomingMessage[]): ModelMessage[] {
  return messages.map((msg) => {
    let text = getMessageText(msg);
    if (msg.role === "user") text = expandRouteContext(text);
    return { role: msg.role, content: text };
  });
}

const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 3000;
const MAX_TOTAL_CHARS = 20000;
// 回答の前の思考もこの上限に含まれる
const MAX_OUTPUT_TOKENS = 4000;
const CHAT_ERROR_MESSAGE =
  "AIチャットが混み合っているか、利用上限に達しています。時間をおいて、もう一度お試しください。";

function isIncomingMessage(m: unknown): m is IncomingMessage {
  if (typeof m !== "object" || m === null) return false;
  const { role, parts } = m as Record<string, unknown>;
  if (role !== "user" && role !== "assistant") return false;
  return (
    Array.isArray(parts) &&
    parts.every(
      (p) =>
        typeof p === "object" &&
        p !== null &&
        typeof (p as UIMessagePart).type === "string" &&
        ((p as UIMessagePart).text === undefined || typeof (p as UIMessagePart).text === "string")
    )
  );
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }

  const rawMessages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(rawMessages) || rawMessages.length === 0 || !rawMessages.every(isIncomingMessage)) {
    return Response.json({ error: "messages must be a non-empty array of user/assistant messages" }, { status: 400 });
  }

  // 直近20件だけを使う
  let messages: IncomingMessage[] = rawMessages.slice(-MAX_MESSAGES);

  const last = messages[messages.length - 1];
  if (last.role !== "user") {
    return Response.json({ error: "the last message must be from the user" }, { status: 400 });
  }

  // ユーザーの発言は1件3,000字まで（ROUTE_CONTEXTのJSONも含めた長さ）。超えたら400
  for (const m of messages) {
    if (m.role === "user") {
      const len = getMessageText(m).trim().length;
      if (len === 0 || len > MAX_MESSAGE_CHARS) {
        return Response.json({ error: `each user message must be 1-${MAX_MESSAGE_CHARS} characters` }, { status: 400 });
      }
    }
  }

  const shown = readShownNames(messages);

  // AI側の過去の返答は、長すぎる分を切って本文だけ渡す（空の返答は捨てる）
  messages = messages
    .map((m): IncomingMessage =>
      m.role === "assistant"
        ? { role: "assistant", parts: [{ type: "text", text: getMessageText(m).slice(0, MAX_MESSAGE_CHARS) }] }
        : m
    )
    .filter((m) => m.role === "user" || getMessageText(m).length > 0);

  // 合計が20,000字を超える間は、古い順に捨てる（最新のユーザー発言は必ず残る）
  const sizeOf = (list: IncomingMessage[]) => list.reduce((n, m) => n + getMessageText(m).length, 0);
  while (messages.length > 1 && sizeOf(messages) > MAX_TOTAL_CHARS) messages = messages.slice(1);
  // 先頭は必ずユーザー発言にそろえる
  while (messages.length > 1 && messages[0].role !== "user") messages = messages.slice(1);

  // 経路のおすすめ（ROUTE_CONTEXTつき）は候補が別に渡されるので、会話の条件としては読まない
  const userTexts = messages
    .filter((m) => m.role === "user")
    .map((m) => getMessageText(m).replace(/<!--ROUTE_CONTEXT.*?ROUTE_CONTEXT-->/s, "").trim());

  const result = streamText({
    model: anthropic("claude-haiku-5-5"),
    system: await buildSystemPrompt(userTexts, shown),
    messages: toCoreMessages(messages),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // 観光案内の受け答えなので、考える量を抑えて返事の速さを優先する
    providerOptions: { anthropic: { effort: "low" } },
  });

  return result.toUIMessageStreamResponse({
    sendReasoning: false,
    // 残高不足・レート制限などはまとめて画面向けの文言にする（詳細はサーバーのログにだけ残す）
    onError: (error) => {
      const e = error as { name?: string; statusCode?: number; message?: string };
      console.error("chat stream error:", e?.name, e?.statusCode, e?.message);
      return CHAT_ERROR_MESSAGE;
    },
  });
}
