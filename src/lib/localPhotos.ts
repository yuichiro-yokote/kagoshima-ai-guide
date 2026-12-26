import photosData from "@/data/photos.json";
import { normalizePlaceName } from "@/lib/placeName";

// 定番スポットの写真（Wikimedia Commons。作者と使用条件は画面と CREDITS.md に出す）
export type LocalPhoto = { src: string; author: string; license: string; page: string };

const photos = new Map(
  Object.entries(photosData as Record<string, LocalPhoto>).map(([name, photo]) => [normalizePlaceName(name), photo]),
);

export function localPhoto(name: string): LocalPhoto | undefined {
  return photos.get(normalizePlaceName(name));
}
