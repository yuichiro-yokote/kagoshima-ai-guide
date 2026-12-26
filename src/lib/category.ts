// スポットの種類ごとの色。地図のピン（インラインスタイル）とカードの番号で同じ値を使う
export const CATEGORY_COLOR: Record<string, string> = {
  観光: "#1e5a7a",
  文化財: "#1e5a7a",
  展望: "#2f6b4f",
  飲食: "#a8500f",
  買い物: "#6a4a86",
};
export const categoryColor = (category: string | undefined) => CATEGORY_COLOR[category ?? ""] ?? CATEGORY_COLOR["観光"];
