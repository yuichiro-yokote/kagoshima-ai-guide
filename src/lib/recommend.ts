import spotsData from "@/data/kagoshima_spots.json";
import attributesData from "@/data/spot_attributes.json";
import restaurantsData from "@/data/kagoshima_restaurants.json";
import landmarksData from "@/data/landmarks.json";

// 質問の文から条件を読み取り、手元のデータから候補を選ぶ。
// AIはここで選んだ候補の中から答えるので、候補の質がそのまま回答の質になる。

export type SpotCandidate = {
  name: string;
  description: string;
  address: string;
  region: string;
  area: string;
  lat: number;
  lng: number;
  // 3: 定番 / 2: よく知られた場所 / 1: そのほか
  popularity: number;
  indoor: "屋内" | "一部屋内" | "屋外";
  minutes: number;
  tags: string[];
};

export type RestaurantCandidate = {
  name: string;
  description: string;
  address: string;
  region: string;
  area: string;
  genre: string;
  lat: number;
  lng: number;
  popularity: number;
  minutes: number;
  tags: string[];
};

type Item = { name: string; description: string; region: string; area: string; lat: number; lng: number };

/* ---------- データ ---------- */

type RawSpot = { id: string; name: string; description: string; address: string; region: string; area: string; lat?: number | null; lng?: number | null };
type Attribute = {
  id: string;
  name: string;
  popularity: number;
  indoor: string;
  minutes: number;
  tags: string[];
  region?: string;
  area?: string;
};

const rawById = new Map((spotsData as RawSpot[]).map((s) => [s.id, s]));

// 特徴を付けた場所だけを薦める（文化財の一覧にある刀や古文書など、訪ねる場所でないものは入れていない）
export const SPOTS: SpotCandidate[] = (attributesData as Attribute[]).flatMap((a) => {
  const raw = rawById.get(a.id);
  if (!raw?.lat || !raw.lng) return [];
  return [{
    name: raw.name.replace(/^名勝\s*/, ""),
    description: raw.description,
    address: raw.address,
    region: a.region ?? raw.region,
    area: a.area ?? raw.area,
    lat: raw.lat,
    lng: raw.lng,
    popularity: a.popularity,
    indoor: a.indoor as SpotCandidate["indoor"],
    minutes: a.minutes,
    tags: a.tags,
  }];
});

const WELL_KNOWN_RESTAURANTS = new Set([
  "いちにいさん天文館店", "天文館むじゃき", "黒かつ亭 天文館店", "吾愛人 天文館本店", "熊襲亭", "こむらさき 天文館店",
  "あぢもり", "山形屋食堂", "黒かつ亭 中央駅本店", "廻る寿司めっけもん アミュプラザ鹿児島店", "仙巌園 両棒餅屋",
  "市営唐船峡そうめん流し", "枕崎お魚センター", "鳥しん", "けいはん ひさ倉",
]);

export const RESTAURANTS: RestaurantCandidate[] = (restaurantsData as (RestaurantCandidate & { durationMinutes?: number })[]).map((r) => ({
  name: r.name,
  description: r.description,
  address: r.address,
  region: r.region,
  area: r.area,
  genre: r.genre,
  lat: r.lat,
  lng: r.lng,
  popularity: WELL_KNOWN_RESTAURANTS.has(r.name) ? 3 : 2,
  minutes: r.durationMinutes ?? 60,
  tags: r.tags ?? [],
}));

/* ---------- 場所の言葉 ---------- */

type Place = { label: string; words: string[]; match: (item: Item) => boolean; center?: { lat: number; lng: number }; radiusKm?: number };

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dy = (a.lat - b.lat) * 111;
  const dx = (a.lng - b.lng) * 111 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

// データの地域名は実際の位置とずれていることがあるので、市内の場所は中心からの距離で判定する
const near = (label: string, words: string[], lat: number, lng: number, radiusKm: number): Place => ({
  label, words, center: { lat, lng }, radiusKm, match: (i) => distanceKm(i, { lat, lng }) <= radiusKm,
});
const inArea = (label: string, words: string[], areas: string[]): Place => ({
  label, words, match: (i) => areas.includes(i.area) || areas.includes(i.region),
});

