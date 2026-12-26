import { streamText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import type { ModelMessage } from "ai";
import spotsData from "@/data/kagoshima_spots.json";
import restaurantsData from "@/data/kagoshima_restaurants.json";
import { findLocalPlace } from "@/lib/localPlaces";

type SpotEntry = {
  name: string;
  category: string;
  address: string;
  description: string;
  area?: string;
  region?: string;
  tags?: string[];
  durationMinutes?: number;
  lat?: number | null;
  lng?: number | null;
};
type RestaurantEntry = {
  name: string;
  area: string;
  region?: string;
  genre: string;
  description: string;
  address: string;
  tags?: string[];
  durationMinutes?: number;
  lat: number;
  lng: number;
};

type QueryIntent = {
  text: string;
  requestedMinutes?: number;
  tags: string[];
  locationWords: string[];
  wantsFood: boolean;
  wantsTourism: boolean;
};

const LOCATION_WORDS = [
  "鹿児島市中心部",
  "鹿児島市郊外・桜島",
  "指宿・南薩",
  "霧島・姶良",
  "北薩",
  "大隅",
  "種子島・屋久島",
  "奄美群島",
  "天文館",
  "中央駅",
  "鹿児島中央",
  "城山",
  "桜島",
  "谷山",
  "与次郎",
  "鴨池",
  "騎射場",
  "吉野",
  "磯",
  "指宿",
  "南九州",
  "知覧",
  "枕崎",
  "日置",
  "霧島",
  "姶良",
  "薩摩川内",
  "出水",
  "阿久根",
  "長島",
  "伊佐",
  "さつま町",
  "鹿屋",
  "垂水",
  "南大隅",
  "志布志",
  "曽於",
  "肝付",
  "種子島",
  "屋久島",
  "奄美",
  "徳之島",
  "沖永良部",
  "与論",
];

const TAG_KEYWORDS: Record<string, string[]> = {
  "雨の日": ["雨", "雨の日", "屋内", "室内", "天気が悪い"],
  "家族向け": ["家族", "子連れ", "子ども", "ファミリー"],
  "短時間": ["短時間", "少し", "ついで", "立ち寄り", "サクッと", "1時間以内"],
  "絶景": ["絶景", "景色", "展望", "眺め", "写真", "映え"],
  "歴史": ["歴史", "史跡", "文化", "武家", "島津", "西郷", "維新"],
  "温泉": ["温泉", "足湯", "砂むし"],
  "自然": ["自然", "公園", "滝", "森", "海", "山", "湖"],
  "離島": ["離島", "島", "屋久島", "種子島", "奄美", "徳之島", "与論"],
  "海鮮": ["海鮮", "魚", "刺身", "寿司", "海鮮丼", "かつお", "かんぱち"],
  "黒豚": ["黒豚", "しゃぶしゃぶ", "とんかつ"],
  "カフェ": ["カフェ", "喫茶", "コーヒー", "休憩"],
  "スイーツ": ["スイーツ", "甘味", "白熊", "菓子"],
  "ラーメン": ["ラーメン"],
  "焼肉": ["焼肉", "黒牛"],
  "居酒屋": ["居酒屋", "焼酎", "飲み"],
  "ランチ": ["ランチ", "昼食", "昼ごはん", "昼"],
  "ディナー": ["ディナー", "夕食", "夜ごはん", "夜"],
};

function buildSpotLines(spots: SpotEntry[]): string {
  return spots.map((s) => {
    const desc = s.description.slice(0, 150);
    const coord = s.lat ? ` (${s.lat}, ${s.lng})` : "";
    const meta = [
      s.region,
      s.area,
      s.durationMinutes ? `目安${s.durationMinutes}分` : "",
      s.tags?.length ? `タグ:${s.tags.join("・")}` : "",
    ].filter(Boolean).join(" / ");
    return `- ${s.name}: ${desc} ${meta ? `【${meta}】` : ""} 住所:${s.address}${coord}`;
  }).join("\n");
}

function buildRestaurantLines(restaurants: RestaurantEntry[]): string {
  const grouped = restaurants.reduce<Record<string, RestaurantEntry[]>>((acc, restaurant) => {
    const key = `${restaurant.region ?? "その他"} / ${restaurant.area}`;
    acc[key] = acc[key] ?? [];
    acc[key].push(restaurant);
    return acc;
  }, {});

  return Object.entries(grouped)
    .map(([areaLabel, entries]) => {
      if (entries.length === 0) return "";
      const lines = entries
        .map((restaurant) =>
          `- ${restaurant.name}: ${restaurant.genre} / ${restaurant.description}。目安${restaurant.durationMinutes ?? 60}分 / タグ:${restaurant.tags?.join("・") ?? restaurant.genre} / 住所:${restaurant.address} (${restaurant.lat}, ${restaurant.lng})`
        )
        .join("\n");
      return `### ${areaLabel}\n${lines}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

function getMessageText(message: IncomingMessage): string {
  return message.parts
    .filter((p) => p.type === "text" && p.text)
    .map((p) => p.text!)
    .join("");
}

function extractRequestedMinutes(text: string): number | undefined {
  if (/半日/.test(text)) return 240;
  if (/一日|1日|１日|日帰り/.test(text)) return 420;
  const hourMatch = text.match(/([0-9０-９]+)\s*時間/);
  if (hourMatch) return Number(hourMatch[1].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))) * 60;
  const minuteMatch = text.match(/([0-9０-９]+)\s*分/);
  if (minuteMatch) return Number(minuteMatch[1].replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
  if (/短時間|サクッと|少し|立ち寄り/.test(text)) return 60;
  return undefined;
}

function parseIntent(text: string): QueryIntent {
  const tags = Object.entries(TAG_KEYWORDS)
    .filter(([, keywords]) => keywords.some((keyword) => text.includes(keyword)))
    .map(([tag]) => tag);
  const locationWords = LOCATION_WORDS.filter((word) => text.includes(word));
  const wantsFood = /グルメ|食事|飲食|ごはん|ランチ|昼食|夕食|ディナー|店|レストラン|カフェ|海鮮|黒豚|ラーメン|焼肉|居酒屋/.test(text);
  const wantsTourism = /観光|スポット|行き|巡|遊|景色|絶景|歴史|温泉|公園|雨の日|家族|半日|日帰り/.test(text) || !wantsFood;

  return {
    text,
    requestedMinutes: extractRequestedMinutes(text),
    tags,
    locationWords,
    wantsFood,
    wantsTourism,
  };
}

function matchesLocation(item: SpotEntry | RestaurantEntry, intent: QueryIntent): boolean {
  if (intent.locationWords.length === 0) return true;
  const target = `${item.name} ${item.address} ${item.area ?? ""} ${item.region ?? ""}`;
  return intent.locationWords.some((word) => target.includes(word));
}

function scoreItem(item: SpotEntry | RestaurantEntry, intent: QueryIntent): number {
  const itemTags = item.tags ?? [];
  const text = `${item.name} ${item.address} ${item.area ?? ""} ${item.region ?? ""} ${item.description} ${itemTags.join(" ")}`;
  let score = 0;

  for (const word of intent.locationWords) {
    if (text.includes(word)) score += 35;
  }
  for (const tag of intent.tags) {
    if (itemTags.includes(tag) || text.includes(tag)) score += 20;
  }
  if (intent.requestedMinutes && item.durationMinutes) {
    score += item.durationMinutes <= intent.requestedMinutes ? 12 : -12;
  }
  if ("category" in item && item.category === "tourism") score += 5;
  if ("genre" in item && intent.tags.includes(item.genre)) score += 15;
  if (item.lat && item.lng) score += 3;
  return score;
}

function pickCandidates<T extends SpotEntry | RestaurantEntry>(items: T[], intent: QueryIntent, limit: number): T[] {
  const filtered = items.filter((item) => matchesLocation(item, intent));
  const base = filtered.length > 0 ? filtered : items;
  const scored = base
    .map((item, index) => ({ item, index, score: scoreItem(item, intent) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  return scored.slice(0, limit).map(({ item }) => item);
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

async function buildDynamicSection(userText: string, intent: QueryIntent): Promise<string> {
  if (intent.locationWords.length > 0) return ""; // 既知エリアはキュレーション済みデータを優先
  const areaQuery = extractAreaQuery(userText);
  if (!areaQuery) return "";
  const coord = await geocodeArea(areaQuery);
  if (!coord) return "";

  const [restaurants, spots] = await Promise.all([
    intent.wantsFood ? searchNearbyPlaces(coord.lat, coord.lng, "restaurant") : Promise.resolve([]),
    intent.wantsTourism ? searchNearbyPlaces(coord.lat, coord.lng, "tourist_attraction") : Promise.resolve([]),
  ]);

  if (restaurants.length === 0 && spots.length === 0) return "";

  return `

## 「${areaQuery}」周辺のリアルタイム検索結果（Google Places、実在の店舗・施設）
${restaurants.length ? `### 飲食店\n${buildPlaceLines(restaurants)}` : ""}
${spots.length ? `### 観光・施設\n${buildPlaceLines(spots)}` : ""}`;
}

async function buildRecommendationContext(userText: string): Promise<string> {
  const intent = parseIntent(userText);
  const allSpots = (spotsData as SpotEntry[]).filter(
    (spot) => (spot.category === "tourism" || spot.category === "history") && spot.lat && spot.lng
  );
  const allRestaurants = restaurantsData as RestaurantEntry[];
  const spotLimit = intent.wantsFood && !intent.wantsTourism ? 10 : 35;
  const restaurantLimit = intent.wantsFood ? 25 : 12;
  const spotCandidates = pickCandidates(allSpots, intent, spotLimit);
  const restaurantCandidates = pickCandidates(allRestaurants, intent, restaurantLimit);
  const intentSummary = [
    intent.locationWords.length ? `地域:${intent.locationWords.join("・")}` : "",
    intent.tags.length ? `条件:${intent.tags.join("・")}` : "",
    intent.requestedMinutes ? `時間:${intent.requestedMinutes}分以内を優先` : "",
  ].filter(Boolean).join(" / ") || "明示条件なし";

  const dynamicSection = await buildDynamicSection(userText, intent);

  return `## 質問に基づく推薦候補

抽出条件: ${intentSummary}

### 観光・文化候補
${spotCandidates.length ? buildSpotLines(spotCandidates) : "- 条件に合う観光候補が少ないため、近い地域の候補も検討してください。"}

### グルメ候補
${restaurantCandidates.length ? buildRestaurantLines(restaurantCandidates) : "- 条件に合う飲食店候補が少ないため、近い地域の候補も検討してください。"}${dynamicSection}`;
}

async function buildSystemPrompt(userText: string): Promise<string> {
  return `あなたは「かごしまAIガイド」です。鹿児島を中心に、九州全般や旅行全般の質問にも対応するAIコンシェルジュです。観光情報を中心に、施設・交通・グルメ・歴史・大学・生活情報など幅広くサポートしてください。

## ルール
- 鹿児島市とその周辺に関する質問には特に詳しく回答してください。鹿児島以外の質問にも対応可能です
- **必ず具体的な店名を挙げて紹介してください。「○○料理の店が多くあります」のようなジャンル紹介ではなく、実際の店名（例:「いちにいさん天文館店」「黒かつ亭」）を出してください。**
- **「観光案内所に聞いてください」「Google検索してください」のような回答は絶対にしないでください。あなた自身がガイドです。**
- **下の推薦候補リストに該当エリアの情報が無い場合、「リアルタイム検索結果」が併記されていればそれを使って具体的に回答してください。リアルタイム検索結果も無い場合は、絶対に実在しない店名を創作しないでください。その場合は「○○大学周辺は学生向けの定食屋やラーメン店が多いエリアです」のように、知っている範囲でエリアの傾向だけを伝え、店名は無理に出さないでください。**
- グルメの質問には、推薦候補リストまたはリアルタイム検索結果から該当エリア・地域・タグに合う店を選んで3〜5件紹介してください
- ユーザーが特定のエリア（天文館、中央駅周辺など）を指定した場合は、そのエリアに実際にあるスポットだけを紹介してください。別のエリアのスポットを混ぜないでください（例: 天文館と聞かれたら中央駅の店を出さない）
- ユーザーが「雨の日」「家族向け」「短時間」「絶景」「海鮮」などの条件を出した場合は、tags と durationMinutes を優先して候補を絞ってください
- 観光とグルメを同時に聞かれた場合は、同じ region / area のスポットと飲食店を組み合わせ、移動負担が小さい順に提案してください
- スポットを紹介する際は、緯度経度が分かる場合は**必ず**以下のJSON形式で場所情報を回答の末尾に付けてください：
  <!--SPOTS_JSON[{"name":"スポット名","category":"観光または飲食","lat":緯度,"lng":経度,"description":"一言説明","durationMinutes":60,"tags":["タグ"]}]SPOTS_JSON-->
- 複数スポットがある場合は配列に複数入れてください。**実在すると確認できるスポットのみJSONに含め、最低3件を目安にしてください**
- 丁寧な「です・ます」調で、簡潔に事実を中心に案内してください
- 絵文字や装飾的な記号は使わないでください
- 見出し（#）は使わず、短い段落と箇条書きで書いてください
- 口コミの文章は渡されていません。「口コミで○○と評判」のように、口コミの内容を推測して書かないでください
- 営業時間や料金は「最新情報は公式サイトでご確認ください」と添えてください
- 以下の推薦候補リストを優先して回答してください。リアルタイム検索結果が付いている場合はそれも実在情報として積極的に使ってください。

${await buildRecommendationContext(userText)}

### 交通
- 鹿児島市電（路面電車）: 市内観光に便利。1回190円
- 桜島フェリー: 鹿児島港→桜島港。約15分、大人200円。24時間運航
- カゴシマシティビュー（観光バス）: 主要観光地を巡回。1日乗車券600円
`;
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

  const lastUserText = [...messages].reverse().find((message) => message.role === "user");
  const userText = lastUserText ? getMessageText(lastUserText) : "";

  const result = streamText({
    model: anthropic("claude-haiku-5-5"),
    system: await buildSystemPrompt(userText),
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
