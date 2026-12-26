import { getTodayWeather, weatherLabel } from "@/lib/weather";

// 最初の画面に出す、鹿児島市の今日の天気
export async function GET() {
  const w = await getTodayWeather();
  if (!w) return Response.json({ error: "天気を取得できませんでした" }, { status: 502 });
  return Response.json({
    label: weatherLabel(w.code),
    temperature: Math.round(w.temperature),
    maxTemperature: Math.round(w.maxTemperature),
    rainProbability: w.rainProbability,
    rainy: w.rainy,
  });
}