// 桜島の範囲。海を挟んだ北西の吉野（吉野公園・寺山公園）は含めない
const onSakurajima = (i: Item) => i.lat > 31.53 && i.lat < 31.63 && i.lng > 130.585 && i.lng < 130.73;
const inCity = (i: Item) => i.region === "鹿児島市中心部" || i.region === "鹿児島市郊外・桜島";

const PLACES: Place[] = [
  near("天文館", ["天文館", "いづろ"], 31.5905, 130.5545, 0.9),
  near("鹿児島中央駅", ["鹿児島中央駅", "鹿児島中央", "中央駅"], 31.5838, 130.5415, 0.75),
  near("城山", ["城山"], 31.5955, 130.5505, 1.0),
  near("鹿児島港・水族館周辺", ["水族館の", "水族館周辺", "本港区", "ドルフィンポート", "鹿児島港", "フェリー乗り場"], 31.5955, 130.5635, 1.0),
  near("仙巌園・磯", ["仙巌園", "仙厳園", "磯庭園", "磯地区", "磯エリア", "磯周辺"], 31.6179, 130.5771, 1.3),
  near("鹿児島大学・騎射場", ["鹿児島大学", "鹿大", "騎射場"], 31.571, 130.547, 1.1),
  near("鴨池・与次郎", ["鴨池", "与次郎"], 31.563, 130.559, 1.6),
  near("谷山", ["谷山", "慈眼寺", "平川"], 31.51, 130.517, 6.5),
  { label: "桜島", words: ["桜島"], match: onSakurajima },
  near("鹿児島空港", ["鹿児島空港", "空港"], 31.8007, 130.7159, 15),
  inArea("指宿", ["指宿", "開聞", "山川"], ["指宿"]),
  inArea("南九州・知覧", ["知覧", "南九州"], ["南九州"]),
  inArea("枕崎", ["枕崎"], ["枕崎"]),
  inArea("南さつま", ["南さつま", "加世田", "坊津"], ["南さつま"]),
  inArea("日置", ["日置", "美山"], ["日置"]),
  inArea("いちき串木野", ["いちき串木野", "串木野"], ["いちき串木野"]),
  inArea("霧島", ["霧島"], ["霧島"]),
  inArea("姶良", ["姶良", "加治木", "蒲生"], ["姶良"]),
  inArea("薩摩川内", ["薩摩川内", "川内"], ["薩摩川内"]),
  inArea("甑島", ["甑島", "甑"], ["薩摩川内"]),
  inArea("出水", ["出水"], ["出水"]),
  inArea("阿久根・長島", ["阿久根", "長島"], ["阿久根", "長島"]),
  inArea("伊佐・さつま町", ["伊佐", "さつま町"], ["伊佐", "さつま町"]),
  inArea("鹿屋", ["鹿屋"], ["鹿屋"]),
  inArea("垂水", ["垂水"], ["垂水"]),
  inArea("南大隅", ["南大隅", "佐多", "根占"], ["南大隅"]),
  inArea("志布志・曽於", ["志布志", "曽於", "大崎"], ["志布志", "曽於"]),
  inArea("肝付", ["肝付", "内之浦"], ["肝付"]),
  inArea("種子島", ["種子島"], ["種子島"]),
  inArea("屋久島", ["屋久島"], ["屋久島"]),
  inArea("奄美大島", ["奄美"], ["奄美"]),
  inArea("徳之島", ["徳之島"], ["徳之島"]),
  inArea("沖永良部島", ["沖永良部"], ["沖永良部"]),
  inArea("与論島", ["与論"], ["与論"]),
  inArea("大隅半島", ["大隅"], ["大隅"]),
  inArea("薩摩半島南部", ["南薩"], ["指宿・南薩"]),
  inArea("北薩", ["北薩"], ["北薩"]),
];
const CITY: Place = { label: "鹿児島市", words: ["鹿児島市", "市内", "市街地"], match: inCity };

