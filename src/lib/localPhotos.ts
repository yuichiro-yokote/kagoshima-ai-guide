import photosData from "@/data/photos.json";

// 定番スポットの写真（Wikimedia Commons。作者と使用条件は画面と CREDITS.md に出す）
export type LocalPhoto = { src: string; author: string; license: string; page: string };

const photos = photosData as Record<string, LocalPhoto>;

export function localPhoto(name: string): LocalPhoto | undefined {
  return photos[name];
}
