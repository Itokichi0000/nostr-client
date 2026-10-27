// 投稿の見た目の選べるところ：投稿の下のボタン（返信・リポスト・リアクション・Zap）の形と、投稿の枠。
// 設定 → 見た目 で選ぶ（prefs.actionStyle・prefs.postFrame）。絵や部品は components/note/ActionFace.tsx と PostFrame.tsx

/** 投稿の下のボタンの形 */
export type ActionStyleId = "simple" | "pastel" | "smiley" | "sticker" | "puff" | "candy";
export const ACTION_STYLES: { id: ActionStyleId; label: string; hint: string }[] = [
  { id: "pastel", label: "ぷっくりパステル", hint: "淡いカプセル。押すと色がぎゅっと濃くなる" },
  { id: "smiley", label: "にっこり", hint: "アイコンに小さな顔。押すと染まって頬が赤くなる" },
  { id: "sticker", label: "ステッカー", hint: "太い線のシールを、少し傾けてぺたっと" },
  { id: "puff", label: "けむり", hint: "のろしのけむりの形。押すとけむりが上がる" },
  { id: "candy", label: "キャンディ", hint: "つやのあるあめ玉。数は右上のバッジに" },
  { id: "simple", label: "すっきり", hint: "線のアイコンだけ（前の形）" },
];
export const DEFAULT_ACTION_STYLE: ActionStyleId = "pastel";

/** 投稿の枠 */
export type PostFrameId = "line" | "card" | "color" | "tint" | "tape";
export const POST_FRAMES: { id: PostFrameId; label: string; hint: string }[] = [
  { id: "color", label: "その人の色", hint: "カードの左に、人ごとに決まる色の帯" },
  { id: "tint", label: "ふんわり色", hint: "カードを、その人の色でうすく塗る" },
  { id: "tape", label: "マスキングテープ", hint: "その人の色のテープでカードを留める" },
  { id: "card", label: "白いカード", hint: "角の丸いカードを並べる" },
  { id: "line", label: "線で区切る", hint: "カードにしない（前の形）" },
];
export const DEFAULT_POST_FRAME: PostFrameId = "color";

export const isActionStyle = (v: unknown): v is ActionStyleId => ACTION_STYLES.some((s) => s.id === v);
export const isPostFrame = (v: unknown): v is PostFrameId => POST_FRAMES.some((f) => f.id === v);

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
  { id: "flame", label: "炎のオレンジ", colors: ["#ffd166", "#ffa53d", "#ff7a2f", "#ff5a1f"] },
  { id: "accent", label: "アクセントの色" },
  { id: "insta", label: "夕焼け", colors: ["#ffd166", "#ff8a3d", "#ff5268", "#d6337f"] },
  { id: "rainbow", label: "にじ", colors: ["#ff8fab", "#ffd166", "#6fcf97", "#4cc9f0", "#b388ff"] },
  { id: "person", label: "その人の色" },
];
export const DEFAULT_STORY_RING: StoryRingColorId = "flame";

/** 輪の太さ（大きさ 70 のときの線の太さ） */
export type StoryRingWidthId = "thin" | "normal" | "thick";
export const STORY_RING_WIDTHS: { id: StoryRingWidthId; label: string; px: number }[] = [
  { id: "thin", label: "細い", px: 2 },
  { id: "normal", label: "ふつう", px: 3 },
  { id: "thick", label: "太い", px: 4.5 },
];

/** もう見た人の輪 */
export type StorySeenId = "gray" | "faded" | "none";
export const STORY_SEEN_STYLES: { id: StorySeenId; label: string }[] = [
  { id: "gray", label: "灰色の細い輪" },
  { id: "faded", label: "うすい同じ色" },
  { id: "none", label: "輪を出さない" },
];

/** 親しい友達だけのけむりの輪 */
export type StoryCloseId = "green" | "same";
export const STORY_CLOSE_STYLES: { id: StoryCloseId; label: string }[] = [
  { id: "green", label: "緑（Instagram と同じ）" },
  { id: "same", label: "ほかと同じ色" },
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