const REMOTE_ISLANDS = new Set(["種子島・屋久島", "奄美群島"]);

/* ---------- 条件の言葉 ---------- */

// 「鹿児島」の「島」、「城山」の「山」などを条件と取り違えないよう、地名を外してから探す
const PLACE_NAMES = /鹿児島|桜島|種子島|屋久島|徳之島|奄美大島|与論島|加計呂麻島|城山|谷山|山形屋|山川|海鮮|花尾|花火|薩摩川内|川内|平川|滝の宿/g;

type Topic = { key: string; pattern: RegExp; tags: string[] };

// 質問の言葉と、スポットの特徴の対応。1つの言葉が複数の特徴を指すときは、先頭を重く見る
const TOPICS: Topic[] = [
  { key: "絶景", pattern: /絶景|景色|眺め|眺望|展望|見晴らし|映え|写真を撮|パノラマ/, tags: ["絶景"] },
  { key: "夜景・夕方", pattern: /夜景|夕方|夕日|夕焼け|夜に|夜の|夜でも|ライトアップ/, tags: ["夕方・夜"] },
  { key: "歴史", pattern: /歴史|史跡|武家|島津|幕末|明治維新|維新|薩摩藩|お城|城跡/, tags: ["歴史"] },
  { key: "神社", pattern: /神社|初詣|お参り|参拝|パワースポット|御朱印/, tags: ["神社"] },
  { key: "温泉", pattern: /温泉|足湯|砂むし|砂蒸し|お風呂/, tags: ["温泉"] },
  { key: "自然", pattern: /自然|森|ハイキング|トレッキング|登山|山登り|散策/, tags: ["自然"] },
  { key: "海水浴", pattern: /海水浴|泳ぎ|泳げ|海で遊/, tags: ["海水浴"] },
  { key: "海辺", pattern: /海が見|海辺|ビーチ|砂浜|海岸|海に行/, tags: ["海辺"] },
  { key: "花", pattern: /花が|花を|お花|花畑|花見|紅葉|バラ|コスモス/, tags: ["花"] },
  { key: "滝", pattern: /滝/, tags: ["滝"] },
  { key: "動物", pattern: /動物|コアラ|イルカ|生き物|水族館/, tags: ["動物"] },
  { key: "アート", pattern: /美術|アート|芸術|絵画|陶芸|焼き物/, tags: ["アート"] },
  { key: "学べる", pattern: /博物館|資料館|学べ|学び|学習|勉強/, tags: ["学べる"] },
  { key: "買い物", pattern: /お土産|おみやげ|土産|買い物|ショッピング|物産/, tags: ["買い物"] },
  { key: "火山", pattern: /火山|噴火|溶岩|マグマ/, tags: ["火山"] },
  { key: "宇宙", pattern: /宇宙|ロケット/, tags: ["宇宙"] },
  { key: "平和学習", pattern: /戦争|平和|特攻|戦跡/, tags: ["平和学習"] },
  { key: "世界遺産", pattern: /世界遺産|世界文化遺産|世界自然遺産/, tags: ["世界遺産"] },
  { key: "デート", pattern: /デート|カップル|恋人|彼女と|彼氏と|記念日|ロマンチック|夫婦で/, tags: ["デート"] },
];

// 人物や出来事など、名前か説明文に出てくるかで探す言葉
const KEYWORDS: { pattern: RegExp; words: string[] }[] = [
  { pattern: /西郷/, words: ["西郷", "南洲", "西南戦争"] },
  { pattern: /大久保/, words: ["大久保"] },
  { pattern: /篤姫|天璋院/, words: ["篤姫", "天璋院"] },
  { pattern: /ザビエル|キリスト教/, words: ["ザビエル"] },
  { pattern: /龍馬/, words: ["龍馬"] },
  { pattern: /島津/, words: ["島津"] },
  { pattern: /ツル|鶴/, words: ["ツル"] },
  { pattern: /ウミガメ/, words: ["ウミガメ"] },
  { pattern: /カヌー|マングローブ/, words: ["マングローブ"] },
];

