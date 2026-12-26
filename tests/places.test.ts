import { describe, expect, it } from "vitest";
import { isSamePlaceName } from "@/lib/places";

describe("Googleの検索結果が同じ場所か", () => {
  it.each([
    ["照國神社", "照国神社"],
    ["仙巌園", "名勝 仙巌園"],
    ["城山（城山展望台・城山自然遊歩道）", "城山 展望台"],
    ["いおワールドかごしま水族館", "かごしま水族館"],
    ["黒かつ亭 天文館店", "黒かつ亭天文館"],
    ["国民宿舎レインボー桜島・マグマ温泉", "国民宿舎 レインボー桜島"],
  ])("%s と %s は同じ", (a, b) => expect(isSamePlaceName(a, b)).toBe(true));

  it.each([
    ["城山展望台", "西郷隆盛銅像"],
    ["天文館むじゃき", "黒かつ亭 天文館店"],
    ["維新ふるさと館", "鹿児島中央駅"],
    ["鹿児島県立博物館", "照国神社"],
  ])("%s と %s は別", (a, b) => expect(isSamePlaceName(a, b)).toBe(false));
});
