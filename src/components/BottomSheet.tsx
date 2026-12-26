"use client";

import { useRef, useState, type PointerEvent, type ReactNode } from "react";

export type SheetSize = "peek" | "half" | "full";

// スマホで地図の上に重ねる引き出し。つまみを上下に動かすか、押して大きさを変える
export const SHEET_HEIGHT: Record<SheetSize, string> = {
  peek: "76px",
  half: "58%",
  full: "calc(100% - 10px)",
};
const ORDER: SheetSize[] = ["peek", "half", "full"];
const PEEK_PX = 76;

export function BottomSheet({
  size,
  onSizeChange,
  header,
  children,
}: {
  size: SheetSize;
  onSizeChange: (size: SheetSize) => void;
  header: ReactNode;
  children: ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; startHeight: number; lastY: number; lastTime: number; velocity: number; moved: boolean } | null>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  const start = (e: PointerEvent<HTMLButtonElement>) => {
    if (!sheetRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startY: e.clientY,
      startHeight: sheetRef.current.offsetHeight,
      lastY: e.clientY,
      lastTime: e.timeStamp,
      velocity: 0,
      moved: false,
    };
  };

  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const parent = sheetRef.current?.parentElement;
    if (!drag || !parent) return;
    const dy = drag.startY - e.clientY;
    if (Math.abs(dy) > 4) drag.moved = true;
    const dt = e.timeStamp - drag.lastTime;
    if (dt > 0) drag.velocity = (drag.lastY - e.clientY) / dt;
    drag.lastY = e.clientY;
    drag.lastTime = e.timeStamp;
    if (drag.moved) setDragHeight(Math.max(PEEK_PX, Math.min(parent.clientHeight - 10, drag.startHeight + dy)));
  };

  const end = () => {
    const drag = dragRef.current;
    const parent = sheetRef.current?.parentElement;
    dragRef.current = null;
    if (!drag || !parent || !drag.moved || dragHeight == null) {
      setDragHeight(null);
      return;
    }
    const total = parent.clientHeight;
    const heights = [PEEK_PX, total * 0.58, total - 10];
    // 払った勢いのぶんだけ先の位置で、いちばん近い大きさに止める
    const target = dragHeight + drag.velocity * 160;
    const nearest = heights.reduce((best, h, i) => (Math.abs(h - target) < Math.abs(heights[best] - target) ? i : best), 0);
    setDragHeight(null);
    onSizeChange(ORDER[nearest]);
    justDraggedRef.current = true;
  };

  // 引いた直後に届くクリックでは大きさを変えない
  const justDraggedRef = useRef(false);
  const toggle = () => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    onSizeChange(size === "peek" ? "half" : size === "half" ? "full" : "half");
  };

  return (
    <div
      ref={sheetRef}
      className={`absolute inset-x-0 bottom-0 z-20 flex flex-col overflow-hidden rounded-t-[14px] border-t border-line bg-surface shadow-[0_-2px_10px_rgba(43,41,38,0.14)] ${dragHeight == null ? "sheet-move" : ""}`}
      style={{ height: dragHeight ?? SHEET_HEIGHT[size] }}
    >
      <button
        type="button"
        aria-label={size === "full" ? "一覧を小さくする" : "一覧を広げる"}
        aria-expanded={size !== "peek"}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onClick={toggle}
        className="flex h-6 w-full shrink-0 cursor-grab touch-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <span className="h-1 w-10 rounded-full bg-line-strong/60" />
      </button>
      {header}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