type Food = { key: string; pattern: RegExp; test: (r: RestaurantCandidate) => boolean };
const said = (r: RestaurantCandidate, re: RegExp) => re.test(`${r.name} ${r.description}`);
const FOODS: Food[] = [
  { key: "黒豚", pattern: /黒豚|とんかつ|しゃぶしゃぶ/, test: (r) => r.genre === "黒豚" || said(r, /黒豚/) },
  { key: "ラーメン", pattern: /ラーメン|らーめん|麺/, test: (r) => r.genre === "ラーメン" },
  { key: "海鮮", pattern: /海鮮|魚|刺身|寿司|鮨|かつお|カツオ|きびなご|かんぱち/, test: (r) => r.genre === "海鮮" },
  { key: "白熊", pattern: /白熊|しろくま|かき氷/, test: (r) => said(r, /白熊|黄熊/) },
  { key: "カフェ", pattern: /カフェ|喫茶|コーヒー|珈琲|お茶し|ひと休み|休憩/, test: (r) => r.genre === "カフェ" },
  { key: "甘いもの", pattern: /スイーツ|甘いもの|甘味|デザート|おやつ|餅|ケーキ/, test: (r) => r.genre === "スイーツ" },
  { key: "焼肉", pattern: /焼肉|焼き肉|黒牛|牛肉/, test: (r) => r.genre === "焼肉" || said(r, /焼肉/) },
  { key: "居酒屋", pattern: /居酒屋|焼酎|飲み屋|お酒|ビール|飲める(お?店|所|ところ)|飲みに/, test: (r) => r.genre === "居酒屋" || said(r, /焼酎|居酒屋/) },
  { key: "郷土料理", pattern: /郷土料理|名物|鹿児島らしい|ご当地|薩摩料理|地元の料理/, test: (r) => r.genre === "郷土料理" || r.tags.includes("鹿児島名物") },
  { key: "そうめん流し", pattern: /そうめん/, test: (r) => said(r, /そうめん/) },
  { key: "うなぎ", pattern: /うなぎ|鰻/, test: (r) => said(r, /うなぎ|鰻/) },
  { key: "鶏飯", pattern: /鶏飯|けいはん/, test: (r) => said(r, /鶏飯|けいはん/) },
];

const FOOD_WORDS = /グルメ|食事|食べ|飲食|ごはん|ご飯|ランチ|昼食|お昼|夕食|晩ごはん|ディナー|朝食|レストラン|食堂|カフェ|喫茶|居酒屋|お店/;
const TOUR_WORDS = /観光|スポット|見どころ|行き|行く|巡|遊|寄れ|寄り道|場所|散歩|散策|プラン|コース|楽しめ|過ごせ/;
const PLAN_WORDS = /プラン|コース|モデル|一日|1日|日帰り|半日|回れる|巡りたい|旅程/;

/* ---------- 質問の読み取り ---------- */

export type Intent = {
  place: Place | null;
  // 前の質問から引き継いだ場所（いまの質問に場所の言葉がないとき）
  placeInherited: boolean;
  city: boolean;
  wide: boolean;
  topics: Topic[];
  keywords: string[];
  foods: Food[];
  meal: "昼" | "夜" | null;
  rain: boolean;
  family: boolean;
  easy: boolean;
  noCar: boolean;
  closer: boolean;
  // 「〇〇の近くで」「〇〇のほかに」のように、その場所自体は除いて探している
  aroundOnly: boolean;
  other: boolean;
  minutes: number | null;
  wantsFood: boolean;
  wantsSpots: boolean;
};

const toHalfWidth = (s: string) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

function readMinutes(text: string): number | null {
  if (/半日/.test(text)) return 240;
  if (/一日|1日|日帰り/.test(text)) return 420;
  const hour = text.match(/(\d+(?:\.\d+)?)\s*時間(半)?/);
  if (hour) return Number(hour[1]) * 60 + (hour[2] ? 30 : 0);
  const minute = text.match(/(\d+)\s*分/);
  if (minute) return Number(minute[1]);
  if (/短時間|サクッと|さくっと|ちょっとだけ/.test(text)) return 60;
  return null;
}

