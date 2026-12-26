import landmarksData from "@/data/landmarks.json";
import featuredData from "@/data/featured_spots.json";
import spotsData from "@/data/kagoshima_spots.json";
import restaurantsData from "@/data/kagoshima_restaurants.json";

// 手元のデータから場所の名前で座標を引く。
// 外部の地名検索（Photon・Nominatim）は混み合うと失敗するため、主要な場所はここで先に見つける。

export type LocalPlace = { name: string; lat: number; lng: number };
type Entry = LocalPlace & { keys: string[] };

// 表記ゆれ（全角・空白・旧字・「名勝」などの前置き）をそろえる
function normalize(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s・･]/g, "")
    .replace(/國/g, "国")
    .replace(/^(名勝|史跡)/, "");
}

const entries: Entry[] = [];
const seen = new Set<string>();

function add(name: string, lat: number | null | undefined, lng: number | null | undefined, aliases: string[] = []) {
  if (!lat || !lng) return;
  const key = normalize(name);
  if (!key || seen.has(key)) return;
  seen.add(key);
  entries.push({ name: name.trim(), lat, lng, keys: [key, ...aliases.map(normalize)] });
}

// 先に入れたものを優先する（同じ名前は最初の1件だけ）
for (const l of landmarksData) add(l.name, l.lat, l.lng, l.aliases);
for (const s of featuredData) add(s.name, s.lat, s.lng);
for (const s of spotsData as { name: string; lat?: number | null; lng?: number | null }[]) add(s.name, s.lat, s.lng);
for (const r of restaurantsData) add(r.name, r.lat, r.lng);

const toPlace = ({ name, lat, lng }: Entry): LocalPlace => ({ name, lat, lng });

// 名前か別名が完全に一致する場所
export function findLocalPlace(query: string): LocalPlace | null {
  const q = normalize(query);
  if (!q) return null;
  const hit = entries.find((e) => e.keys.includes(q));
  return hit ? toPlace(hit) : null;
}

// 入力途中の候補。完全一致、前方一致、部分一致の順に並べる
export function searchLocalPlaces(query: string, limit: number): LocalPlace[] {
  const q = normalize(query);
  if (!q) return [];
  const rank = (e: Entry) =>
    e.keys.includes(q) ? 0 : e.keys.some((k) => k.startsWith(q)) ? 1 : e.keys.some((k) => k.includes(q)) ? 2 : 3;
  return entries
    .map((e, index) => ({ e, index, r: rank(e) }))
    .filter(({ r }) => r < 3)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .slice(0, limit)
    .map(({ e }) => toPlace(e));
}
