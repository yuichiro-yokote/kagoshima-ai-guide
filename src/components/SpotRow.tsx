import type { ReactNode } from "react";
import type { Spot } from "@/components/Map";
import { MapPinIcon } from "@/components/Icons";
import { CHIP, FOCUS_RING } from "@/components/ui";

// スポット1件を1行で見せる（左にサムネイル、中央に名前・分類・評価・写真の出典、右に操作）。
// 行全体のクリックは名前のボタンを伸ばして受ける（出典のリンクや右の操作と入れ子にならないようにするため）。
export function SpotRow({
  spot,
  category,
  selected,
  onSelect,
  action,
}: {
  spot: Spot;
  category: string;
  selected: boolean;
  onSelect: () => void;
  action?: ReactNode;
}) {
  const credit = spot.photoUrl ? spot.photoAttribution : undefined;
  return (
    <li
      className={`relative flex items-start gap-3 border-b border-l-2 py-3 pl-2 pr-1 transition-colors hover:bg-ground ${
        selected ? "border-l-accent bg-ground" : "border-l-transparent"
      } border-b-line`}
    >
      {spot.photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={spot.photoUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-chip bg-ground object-cover" />
      ) : (
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-chip border border-line bg-ground text-line-strong" aria-hidden="true">
          <MapPinIcon size={20} />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          className={`block w-full truncate text-left text-sm font-bold text-ink after:absolute after:inset-0 after:content-[''] ${FOCUS_RING}`}
        >
          {spot.name}
        </button>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-sub tabular-nums">
          <span>{category}</span>
          {spot.durationMinutes ? <span>目安{spot.durationMinutes}分</span> : null}
          {spot.rating != null ? (
            <span className="text-ink">
              ★{spot.rating.toFixed(1)}
              <span className="ml-1 text-ink-sub">({spot.reviewCount?.toLocaleString()}件)</span>
            </span>
          ) : (
            <span>評価なし</span>
          )}
        </p>
        {spot.tags && spot.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {spot.tags.slice(0, 3).map((tag) => (
              <span key={tag} className={CHIP}>{tag}</span>
            ))}
          </div>
        )}
        {credit && <PhotoCredit name={credit.name} uri={credit.uri} />}
      </div>
      {action && <div className="relative z-10 shrink-0">{action}</div>}
    </li>
  );
}

// 写真の投稿者の表示（Google Placesの写真は、写真のすぐ近くに投稿者を出す決まり）
export function PhotoCredit({ name, uri }: { name: string; uri?: string }) {
  return (
    <p className="relative z-10 mt-1 break-words text-[11px] leading-snug text-ink-sub">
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
// 一覧の末尾に、同じ枠の中で出す。ロゴは使わず、スペースが限られるときに認められているテキストで表示する
export function GoogleMapsAttribution({ className = "" }: { className?: string }) {
  return (
    <p className={`py-2 text-right text-xs text-ink-sub ${className}`}>
      評価・写真: <span translate="no" className="attr-google-maps">Google Maps</span>
    </p>
  );
}

// 一覧に評価か写真が1件でもあるか（あるときだけ出典を出す）
export function hasGoogleContent(spots: Spot[]): boolean {
  return spots.some((s) => s.rating != null || s.photoUrl);
}
