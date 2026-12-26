// 場所の名前の表記ゆれ（空白、かっこ書き、旧字体、「名勝」など）をそろえる
export function normalizePlaceName(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, "")
    .replace(/[\s・･「」『』“”"'’,、。&＆-]/g, "")
    .replace(/國/g, "国")
    .replace(/厳/g, "巌")
    .replace(/^(名勝|史跡|国民宿舎|道の駅|鹿児島市|鹿児島県)/, "");
}
