// 画面の言葉：名前（label）と説明（hint）は日本語のまま持ち、出すところで t(item.label) する（英語の訳は src/i18n/en/lib.ts）。
// 着せ替え（アプリ全体のデザイン。2026-11-16、10-91 章）。設定 → 色と投稿の見た目（/look）で選ぶ（prefs.skin）。
// 色（Palette のトークン）と、形（線の色と太さ・ずらした影・角の丸み・札の色・カードの塗り方・傾き）を 1 つにまとめる。
// ポップの仲間（pop・night・soft・colorful・sticker）は、太い線とずらした影で描く（components/skin/Pop.tsx）。
// 「いつもの」（classic）は、前のもちもち（厚みのあるぷっくりカード）
import { THEMES, type Palette, type ThemeMode } from "./themes";

export type SkinId = "pop" | "night" | "soft" | "colorful" | "sticker" | "classic";
export type SkinLine = "thin" | "normal" | "thick";
export type SkinCard = "auto" | "white" | "person";

/** 札・ボタンの塗りの色（線は ink。中の文字はいつも濃い色 hiText で読めるように、淡い・明るい色だけ） */
export type SkinHi = {
  /** 選んでいるタブ・下のメニューの選んでいるもの */
  tab: string;
  /** 時刻・返信先などの小さな札 */
  tag: string;
  /** 見出しのロゴの札と、その文字 */
  logo: string;
  logoText: string;
  /** 投稿のボタン（浮かせた丸） */
  fab: string;
  /** いいね・Zap・リポスト・返信を済ませたときの塗り */
  like: string;
  zap: string;
  repost: string;
  reply: string;
  /** 塗った札の上の文字 */
  hiText: string;
  /** Kemuri の輪（まだ見ていない人）。人ごとに順に使う */
  story: string[];
};

export type Skin = {
  id: SkinId;
  label: string;
  hint: string;
  /** 形の仲間：ポップ（太い線とずらした影）か、もちもち（いつもの） */
  family: "pop" | "mochi";
  /** 色。片方だけのものは、明るさの設定によらずその色（ポップの昼の仲間は、夜に「夜のポップ」を使う） */
  light?: Palette;
  dark?: Palette;
  /** 夜に使う着せ替え（明るさが夜のとき） */
  night?: SkinId;
  /** 線の色 */
  ink: string;
  /** カードの線の太さ（ふつう）。札・ボタンは 1 つ細く */
  line: number;
  /** ずらした影の長さ（右下へ） */
  shadow: number;
  /** ずらした影の色。人ごとに順に使う（夜のポップはネオンの 3 色） */
  shadowColors: string[];
  /** カードの角の丸み */
  radius: number;
  hi: SkinHi;
  /** 人ごとの色のカード（カラフルの初期値。設定のカードの色で変えられる） */
  personCards: boolean;
  /** 人ごとの色のカードの色 */
  cardColors: string[];
  /** カード・札を少し傾ける（ステッカー帳） */
  tilt: boolean;
  /** カードの上にテープ（ステッカー帳） */
  tape: boolean;
  /** 方眼の地（ステッカー帳。Web 版だけ） */
  grid: boolean;
};

const POP_CARDS = ["#ffe14d", "#ffc2df", "#b7f5a0", "#c7f0ff", "#ffd6a5", "#e2d4ff"];
const POP_STORY = ["#ff5ca8", "#4dd6ff", "#ffe14d", "#b7f5a0", "#c79bff"];

