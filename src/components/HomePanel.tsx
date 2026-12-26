"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Spot } from "@/components/Map";
import {
  BagIcon, ClockIcon, LandmarkIcon, MountainIcon, OnsenIcon, RouteIcon, UmbrellaIcon, UsersIcon, UtensilsIcon, ChevronRightIcon,
} from "@/components/Icons";
import { PhotoCredit } from "@/components/SpotCard";
import { FOCUS_RING } from "@/components/ui";
import { localPhoto } from "@/lib/localPhotos";

type Weather = { label: string; temperature: number; maxTemperature: number; rainProbability: number; rainy: boolean };

const PURPOSES: { label: string; question: string; icon: ReactNode }[] = [
  { label: "グルメ", question: "鹿児島らしいごはんが食べられるお店は？", icon: <UtensilsIcon size={20} /> },
  { label: "絶景", question: "桜島がきれいに見える場所は？", icon: <MountainIcon size={20} /> },
  { label: "歴史", question: "歴史を感じられる場所を教えて", icon: <LandmarkIcon size={20} /> },
  { label: "温泉", question: "温泉に入れる場所は？", icon: <OnsenIcon size={20} /> },
  { label: "雨の日", question: "雨の日でも楽しめる場所は？", icon: <UmbrellaIcon size={20} /> },
  { label: "子連れ", question: "子どもと一緒に楽しめる場所は？", icon: <UsersIcon size={20} /> },
  { label: "お土産", question: "お土産を買える場所は？", icon: <BagIcon size={20} /> },
  { label: "半日コース", question: "鹿児島市内を半日で回るコースを考えて", icon: <ClockIcon size={20} /> },
];

// 会話を始める前の画面。目的のボタンと、写真つきの定番スポット
export function HomePanel({
  featured,
  onAsk,
  onSelectSpot,
  onOpenRoute,
}: {
  featured: Spot[];
  onAsk: (question: string) => void;
  onSelectSpot: (spot: Spot) => void;
  onOpenRoute: () => void;
}) {
  const [weather, setWeather] = useState<Weather | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/weather")
      .then((r) => (r.ok ? r.json() : null))
      .then((w) => { if (alive) setWeather(w); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const withPhoto = featured.filter((s) => localPhoto(s.name));

  return (
    <div className="space-y-6 pb-2">
      <div>
        <h2 className="text-xl font-bold leading-snug text-ink">鹿児島で、どこへ行きますか？</h2>
        <p className="mt-1 text-sm text-ink-sub">
          行きたい場所や気分を入力すると、AIが地図つきで案内します。
        </p>
        {/* 天気が届いても下の並びが動かないよう、1行ぶんの高さを先に取っておく */}
        <p className="mt-2 min-h-5 text-xs text-ink-sub tabular-nums">
          {weather && (
            <>
              今日の鹿児島市: <span className="font-medium text-ink">{weather.label}　{weather.temperature}度</span>
              （最高{weather.maxTemperature}度・降水確率{weather.rainProbability}%）
              {weather.rainy && (
                <button type="button" onClick={() => onAsk("今日は雨です。屋内で楽しめる場所は？")} className={`ml-2 font-medium text-primary underline underline-offset-2 ${FOCUS_RING}`}>
                  雨でも行ける場所
                </button>
              )}
            </>
          )}
        </p>
      </div>

      <section aria-labelledby="home-purpose">
        <h3 id="home-purpose" className="mb-2 text-sm font-bold text-ink">目的から選ぶ</h3>
        <ul className="grid grid-cols-4 gap-2">
          {PURPOSES.map((p) => (
            <li key={p.label}>
              <button
                type="button"
                onClick={() => onAsk(p.question)}
                title={p.question}
                className={`flex h-[72px] w-full flex-col items-center justify-center gap-1.5 rounded-panel border border-line bg-surface text-xs font-medium text-ink transition-colors hover:border-primary hover:bg-primary-tint ${FOCUS_RING}`}
              >
                <span className="text-primary">{p.icon}</span>
                {p.label}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {withPhoto.length > 0 && (
        <section aria-labelledby="home-featured">
          <h3 id="home-featured" className="mb-2 text-sm font-bold text-ink">定番スポット</h3>
          <ul className="card-rail -mx-4 scroll-px-4 px-4">
            {withPhoto.map((s) => {
              const photo = localPhoto(s.name)!;
              return (
                <li key={s.name} className="relative w-[188px] overflow-hidden rounded-panel border border-line bg-surface transition-colors hover:border-line-strong">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.src} alt="" width={376} height={232} className="h-[116px] w-full bg-ground object-cover" />
                  <div className="space-y-0.5 p-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectSpot(s)}
                      className={`block w-full truncate text-left text-sm font-bold text-ink after:absolute after:inset-0 after:content-[''] ${FOCUS_RING}`}
                    >
                      {s.name}
                    </button>
                    <p className="line-clamp-2 min-h-[2.8em] text-xs leading-[1.4] text-ink-sub">{s.description}</p>
                    <PhotoCredit name={`${photo.author} / ${photo.license}`} uri={photo.page} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <button
        type="button"
        onClick={onOpenRoute}
        className={`flex w-full items-center gap-3 rounded-panel border border-line bg-surface p-3.5 text-left transition-colors hover:border-primary hover:bg-primary-tint ${FOCUS_RING}`}
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary"><RouteIcon size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">移動の途中で寄れる場所を探す</span>
          <span className="block text-xs text-ink-sub">出発地と目的地から、沿道のスポットを表示します</span>
        </span>
        <ChevronRightIcon className="shrink-0 text-ink-sub" />
      </button>

      <p className="text-xs text-ink-sub">回答は生成AIによるものです。営業時間や料金は公式サイトでご確認ください。</p>
    </div>
  );
}
