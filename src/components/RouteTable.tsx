import { FOCUS_RING } from "@/components/ui";

export type RouteSummary = {
  distance: number;
  durations: { driving: number; cycling: number; foot: number };
};

// 経路の比較表。1行が1経路で、行全体が選択ボタン（名前のボタンを行の全面に伸ばして受ける。SpotRow と同じ方式）
export function RouteTable({
  routes,
  selectedIndex,
  onSelect,
}: {
  routes: RouteSummary[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const minutes = (sec: number) => Math.ceil(sec / 60);
  return (
    <div>
      <table className="w-full border-t border-line text-sm text-ink tabular-nums">
        <caption className="sr-only">経路ごとの距離と所要時間。行を選ぶと地図に表示する経路が切り替わります</caption>
        <thead>
          <tr className="border-b border-line text-xs text-ink-sub">
            <th scope="col" className="py-1.5 pl-3 pr-2 text-left font-normal">経路</th>
            <th scope="col" className="px-2 py-1.5 text-right font-normal">距離</th>
            <th scope="col" className="px-2 py-1.5 text-right font-normal">車</th>
            <th scope="col" className="px-2 py-1.5 text-right font-normal">自転車</th>
            <th scope="col" className="py-1.5 pl-2 pr-3 text-right font-normal">徒歩</th>
          </tr>
        </thead>
        <tbody>
          {routes.map((r, i) => {
            const selected = i === selectedIndex;
            return (
              <tr
                key={i}
                className={`relative border-b border-line transition-colors ${selected ? "bg-primary-tint" : "hover:bg-ground"}`}
              >
                <th scope="row" className="py-2.5 pl-3 pr-2 text-left font-normal">
                  {selected && <span className="absolute inset-y-0 left-0 w-0.5 bg-primary" aria-hidden="true" />}
                  <button
                    type="button"
                    onClick={() => onSelect(i)}
                    aria-pressed={selected}
                    className={`flex items-center gap-2 whitespace-nowrap font-bold after:absolute after:inset-0 after:content-[''] ${FOCUS_RING}`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? "border-primary" : "border-line-strong"}`}
                      aria-hidden="true"
                    >
                      {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
                    </span>
                    <span className={selected ? "text-primary" : undefined}>経路{i + 1}</span>
                  </button>
                </th>
                <Cell value={(r.distance / 1000).toFixed(1)} unit="km" bold />
                <Cell value={String(minutes(r.durations.driving))} unit="分" />
                <Cell value={String(minutes(r.durations.cycling))} unit="分" />
                <Cell value={String(minutes(r.durations.foot))} unit="分" last />
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-1.5 text-xs text-ink-sub">所要時間は目安です。自転車と徒歩は距離から計算しています。</p>
    </div>
  );
}

function Cell({ value, unit, bold, last }: { value: string; unit: string; bold?: boolean; last?: boolean }) {
  return (
    <td className={`py-2.5 text-right whitespace-nowrap ${last ? "pl-2 pr-3" : "px-2"}`}>
      <span className={bold ? "font-bold" : undefined}>{value}</span>
      <span className="ml-0.5 text-xs text-ink-sub">{unit}</span>
    </td>
  );
}