export const SKINS: Skin[] = [
  {
    id: "pop",
    label: "ポップ", // i18n-ignore
    hint: "元気な黄・ピンク・水色。太い線とずらした影", // i18n-ignore
    family: "pop",
    light: { page: "#fff5d6", panel: "#ffffff", chip: "#fff4dc", line: "#f1e1b3", fg: "#16131c", sub: "#5f5868", accent: "#ff3d8b", soft: "#ffe2ef", hot: "#ff3b5c", deep: "#d81b6a" },
    night: "night",
    ink: "#16131c",
    line: 3,
    shadow: 5,
    shadowColors: ["#16131c"],
    radius: 18,
    hi: { tab: "#ffe14d", tag: "#ffe14d", logo: "#ff5ca8", logoText: "#ffffff", fab: "#ffe14d", like: "#ff8cc0", zap: "#ffe14d", repost: "#b7f5a0", reply: "#c7f0ff", hiText: "#16131c", story: POP_STORY },
    personCards: false,
    cardColors: POP_CARDS,
    tilt: false,
    tape: false,
    grid: false,
  },
  {
    id: "night",
    label: "夜のポップ", // i18n-ignore
    hint: "深い紫の夜に、ネオンの影が光る", // i18n-ignore
    family: "pop",
    dark: { page: "#17112a", panel: "#271e41", chip: "#33285a", line: "#3f3368", fg: "#fff6e8", sub: "#bcb1d9", accent: "#ff5ca8", soft: "#4a2546", hot: "#ff6b8a", deep: "#ff8cc0" },
    ink: "#f3e8ff",
    line: 2.5,
    shadow: 5,
    shadowColors: ["#ff5ca8", "#4dd6ff", "#ffe14d"],
    radius: 18,
    hi: { tab: "#ffe14d", tag: "#4dd6ff", logo: "#ffe14d", logoText: "#16131c", fab: "#4dd6ff", like: "#ff8cc0", zap: "#ffe14d", repost: "#b7f5a0", reply: "#9fe6ff", hiText: "#16131c", story: POP_STORY },
    personCards: false,
    cardColors: POP_CARDS,
    tilt: false,
    tape: false,
    grid: false,
  },
  {
    id: "soft",
    label: "やわらか", // i18n-ignore
    hint: "細い線と淡いパステル。長く読んでも疲れない", // i18n-ignore
    family: "pop",
    light: { page: "#f7f2ff", panel: "#ffffff", chip: "#f6f1fc", line: "#ebe3f6", fg: "#2a2340", sub: "#6c6386", accent: "#8b6cf0", soft: "#efe8ff", hot: "#ff5b7f", deep: "#6d4fd6" },
    night: "night",
    ink: "#2a2340",
    line: 2,
    shadow: 3,
    shadowColors: ["#2a2340"],
    radius: 24,
    hi: { tab: "#ffe7a8", tag: "#ffe7f0", logo: "#cdb8ff", logoText: "#2a2340", fab: "#ffb8d2", like: "#ffc6da", zap: "#fff0a8", repost: "#c9f2d6", reply: "#d6eeff", hiText: "#2a2340", story: ["#ffb8d2", "#bfe6ff", "#fff0a8", "#cdb8ff", "#c9f2d6"] },
    personCards: false,
    cardColors: ["#fff3c4", "#ffe0ec", "#dff3ff", "#e3f7e8", "#efe6ff", "#ffe9d6"],
    tilt: false,
    tape: false,
    grid: false,
  },
  {
    id: "colorful",
    label: "カラフル", // i18n-ignore
    hint: "投稿のカードを、書いた人の色で塗る", // i18n-ignore
    family: "pop",
    light: { page: "#ffffff", panel: "#ffffff", chip: "#f6f5f8", line: "#ecebef", fg: "#111111", sub: "#55525d", accent: "#111111", soft: "#f0eff3", hot: "#ff3b5c", deep: "#000000" },
    night: "night",
    ink: "#111111",
    line: 3,
    shadow: 5,
    shadowColors: ["#111111"],
    radius: 20,
    hi: { tab: "#b7f5a0", tag: "#ffffff", logo: "#111111", logoText: "#ffe14d", fab: "#ff5ca8", like: "#ff8cc0", zap: "#ffe14d", repost: "#b7f5a0", reply: "#c7f0ff", hiText: "#111111", story: POP_STORY },
    personCards: true,
    cardColors: POP_CARDS,
    tilt: false,
    tape: false,
    grid: false,
  },
  {
    id: "sticker",
    label: "ステッカー帳", // i18n-ignore
    hint: "方眼ノートに、少し傾けて貼ったカードとテープ", // i18n-ignore
    family: "pop",
    light: { page: "#fdfbf4", panel: "#ffffff", chip: "#fbf6ea", line: "#ece5d2", fg: "#1a1a1a", sub: "#5d584e", accent: "#ff6a1f", soft: "#ffe9dc", hot: "#ff3b5c", deep: "#d9500f" },
    night: "night",
    ink: "#1a1a1a",
    line: 2.5,
    shadow: 4,
    shadowColors: ["#1a1a1a"],
    radius: 10,
    hi: { tab: "#ffd84d", tag: "#e9f7ff", logo: "#ff7a2f", logoText: "#ffffff", fab: "#ffd84d", like: "#ffb3cf", zap: "#ffd84d", repost: "#c9efc4", reply: "#d3eeff", hiText: "#1a1a1a", story: ["#ff7aa8", "#7cc8ff", "#ffd84d", "#9de0a8", "#c79bff"] },
    personCards: false,
    cardColors: ["#fff4b8", "#ffe0ea", "#e2f5ff", "#e3f6dc", "#efe6ff", "#ffe6d2"],
    tilt: true,
    tape: true,
    grid: true,
  },
  {
    id: "classic",
    label: "いつもの", // i18n-ignore
    hint: "前のもちもち。厚みのあるぷっくりカード", // i18n-ignore
    family: "mochi",
    light: THEMES.light.colors,
    dark: THEMES.dark.colors,
    ink: "#2f2a3b",
    line: 2,
    shadow: 0,
    shadowColors: ["#2f2a3b"],
    radius: 24,
    hi: { tab: "#fff0e6", tag: "#f4f1f8", logo: "#ff7a2f", logoText: "#ffffff", fab: "#ff7a2f", like: "#ffc4cf", zap: "#ffd9a8", repost: "#b7ecd0", reply: "#bcdcff", hiText: "#2f2a3b", story: ["#ffd166", "#ffa53d", "#ff7a2f", "#ff5a1f"] },
    personCards: false,
    cardColors: POP_CARDS,
    tilt: false,
    tape: false,
    grid: false,
  },
];

