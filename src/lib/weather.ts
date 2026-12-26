// 鹿児島市の今日の天気（Open-Meteo）と、日本時間の現在時刻

export type TodayWeather = { code: number; temperature: number; maxTemperature: number; rainProbability: number; rainy: boolean };

const KAGOSHIMA = { latitude: "31.5966", longitude: "130.5571" };

export async function getTodayWeather(): Promise<TodayWeather | null> {
  try {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      ...KAGOSHIMA,
      current: "temperature_2m,weather_code",
      daily: "temperature_2m_max,precipitation_probability_max",
      timezone: "Asia/Tokyo",
      forecast_days: "1",
    }).toString();
    // 30分は同じ結果を使い回す
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), next: { revalidate: 1800 } });
    if (!res.ok) return null;
    const data = await res.json();
    const code = Number(data.current?.weather_code);
    const temperature = Number(data.current?.temperature_2m);
    const maxTemperature = Number(data.daily?.temperature_2m_max?.[0]);
    const rainProbability = Number(data.daily?.precipitation_probability_max?.[0]);
    if (![code, temperature, maxTemperature, rainProbability].every(Number.isFinite)) return null;
    return { code, temperature, maxTemperature, rainProbability, rainy: code >= 51 || rainProbability >= 60 };
  } catch {
    return null;
  }
}

// WMOの天気コードを短い日本語にする
export function weatherLabel(code: number): string {
  if (code === 0) return "快晴";
  if (code <= 2) return "晴れ";
  if (code === 3) return "くもり";
  if (code <= 48) return "霧";
  if (code <= 57) return "霧雨";
  if (code <= 67) return "雨";
  if (code <= 77) return "雪";
  if (code <= 82) return "にわか雨";
  if (code <= 86) return "にわか雪";
  return "雷雨";
}

export function describeWeather(w: TodayWeather): string {
  return `いま${weatherLabel(w.code)}・${Math.round(w.temperature)}度、最高${Math.round(w.maxTemperature)}度、降水確率${w.rainProbability}%`;
}

export function japanNow(date = new Date()): { hour: number; month: number; label: string } {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    hour: Number(get("hour")),
    month: Number(get("month")),
    label: `${get("year")}年${get("month")}月${get("day")}日（${get("weekday")}）${get("hour")}時${get("minute")}分`,
  };
}
