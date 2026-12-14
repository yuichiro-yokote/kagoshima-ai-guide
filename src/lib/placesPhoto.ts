// Google Places（旧API）の写真の出典表示。
// html_attributions は「<a href="...">投稿者名</a>」の形のHTML文字列で返る。
// HTMLとしては描画せず、名前とリンクだけを取り出して画面側で通常のaタグにする。

export type PhotoAttribution = { name: string; uri?: string };

const MAX_NAME_LENGTH = 60;

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeFromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeFromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function safeFromCodePoint(n: number): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
}

// リンク先はGoogleの投稿者ページ（maps.google.com / google.com 配下のhttps）だけ通す
function safeGoogleUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== "https:") return undefined;
    if (host !== "google.com" && !host.endsWith(".google.com")) return undefined;
    return u.toString();
  } catch {
    return undefined;
  }
}

export function parsePhotoAttribution(htmlAttributions: unknown): PhotoAttribution | undefined {
  if (!Array.isArray(htmlAttributions)) return undefined;
  for (const item of htmlAttributions) {
    if (typeof item !== "string") continue;
    const anchor = /<a\s[^>]*?href\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/i.exec(item);
    const rawName = anchor ? anchor[2] : item;
    const name = decodeEntities(rawName.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
    if (!name) continue;
    const uri = anchor ? safeGoogleUrl(decodeEntities(anchor[1])) : undefined;
    return uri ? { name, uri } : { name };
  }
  return undefined;
}

type PlacePhoto = { photo_reference?: string; html_attributions?: unknown };

// 検索結果の先頭の写真から、自サーバー経由の画像URLと出典を作る
export function buildPhoto(photo: PlacePhoto | undefined, width: 200 | 300): { photoUrl?: string; photoAttribution?: PhotoAttribution } {
  if (!photo?.photo_reference) return {};
  return {
    photoUrl: `/api/photo?ref=${encodeURIComponent(photo.photo_reference)}&w=${width}`,
    photoAttribution: parsePhotoAttribution(photo.html_attributions),
  };
}