// いちばん長く一致した地名を選ぶ（「鹿児島中央駅」が「中央駅」より優先）。同じ長さなら先に出てきたもの
function readPlace(text: string): Place | null {
  let best: { place: Place; length: number; index: number } | null = null;
  for (const place of PLACES) {
    for (const word of place.words) {
      const index = text.indexOf(word);
      if (index < 0) continue;
      if (!best || word.length > best.length || (word.length === best.length && index < best.index)) {
        best = { place, length: word.length, index };
      }
    }
  }
  return best?.place ?? null;
}

// 手元のデータにある場所の名前が質問に出てきたら、その周りを探す（「黎明館の近く」など）
const NAMED_PLACES = [
  ...landmarksData.flatMap((l) => [l.name, ...l.aliases].map((name) => ({ name, lat: l.lat, lng: l.lng }))),
  ...SPOTS.map((s) => ({ name: s.name.replace(/[（(].*$/, ""), lat: s.lat, lng: s.lng })),
].filter((p) => p.name.length >= 3).sort((a, b) => b.name.length - a.name.length);

function readNamedPlace(text: string): Place | null {
  if (!/近く|周辺|付近|あたり|そば|から/.test(text)) return null;
  const hit = NAMED_PLACES.find((p) => text.includes(p.name));
  return hit ? near(hit.name, [hit.name], hit.lat, hit.lng, 1.5) : null;
}

// 「桜島を見たい」は、桜島の中ではなく、桜島が見える場所を探している
const VIEW_OF_SAKURAJIMA = /桜島[をがの](.{0,8})(見|眺|望|撮|写真|景色)/;

function readOne(raw: string): Intent {
  const original = toHalfWidth(raw.normalize("NFKC"));
  const viewOfSakurajima = VIEW_OF_SAKURAJIMA.test(original);
  const text = viewOfSakurajima ? original.replace("桜島", "絶景") : original;
  const plain = text.replace(PLACE_NAMES, "");
  const place = readPlace(text) ?? readNamedPlace(text);
  const foods = FOODS.filter((f) => f.pattern.test(text));
  const topics = TOPICS.filter((t) => t.pattern.test(plain));
  const keywords = KEYWORDS.filter((k) => k.pattern.test(text)).flatMap((k) => k.words);
  const plan = PLAN_WORDS.test(text);
  const wantsFood = foods.length > 0 || FOOD_WORDS.test(text);
  return {
    place,
    placeInherited: false,
    city: CITY.words.some((w) => text.includes(w)),
    wide: /県内|鹿児島県|ドライブ|離島|遠出/.test(text),
    topics,
    keywords,
    foods,
    meal: /ランチ|昼/.test(plain) ? "昼" : /ディナー|夜|晩|夕食/.test(plain) ? "夜" : null,
    rain: /雨|屋内|室内|天気が悪|悪天候|濡れ|涼しい場所/.test(plain),
    family: /家族|子連れ|子供|子ども|こども|キッズ|ファミリー|赤ちゃん|幼児|小学生|孫/.test(plain),
    easy: /歩かず|歩かない|歩けない|高齢|年配|両親|祖父|祖母|おじいちゃん|おばあちゃん|車椅子|車いす|ベビーカー|足が悪/.test(plain),
    noCar: /車なし|車がな|車を使わ|電車|市電|バスで|徒歩|歩いて行|公共交通|レンタカーなし/.test(plain),
    closer: /もっと近|もう少し近|近いところ|近い場所|近場/.test(plain),
    aroundOnly: /の?(近く|そば|周辺|付近|あと|後|ほか|他)/.test(plain) || /から近い/.test(plain),
    other: /ほかに|他に|ほかの|他の|別の|それ以外|もっと教えて/.test(plain),
    minutes: readMinutes(text),
    wantsFood: wantsFood || plan,
    wantsSpots: !wantsFood || plan || topics.length > 0 || keywords.length > 0 || (TOUR_WORDS.test(plain) && !/お店|食べ/.test(plain)),
  };
}

// 会話の流れを読む。いまの質問を優先し、書かれていない場所・同行者・移動手段は前の質問から引き継ぐ
export function readIntent(userTexts: string[]): Intent {
  const turns = userTexts.slice(-4).map(readOne);
  const now = turns[turns.length - 1] ?? readOne("");
  const before = turns.slice(0, -1).reverse();
  const intent = { ...now };
  if (!now.place && !now.city && !now.wide) {
    const previous = before.find((t) => t.place || t.city || t.wide);
    if (previous) {
      intent.place = previous.place;
      intent.city = previous.city;
      intent.wide = previous.wide;
      intent.placeInherited = previous.place !== null;
    }
  }
  intent.family ||= before.some((t) => t.family);
  intent.easy ||= before.some((t) => t.easy);
  intent.noCar ||= before.some((t) => t.noCar);
  // 「もっと近いところは？」のように中身のない続きの質問では、探しているものも引き継ぐ
  const vague = now.topics.length === 0 && now.foods.length === 0 && now.keywords.length === 0 && !now.rain && !now.family;
  if (vague && (now.closer || now.other) && before[0]) {
    const p = before[0];
    intent.topics = p.topics;
    intent.keywords = p.keywords;
    intent.foods = p.foods;
    intent.meal = now.meal ?? p.meal;
    intent.rain = p.rain;
    intent.minutes = now.minutes ?? p.minutes;
    intent.wantsFood = p.wantsFood;
    intent.wantsSpots = p.wantsSpots;
  }
  return intent;
}

/* ---------- 点数 ---------- */

export type Situation = {
  // すでに紹介した場所（「ほかには？」と聞かれたら外す）
  shown?: Set<string>;
  // 今から出かける話のときの、日本時間の時刻と雨の予報
  hour?: number;
  month?: number;
  rainingNow?: boolean;
};

function placeScore(item: Item, intent: Intent): number {
  const { place } = intent;
  if (place) {
    if (!place.match(item)) return -60;
    if (!place.center || !place.radiusKm) return 25;
    const d = distanceKm(item, place.center) / place.radiusKm;
    return 25 + (1 - d) * (intent.closer ? 30 : 8);
  }
  if (intent.wide) return REMOTE_ISLANDS.has(item.region) ? -12 : inCity(item) ? -4 : 12;
  if (inCity(item)) return 12;
  if (intent.city) return -60;
  // 場所の指定がなければ、市内から行きやすい順
  return REMOTE_ISLANDS.has(item.region) ? -14 : -4;
}

function scoreSpot(s: SpotCandidate, intent: Intent, situation: Situation): number {
  let score = s.popularity * 7 + placeScore(s, intent);
  const has = (tag: string) => s.tags.includes(tag);
  const text = `${s.name} ${s.description}`;

  for (const t of intent.topics) score += t.tags.some(has) ? 26 : -14;
  if (intent.keywords.length > 0) {
    const inName = intent.keywords.some((w) => s.name.includes(w));
    score += inName ? 40 : intent.keywords.some((w) => text.includes(w)) ? 28 : -10;
  }
  if (intent.rain || situation.rainingNow) score += s.indoor === "屋内" ? 24 : s.indoor === "一部屋内" ? 0 : -80;
  if (intent.family) {
    score += has("家族向け") ? 26 : -16;
    // 見るだけの施設より、動物や外遊びのある場所を少し先にする
    if (has("家族向け") && (has("動物") || has("自然") || has("海水浴"))) score += 8;
  }
  // 海水浴の季節でなければ、聞かれたときだけ薦める
  if (situation.month != null && (situation.month < 7 || situation.month > 8) && has("海水浴") && !intent.topics.some((t) => t.key === "海水浴")) score -= 30;
  // 「仙巌園の近くで」と聞かれたら、仙巌園そのものは外す
  if (intent.aroundOnly && intent.place?.words.some((w) => s.name.startsWith(w))) score -= 80;
  if (intent.easy) score += has("歩きやすい") ? 16 : has("体力が必要") ? -50 : -4;
  if (intent.noCar) score += has("公共交通") ? 12 : -45;
  if (intent.minutes) {
    if (s.minutes > intent.minutes) score -= 80;
    // 半日以上あるときは、立ち寄り先よりも、ゆっくり過ごせる場所を先にする
    else if (intent.minutes >= 180) score += s.minutes >= 90 ? 12 : s.minutes >= 60 ? 6 : 0;
  }
  if (situation.hour != null && (situation.hour >= 17 || situation.hour < 5)) score += has("夕方・夜") ? 24 : -20;
  if (intent.other && situation.shown?.has(s.name)) score -= 60;
  return score;
}

const DINNER_GENRES = new Set(["黒豚", "郷土料理", "焼肉", "居酒屋", "海鮮"]);

function scoreRestaurant(r: RestaurantCandidate, intent: Intent, situation: Situation): number {
  let score = r.popularity * 5 + placeScore(r, intent);
  for (const f of intent.foods) score += f.test(r) ? 34 : -14;
  const light = r.genre === "カフェ" || r.genre === "スイーツ";
  if (intent.meal === "昼") score += r.tags.includes("ランチ") ? 12 : light ? -6 : -2;
  if (intent.meal === "夜") score += r.tags.includes("ディナー") ? 14 : DINNER_GENRES.has(r.genre) ? 4 : light ? -20 : -4;
  if (intent.family) score += r.tags.includes("家族向け") ? 22 : r.genre === "居酒屋" ? -40 : 0;
  if (intent.minutes && intent.minutes <= 60) score += r.tags.includes("短時間") ? 8 : 0;
  if (intent.other && situation.shown?.has(r.name)) score -= 60;
  return score;
}

const byScore = <T,>(items: T[], score: (item: T) => number) =>
  items.map((item, index) => ({ item, index, score: score(item) })).sort((a, b) => b.score - a.score || a.index - b.index);

// 上位から取る。条件に大きく反するもの（別の地域・雨の日の屋外など）は、件数が足りなくても入れない
function pick<T>(ranked: { item: T; score: number }[], limit: number, floor: number): T[] {
  return ranked.filter((r) => r.score > floor).slice(0, limit).map((r) => r.item);
}

export type Recommendation = {
  intent: Intent;
  summary: string;
  spots: SpotCandidate[];
  restaurants: RestaurantCandidate[];
};

export function recommend(userTexts: string[], situation: Situation = {}): Recommendation {
  const intent = readIntent(userTexts);
  const spotLimit = intent.wantsSpots ? 14 : 4;
  const restaurantLimit = intent.wantsFood ? (intent.wantsSpots ? 8 : 14) : 0;
  return {
    intent,
    summary: summarize(intent),
    spots: pick(byScore(SPOTS, (s) => scoreSpot(s, intent, situation)), spotLimit, 0),
    restaurants: pick(byScore(RESTAURANTS, (r) => scoreRestaurant(r, intent, situation)), restaurantLimit, 0),
  };
}

function summarize(i: Intent): string {
  const conditions = [
    i.rain && "雨でも行ける",
    i.family && "子ども連れ",
    i.easy && "あまり歩かない",
    i.noCar && "車を使わない",
    i.closer && "なるべく近い",
    i.other && "まだ紹介していない場所",
    ...i.topics.map((t) => t.key),
    ...i.foods.map((f) => f.key),
    i.meal && `${i.meal}の食事`,
  ].filter(Boolean);
  return [
    i.place ? `場所: ${i.place.label}${i.placeInherited ? "（前の質問から）" : ""}` : i.city ? "場所: 鹿児島市" : "",
    conditions.length ? `条件: ${conditions.join("・")}` : "",
    i.minutes ? `時間: 約${i.minutes}分` : "",
  ].filter(Boolean).join(" / ");
}
