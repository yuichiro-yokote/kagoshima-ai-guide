import { describe, expect, it } from "vitest";
import cases from "./recommend-cases.json";
import { recommend } from "@/lib/recommend";

// 上位5件に、合う場所（want）が min 件以上あり、合わない場所（ng）が1件もないこと。
// 合う・合わないは場所の名前と地域で決めてあり、データに付けた特徴（タグ）は判定に使わない。
describe("推薦候補の上位5件", () => {
  it.each(cases.map((c, i) => ({ ...c, title: `${i + 1}. ${c.q.join(" → ")}` })))("$title", (c) => {
    const result = recommend(c.q);
    const top = (c.kind === "spot" ? result.spots : result.restaurants).slice(0, 5);
    const names = top.map((t) => t.name);
    const hits = names.filter((n) => c.want.some((w) => n.includes(w)));
    const bad = top.filter((t) => c.ng.some((n) => `${t.name} ${t.region} ${t.area}`.includes(n))).map((t) => t.name);
    expect(bad, `上位: ${names.join("、")}`).toEqual([]);
    expect(hits.length, `上位: ${names.join("、")}`).toBeGreaterThanOrEqual(c.min);
  });
});
