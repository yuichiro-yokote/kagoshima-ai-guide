// Google Places の写真をサーバー経由で返す（APIキーをブラウザに出さないため）
const REF_PATTERN = /^[A-Za-z0-9_-]{10,1000}$/;
const ALLOWED_WIDTHS = new Set(["200", "300"]);

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const ref = searchParams.get("ref") ?? "";
  const w = searchParams.get("w") ?? "";

  if (!REF_PATTERN.test(ref) || !ALLOWED_WIDTHS.has(w)) {
    return Response.json({ error: "invalid parameters" }, { status: 400 });
  }

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return new Response(null, { status: 404 });

  const url = new URL("https://maps.googleapis.com/maps/api/place/photo");
  url.searchParams.set("maxwidth", w);
  url.searchParams.set("photo_reference", ref);
  url.searchParams.set("key", apiKey);

  try {
    // Googleは302で画像のURLへ飛ばす。fetchが自動で追従し、最終的な画像のバイトだけを受け取る
    const res = await fetch(url.toString(), {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok || !contentType.startsWith("image/")) {
      return new Response(null, { status: 404 });
    }

    const bytes = await res.arrayBuffer();
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        // Googleの規約上、長期保存は避ける。共有キャッシュ（CDN）には載せない
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
