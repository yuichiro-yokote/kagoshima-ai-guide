import type { ReactNode } from "react";
import type { Spot } from "@/components/Map";
import { MapPinIcon, UtensilsIcon, MountainIcon, BagIcon } from "@/components/Icons";
import { FOCUS_RING } from "@/components/ui";
import { categoryColor } from "@/lib/category";
import { localPhoto } from "@/lib/localPhotos";

// Googleマップで場所を開くURL（公式のMaps URLs。キーも課金も不要）
export function googleMapsUrl(spot: Spot): string {
  const query = [spot.name, spot.address].filter(Boolean).join(" ") || `${spot.lat},${spot.lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

const CATEGORY_ICON: Record<string, typeof MapPinIcon> = { 飲食: UtensilsIcon, 展望: MountainIcon, 買い物: BagIcon };

type Props = {
  spot: Spot;
  // 地図のピンと同じ番号
  number?: number;
  category: string;
  selected: boolean;
  loading?: boolean;
  onSelect: () => void;
  onHover?: (hovering: boolean) => void;
  action?: ReactNode;
};

// 手元の写真があればそれを使い、なければGoogleの写真を出す（Googleの1日の取得回数を減らす）
function Photo({ spot, category, className }: { spot: Spot; category: string; className: string }) {
  const src = localPhoto(spot.name)?.src ?? spot.photoUrl;
  const CategoryIcon = CATEGORY_ICON[category] ?? MapPinIcon;
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" className={`${className} bg-ground object-cover`} />
  ) : (
    <div
      className={`${className} flex items-center justify-center`}
      style={{ background: `color-mix(in srgb, ${categoryColor(category)} 12%, white)`, color: categoryColor(category) }}
      aria-hidden="true"
    >
      <CategoryIcon size={32} />
    </div>
  );
}

function NumberBadge({ number, category, selected }: { number: number; category: string; selected: boolean }) {
  return (
    <span
      className="absolute left-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full border-2 border-white px-1 text-xs font-bold tabular-nums text-white"
      style={{ background: selected ? "var(--color-accent)" : categoryColor(category) }}
    >
      {number}
    </span>
  );
}

function Meta({ spot, category }: { spot: Spot; category: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-sub tabular-nums">
      {spot.rating != null && (
        <span className="font-bold text-ink">
          ★{spot.rating.toFixed(1)}
          <span className="ml-1 font-normal text-ink-sub">({spot.reviewCount?.toLocaleString()})</span>
        </span>
      )}
      <span>{category}</span>
      {spot.durationMinutes ? <span>目安{formatMinutes(spot.durationMinutes)}</span> : null}
    </p>
  );
}

export function formatMinutes(min: number): string {
  if (min < 60) return `${min}分`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h}時間${min % 60}分` : `${h}時間`;
}

function Credit({ spot }: { spot: Spot }) {
  const local = localPhoto(spot.name);
  if (local) return <PhotoCredit name={`${local.author} / ${local.license}`} uri={local.page} />;
  return spot.photoUrl && spot.photoAttribution ? <PhotoCredit {...spot.photoAttribution} /> : null;
}

function MapsLink({ spot }: { spot: Spot }) {
  return (
    <a
      href={googleMapsUrl(spot)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${spot.name}をGoogleマップで開く`}
      className={`relative z-10 inline-flex min-h-9 items-center rounded-ctl border border-line-strong px-2.5 text-xs font-medium text-ink hover:bg-ground transition-colors ${FOCUS_RING}`}
    >
      Googleマップ
    </a>
  );
}

// 横に並べるカード（チャットの回答の下）。カード全体を押すと地図のピンを開く
export function SpotCard({ spot, number, category, selected, loading, onSelect, onHover, action }: Props) {
  return (
    <li
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      className={`relative flex w-[244px] flex-col overflow-hidden rounded-panel border bg-surface transition-colors ${
        selected ? "border-accent" : "border-line hover:border-line-strong"
      }`}
    >
      {loading ? <div className="skeleton h-[132px] w-full" /> : <Photo spot={spot} category={category} className="h-[132px] w-full" />}
      {number != null && <NumberBadge number={number} category={category} selected={selected} />}
      <div className="flex flex-1 flex-col gap-1 p-3">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className={`line-clamp-2 text-left text-sm font-bold leading-snug text-ink after:absolute after:inset-0 after:content-[''] ${FOCUS_RING}`}
        >
          {spot.name}
        </button>
        {loading ? <div className="skeleton h-3 w-28 rounded-chip" /> : <Meta spot={spot} category={category} />}
        {spot.description && <p className="line-clamp-2 text-xs leading-relaxed text-ink-sub">{spot.description}</p>}
        {!loading && <Credit spot={spot} />}
        <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
          {action && <div className="relative z-10">{action}</div>}
          <MapsLink spot={spot} />
        </div>
      </div>
    </li>
  );
}

// 縦に並べる行（経路沿いのスポット）
export function SpotListItem({ spot, number, category, selected, onSelect, onHover, action }: Props) {
  return (
    <li
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      className={`relative flex gap-3 overflow-hidden rounded-panel border bg-surface p-2.5 transition-colors ${
        selected ? "border-accent" : "border-line hover:border-line-strong"
      }`}
    >
      <div className="relative shrink-0 self-start">
        <Photo spot={spot} category={category} className="h-[104px] w-[104px] rounded-ctl" />
        {number != null && <NumberBadge number={number} category={category} selected={selected} />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className={`line-clamp-2 text-left text-sm font-bold leading-snug text-ink after:absolute after:inset-0 after:content-[''] ${FOCUS_RING}`}
        >
          {spot.name}
        </button>
        <Meta spot={spot} category={category} />
        {spot.detail && <p className="line-clamp-2 text-xs leading-relaxed text-ink-sub">{spot.detail}</p>}
        <Credit spot={spot} />
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {action && <div className="relative z-10">{action}</div>}
          <MapsLink spot={spot} />
        </div>
      </div>
    </li>
  );
}

// 写真の投稿者の表示（Google Placesの写真は、写真のすぐ近くに投稿者を出す決まり）
export function PhotoCredit({ name, uri }: { name: string; uri?: string }) {
  return (
    <p className="relative z-10 w-fit max-w-full truncate text-[11px] leading-snug text-ink-sub">
      写真:{" "}
      {uri ? (
        <a href={uri} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 hover:text-ink ${FOCUS_RING}`}>
          {name}
        </a>
      ) : (
        name
      )}
    </p>
  );
}

// 評価・写真がGoogle由来であることの表示。Googleの指定どおり、文字は「Google Maps」をそのまま（翻訳・大文字小文字の変更なし）
export function GoogleMapsAttribution({ className = "" }: { className?: string }) {
  return (
    <p className={`py-1.5 text-right text-xs text-ink-sub ${className}`}>
      評価・写真: <span translate="no" className="attr-google-maps">Google Maps</span>
    </p>
  );
}

// 一覧に評価かGoogleの写真が1件でもあるか（あるときだけ出典を出す）
export function hasGoogleContent(spots: Spot[]): boolean {
  return spots.some((s) => s.rating != null || (s.photoUrl && !localPhoto(s.name)));
}
