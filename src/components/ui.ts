// 画面共通のクラス（色・角丸・影は globals.css の @theme のトークンだけを使う）

export const FOCUS_RING =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2";

// 塗りの主ボタン（影なし・角丸6px）。無効時は灰色の面
export const PRIMARY_BUTTON =
  "bg-primary text-white hover:bg-primary-hover active:bg-primary-hover " +
  "disabled:bg-line disabled:text-ink-sub disabled:cursor-not-allowed " +
  `transition-colors ${FOCUS_RING}`;

// 枠線の副ボタン
export const SECONDARY_BUTTON =
  "border border-line-strong bg-surface text-ink hover:bg-ground " +
  "disabled:border-line disabled:bg-ground disabled:text-ink-sub disabled:cursor-not-allowed " +
  `transition-colors ${FOCUS_RING}`;

// 入力欄・セレクト（白地・line-strongの枠・角丸6px・フォーカスは主色2px）
export const INPUT =
  "bg-surface text-ink border border-line-strong rounded-ctl " +
  "focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary " +
  "disabled:bg-ground disabled:text-ink-sub";

// チップ・タグはこの1種類だけ（無彩色の枠線・角丸4px）
export const CHIP = "text-xs rounded-chip border border-line text-ink-sub px-2 py-0.5";

// 待ち時間の文言（ゆっくり薄くなる。動きを減らす設定のときは止める。定義は globals.css）
export const LOADING_TEXT = "loading-text";

// ヘッダー背景の写真（差し替えるときはここだけ変える）
export const HEADER_IMAGE = "/header-bg.jpg";

// 押して選ぶ小さなボタン（絞り込み・続きの質問・時間の選択）。選択中は PILL_ON
const PILL_BASE = `inline-flex min-h-9 items-center rounded-full border px-3.5 text-[13px] font-medium transition-colors ${FOCUS_RING}`;
export const PILL = `${PILL_BASE} border-line-strong bg-surface text-ink hover:border-primary hover:bg-primary-tint`;
export const PILL_ON = `${PILL_BASE} border-primary bg-primary text-white`;

// カードの中の主な操作
export const CARD_BUTTON =
  "inline-flex min-h-9 items-center gap-1 rounded-ctl border border-primary px-2.5 text-xs font-medium text-primary " +
  "hover:bg-primary-tint disabled:border-line disabled:text-ink-sub disabled:hover:bg-transparent disabled:cursor-default " +
  `transition-colors ${FOCUS_RING}`;