export const DEFAULT_SKIN: SkinId = "pop";
export const isSkinId = (v: unknown): v is SkinId => SKINS.some((s) => s.id === v);
export const isSkinLine = (v: unknown): v is SkinLine => v === "thin" || v === "normal" || v === "thick";
export const isSkinCard = (v: unknown): v is SkinCard => v === "auto" || v === "white" || v === "person";

export const skinOf = (id: SkinId): Skin => SKINS.find((s) => s.id === id) ?? SKINS[0];

/** 明るさの設定と端末の明るさから、いま使う着せ替え（ポップの昼の仲間は、夜は「夜のポップ」）と、その色 */
export function resolveSkin(id: SkinId, mode: ThemeMode, scheme: string | null | undefined): { skin: Skin; dark: boolean; palette: Palette } {
  const base = skinOf(id);
  const wantDark = mode === "system" ? scheme === "dark" : mode === "dark";
  if (base.light && base.dark) return { skin: base, dark: wantDark, palette: wantDark ? base.dark : base.light };
  if (base.dark) return { skin: base, dark: true, palette: base.dark };
  if (wantDark && base.night) {
    const n = skinOf(base.night);
    return { skin: n, dark: true, palette: n.dark! };
  }
  return { skin: base, dark: false, palette: base.light! };
}

/** 設定の線の太さを、着せ替えの線の太さにあてる（細い：1 つ細く、太い：1 つ太く） */
export function lineWidth(skin: Skin, line: SkinLine): number {
  if (line === "thin") return Math.max(1.5, skin.line - 1);
  if (line === "thick") return skin.line + 1;
  return skin.line;
}

/** 公開鍵から決まる 0〜n-1（人ごとの色のカード・影の色・傾き） */
export function pick(pubkey: string, n: number, from = 8): number {
  const v = parseInt(pubkey.slice(from, from + 6), 16);
  return (Number.isFinite(v) ? v : 0) % Math.max(1, n);
}
