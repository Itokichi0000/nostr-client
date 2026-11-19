// 投稿の見た目（並べ方・枠・ボタン・スタンプ・リポスト）。2026-11-16 から、着せ替え（theme/skins.ts）で決まる：
// ポップの仲間は "pop"（太い線とずらした影）、「いつもの」は "mochi"（厚みのあるぷっくり）。前の細かい選び方と 7 つのデザインはやめた（10-91 章）。
// 絵や部品は components/note/ActionFace.tsx・PostFrame.tsx・ReactionChips.tsx

// "flat"（2026-11-19）：飾りなし。区切り線のリスト・枠のないボタン（設定 → 色と投稿の見た目 → 画面ごと。theme/uiStyle.ts）
export type ActionStyleId = "mochi" | "pop" | "flat";
export type PostFrameId = "mochi" | "pop" | "flat";
export type PostLayoutId = "mochi" | "pop" | "flat";
export type ReactionStyleId = "mochi" | "pop" | "flat";
export type RepostStyleId = "smoke";

/** 投稿の見た目の組 */
export type PostLook = { layout: PostLayoutId; frame: PostFrameId; action: ActionStyleId; reaction: ReactionStyleId; repost: RepostStyleId };

export const POP_LOOK: PostLook = { layout: "pop", frame: "pop", action: "pop", reaction: "pop", repost: "smoke" };
export const MOCHI_LOOK: PostLook = { layout: "mochi", frame: "mochi", action: "mochi", reaction: "mochi", repost: "smoke" };

/** 操作ごとの色（アクセントの色を変えても変わらない）。返信は空、リポストは緑、リアクションは赤、Zap はビットコインの橙 */
export const ACTION_COLORS = { reply: "#2f8cf0", repost: "#17b26a", react: "#ff5268", zap: "#f7931a" } as const;
export type ActionKind = keyof typeof ACTION_COLORS | "more";

/** ステッカー・キャンディの淡い色（影・あめ玉の明るい側） */
export const ACTION_PASTELS: Record<ActionKind, string> = {
  reply: "#bcdcff",
  repost: "#b7ecd0",
  react: "#ffc4cf",
  zap: "#ffd9a8",
  more: "#e3dcec",
};

/**
 * 人ごとの色（公開鍵から決まる。いつも同じ人は同じ色）。ライト・ダークのどちらの地でも見える、少し明るめの色
 */
const PERSON_COLORS = ["#ff8fab", "#ffa94d", "#f6c343", "#6fcf97", "#4cc9f0", "#7aa2ff", "#b388ff", "#f78fd8", "#45d4c4", "#ff7b6b"];
export function personColor(pubkey: string): string {
  const n = parseInt(pubkey.slice(0, 8), 16);
  return PERSON_COLORS[(Number.isFinite(n) ? n : 0) % PERSON_COLORS.length];
}

/** けむり（ストーリー）の輪の色。まだ見ていない人の輪に使う */
export type StoryRingColorId = "flame" | "accent" | "insta" | "rainbow" | "person";
export const STORY_RING_COLORS: { id: StoryRingColorId; label: string; colors?: string[] }[] = [
  { id: "flame", label: "炎のオレンジ", colors: ["#ffd166", "#ffa53d", "#ff7a2f", "#ff5a1f"] }, // i18n-ignore
  { id: "accent", label: "アクセントの色" }, // i18n-ignore
  { id: "insta", label: "夕焼け", colors: ["#ffd166", "#ff8a3d", "#ff5268", "#d6337f"] }, // i18n-ignore
  { id: "rainbow", label: "にじ", colors: ["#ff8fab", "#ffd166", "#6fcf97", "#4cc9f0", "#b388ff"] }, // i18n-ignore
  { id: "person", label: "その人の色" }, // i18n-ignore
];
export const DEFAULT_STORY_RING: StoryRingColorId = "flame";

/** 輪の太さ（大きさ 70 のときの線の太さ） */
export type StoryRingWidthId = "thin" | "normal" | "thick";
export const STORY_RING_WIDTHS: { id: StoryRingWidthId; label: string; px: number }[] = [
  { id: "thin", label: "細い", px: 2 }, // i18n-ignore
  { id: "normal", label: "ふつう", px: 3 }, // i18n-ignore
  { id: "thick", label: "太い", px: 4.5 }, // i18n-ignore
];

/** もう見た人の輪 */
export type StorySeenId = "gray" | "faded" | "none";
export const STORY_SEEN_STYLES: { id: StorySeenId; label: string }[] = [
  { id: "gray", label: "灰色の細い輪" }, // i18n-ignore
  { id: "faded", label: "うすい同じ色" }, // i18n-ignore
  { id: "none", label: "輪を出さない" }, // i18n-ignore
];

/** 親しい友達だけのけむりの輪 */
export type StoryCloseId = "green" | "same";
export const STORY_CLOSE_STYLES: { id: StoryCloseId; label: string }[] = [
  { id: "green", label: "緑（Instagram と同じ）" }, // i18n-ignore
  { id: "same", label: "ほかと同じ色" }, // i18n-ignore
];

export type StoryRingLook = { color: StoryRingColorId; width: StoryRingWidthId; seen: StorySeenId; close: StoryCloseId };
export const DEFAULT_STORY_RING_LOOK: StoryRingLook = { color: DEFAULT_STORY_RING, width: "normal", seen: "gray", close: "green" };

/** 保存した値を読み直す（知らない値は初期値に） */
export function cleanStoryRingLook(v: unknown): StoryRingLook {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof StoryRingLook, unknown>>;
  const pick = <T extends string>(x: unknown, list: { id: T }[], d: T): T => (list.some((i) => i.id === x) ? (x as T) : d);
  return {
    color: pick(o.color, STORY_RING_COLORS, DEFAULT_STORY_RING_LOOK.color),
    width: pick(o.width, STORY_RING_WIDTHS, DEFAULT_STORY_RING_LOOK.width),
    seen: pick(o.seen, STORY_SEEN_STYLES, DEFAULT_STORY_RING_LOOK.seen),
    close: pick(o.close, STORY_CLOSE_STYLES, DEFAULT_STORY_RING_LOOK.close),
  };
}
