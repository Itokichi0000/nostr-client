// 画面の言葉：名前（label・name）と説明（hint・desc）は日本語のまま持ち、出すところで t(item.label) する（英語の訳は src/i18n/en/lib.ts）。
// 投稿の見た目の選べるところ：投稿の下のボタン（返信・リポスト・リアクション・Zap）の形と、投稿の枠。
// 設定 → 見た目 で選ぶ（prefs.actionStyle・prefs.postFrame）。絵や部品は components/note/ActionFace.tsx と PostFrame.tsx
//
// 2026-11-02：くせのあるデザインを 7 つ足した（Sats-OS のウィンドウ・ターミナル・新聞・和紙と墨・ネオン・RPG・コミック）。
// どれも 枠・並べ方・ボタン・スタンプ に同じ id があり、組み合わせ（LOOK_PRESETS）でまとめて選ぶ。1 つずつ混ぜても崩れないように作ってある。
// 並べ方は components/note/DesignLayouts.tsx、枠の中だけ色を替えるもの（ターミナル・ネオン・RPG・新聞・和紙）は theme/designThemes.ts

/** 投稿の下のボタンの形 */
export type ActionStyleId = "simple" | "pastel" | "smiley" | "sticker" | "puff" | "candy" | "mochi" | DesignId;
export const ACTION_STYLES: { id: ActionStyleId; label: string; hint: string }[] = [
  { id: "mochi", label: "もちもち", hint: "下に厚みのある、ぷっくりしたボタン。押すとむにっと沈む" }, // i18n-ignore
  { id: "pastel", label: "ぷっくりパステル", hint: "淡いカプセル。押すと色がぎゅっと濃くなる" }, // i18n-ignore
  { id: "smiley", label: "にっこり", hint: "アイコンに小さな顔。押すと染まって頬が赤くなる" }, // i18n-ignore
  { id: "sticker", label: "ステッカー", hint: "太い線のシールを、少し傾けてぺたっと" }, // i18n-ignore
  { id: "puff", label: "けむり", hint: "のろしのけむりの形。押すとけむりが上がる" }, // i18n-ignore
  { id: "candy", label: "キャンディ", hint: "つやのあるあめ玉。数は右上のバッジに" }, // i18n-ignore
  { id: "simple", label: "すっきり", hint: "線のアイコンだけ（前の形）" }, // i18n-ignore
  { id: "window", label: "Sats-OS", hint: "角ばった枠のボタン。押すと橙に塗られて影が付く" }, // i18n-ignore
  { id: "terminal", label: "ターミナル", hint: "[↩ 3] [♥ 18] のような、かっこの文字" }, // i18n-ignore
  { id: "news", label: "新聞", hint: "細い線で区切った表。済んだら赤い下線" }, // i18n-ignore
  { id: "washi", label: "和紙", hint: "墨の丸。済んだら朱の判子" }, // i18n-ignore
  { id: "neon", label: "ネオン", hint: "光る線のカプセル。済んだら塗りつぶし" }, // i18n-ignore
  { id: "rpg", label: "RPG", hint: "選ぶと ▶ が付く、コマンドの並び" }, // i18n-ignore
  { id: "comic", label: "コミック", hint: "太い線と、ずれた影のボタン" }, // i18n-ignore
];
export const DEFAULT_ACTION_STYLE: ActionStyleId = "mochi";

/** 投稿の枠 */
export type PostFrameId = "line" | "card" | "color" | "tint" | "tape" | "mochi" | DesignId;
export const POST_FRAMES: { id: PostFrameId; label: string; hint: string }[] = [
  { id: "mochi", label: "おもち", hint: "その人の色の、厚みのあるぷっくりカード。押すとカードごと沈む" }, // i18n-ignore
  { id: "color", label: "その人の色", hint: "カードの左に、人ごとに決まる色の帯" }, // i18n-ignore
  { id: "tint", label: "ふんわり色", hint: "カードを、その人の色でうすく塗る" }, // i18n-ignore
  { id: "tape", label: "マスキングテープ", hint: "その人の色のテープでカードを留める" }, // i18n-ignore
  { id: "card", label: "白いカード", hint: "角の丸いカードを並べる" }, // i18n-ignore
  { id: "line", label: "線で区切る", hint: "カードにしない（前の形）" }, // i18n-ignore
  { id: "window", label: "Sats-OS", hint: "1 件ずつウィンドウに。上に題の帯と −＋×、ずれた影" }, // i18n-ignore
  { id: "terminal", label: "ターミナル", hint: "黒い画面に緑の文字。上に 3 つの丸" }, // i18n-ignore
  { id: "news", label: "新聞", hint: "生成りの紙に、上下の二重線" }, // i18n-ignore
  { id: "washi", label: "和紙", hint: "和紙の地に墨の線（夜は墨の地）" }, // i18n-ignore
  { id: "neon", label: "ネオン", hint: "夜の地に、ピンクと水色の二重の線" }, // i18n-ignore
  { id: "rpg", label: "RPG", hint: "青いメッセージの窓に、白い二重の縁" }, // i18n-ignore
  { id: "comic", label: "コミック", hint: "太い線のコマと、ずれた影" }, // i18n-ignore
];
export const DEFAULT_POST_FRAME: PostFrameId = "mochi";

/** 投稿の中の並べ方 */
export type PostLayoutId = "standard" | "marker" | "bubble" | "letter" | "compact" | "mochi" | DesignId;
export const POST_LAYOUTS: { id: PostLayoutId; label: string; hint: string }[] = [
  { id: "mochi", label: "まるまる", hint: "アイコンにその人の色の輪、名前は丸い太字。本文は大きめ" }, // i18n-ignore
  { id: "marker", label: "名前にマーカー", hint: "名前にその人の色の蛍光ペン。時刻は小さな札、本文は少し大きく" }, // i18n-ignore
  { id: "bubble", label: "吹き出し", hint: "本文をアイコンから出る吹き出しに入れる" }, // i18n-ignore
  { id: "letter", label: "便箋", hint: "上にその人の色の見出し、本文は罫線の上。時刻は消印" }, // i18n-ignore
  { id: "compact", label: "ぎゅっと詰める", hint: "アイコンと余白を小さく。たくさん読みたいとき" }, // i18n-ignore
  { id: "standard", label: "ふつう", hint: "アイコンの右に名前と本文（前の形）" }, // i18n-ignore
  { id: "window", label: "Sats-OS", hint: "四角いアイコン、等幅の名前と時刻" }, // i18n-ignore
  { id: "terminal", label: "ターミナル", hint: "$ のあとに名前。本文も等幅" }, // i18n-ignore
  { id: "news", label: "新聞", hint: "名前を明朝の見出しに、本文は明朝の段" }, // i18n-ignore
  { id: "washi", label: "和紙", hint: "明朝の名前に筆の線、名前の 1 文字目の判子" }, // i18n-ignore
  { id: "neon", label: "ネオン", hint: "光る輪のアイコン、名前は人ごとのネオンの色" }, // i18n-ignore
  { id: "rpg", label: "RPG", hint: "名前の札と、顔の絵の横にせりふ。最後に ▼" }, // i18n-ignore
  { id: "comic", label: "コミック", hint: "黄色い名前の札と、しっぽのある吹き出し" }, // i18n-ignore
];
export const DEFAULT_POST_LAYOUT: PostLayoutId = "mochi";

/** 押されたスタンプ（リアクション）の並べ方 */
export type ReactionStyleId = "square" | "bubble" | "faces" | "summary" | "bigStamps" | "mochi" | DesignId;
export const REACTION_STYLES: { id: ReactionStyleId; label: string; hint: string }[] = [
  { id: "mochi", label: "おもち札", hint: "厚みのあるぷっくりした札に、スタンプと数" }, // i18n-ignore
  { id: "bubble", label: "ぷっくり泡", hint: "丸いあめ玉にスタンプ、数は右上のバッジ" }, // i18n-ignore
  { id: "faces", label: "押した人の顔", hint: "スタンプの横に、押した人のアイコンを重ねる" }, // i18n-ignore
  { id: "summary", label: "まとめて 1 行", hint: "多い 3 つと合計だけ。押すと全部が開く" }, // i18n-ignore
  { id: "bigStamps", label: "スタンプは大きく", hint: "のろしスタンプ・文字スタンプを大きなタイルで" }, // i18n-ignore
  { id: "square", label: "四角いボタン", hint: "絵文字と数の四角いボタン（前の形、Misskey 風）" }, // i18n-ignore
  { id: "window", label: "Sats-OS", hint: "角ばった枠の札。自分のものは橙" }, // i18n-ignore
  { id: "terminal", label: "ターミナル", hint: "スタンプ ×8 の等幅の札" }, // i18n-ignore
  { id: "news", label: "新聞", hint: "細い線の四角。自分のものは赤" }, // i18n-ignore
  { id: "washi", label: "和紙", hint: "墨の線の札。自分のものは朱" }, // i18n-ignore
  { id: "neon", label: "ネオン", hint: "光る線のカプセル" }, // i18n-ignore
  { id: "rpg", label: "RPG", hint: "白い縁の小さな窓" }, // i18n-ignore
  { id: "comic", label: "コミック", hint: "太い線とずれた影の札。自分のものは黄色" }, // i18n-ignore
];
export const DEFAULT_REACTION_STYLE: ReactionStyleId = "mochi";

/** リポスト（のろしを継ぐ）の見せ方 */
export type RepostStyleId = "text" | "faces" | "nested" | "smoke" | "belt" | "log" | "stamp";
export const REPOST_STYLES: { id: RepostStyleId; label: string; hint: string }[] = [
  { id: "smoke", label: "けむりのリレー", hint: "元の人から継いだ人へ、アイコンとけむりでつなぐ" }, // i18n-ignore
  { id: "faces", label: "顔を重ねて", hint: "継いだ人のアイコンを重ねて「〇〇さん ほか N 人」" }, // i18n-ignore
  { id: "nested", label: "入れ子のカード", hint: "元の投稿を、継いだ人の下に小さなカードで" }, // i18n-ignore
  { id: "belt", label: "緑の帯", hint: "上に緑の帯。ふつうの投稿と見分けやすい" }, // i18n-ignore
  { id: "text", label: "文字の 1 行", hint: "「のろしを継いだ A → B」（前の形）" }, // i18n-ignore
  { id: "log", label: "ログ", hint: "[RT] の札と、等幅の A → B" }, // i18n-ignore
  { id: "stamp", label: "転載の判子", hint: "赤い「転載」の判子と、継いだ人" }, // i18n-ignore
];
export const DEFAULT_REPOST_STYLE: RepostStyleId = "smoke";

/** くせのあるデザイン（枠・並べ方・ボタン・スタンプに同じ id がある） */
export type DesignId = "window" | "terminal" | "news" | "washi" | "neon" | "rpg" | "comic";
export const DESIGN_IDS: DesignId[] = ["window", "terminal", "news", "washi", "neon", "rpg", "comic"];
export const isDesignId = (v: unknown): v is DesignId => DESIGN_IDS.includes(v as DesignId);

export const isActionStyle = (v: unknown): v is ActionStyleId => ACTION_STYLES.some((s) => s.id === v);
export const isPostFrame = (v: unknown): v is PostFrameId => POST_FRAMES.some((f) => f.id === v);
export const isPostLayout = (v: unknown): v is PostLayoutId => POST_LAYOUTS.some((s) => s.id === v);
export const isReactionStyle = (v: unknown): v is ReactionStyleId => REACTION_STYLES.some((s) => s.id === v);
export const isRepostStyle = (v: unknown): v is RepostStyleId => REPOST_STYLES.some((s) => s.id === v);

/** 前のおすすめ（ぽかぽか）。この組のままの人は、新しいおすすめ（もちもち）に移す（prefs の版 3） */
export const LEGACY_DEFAULT_LOOK = { postLayout: "marker", postFrame: "color", actionStyle: "pastel", reactionStyle: "bubble", repostStyle: "smoke" } as const;

/** 投稿の見た目の組（設定 → 投稿の見た目） */
export type PostLook = { layout: PostLayoutId; frame: PostFrameId; action: ActionStyleId; reaction: ReactionStyleId; repost: RepostStyleId };

/**
 * まとめて選べる組み合わせ。選ぶものが多いので、まずここから選び、気になるところだけ 1 つずつ変えてもらう
 */
export const LOOK_PRESETS: {
  id: string;
  label: string;
  hint: string;
  look: PostLook;
  /** このデザインに合う色のテーマ（選んだときに「合う色」として出す。押さないかぎり変えない） */
  palette?: "genesis" | "cold" | "lightning" | "mempool" | "paper" | "washi" | "sakura";
}[] = [
  {
    id: "mochi",
    label: "もちもち", // i18n-ignore
    hint: "おすすめ。厚みのあるぷっくりカードとボタン", // i18n-ignore
    look: { layout: "mochi", frame: "mochi", action: "mochi", reaction: "mochi", repost: "smoke" },
  },
  {
    id: "warm",
    label: "ぽかぽか", // i18n-ignore
    hint: "その人の色とけむり（前のおすすめ）", // i18n-ignore
    look: { layout: "marker", frame: "color", action: "pastel", reaction: "bubble", repost: "smoke" },
  },
  {
    id: "cute",
    label: "かわいい", // i18n-ignore
    hint: "吹き出しと、にっこりボタン", // i18n-ignore
    look: { layout: "bubble", frame: "tint", action: "smiley", reaction: "bigStamps", repost: "faces" },
  },
  {
    id: "letter",
    label: "お手紙", // i18n-ignore
    hint: "便箋とマスキングテープ", // i18n-ignore
    look: { layout: "letter", frame: "tape", action: "sticker", reaction: "faces", repost: "nested" },
  },
  {
    id: "tidy",
    label: "すっきり", // i18n-ignore
    hint: "詰めて、たくさん読む", // i18n-ignore
    look: { layout: "compact", frame: "line", action: "simple", reaction: "summary", repost: "belt" },
  },
  {
    id: "classic",
    label: "前の形", // i18n-ignore
    hint: "Misskey 風の、はじめの形", // i18n-ignore
    look: { layout: "standard", frame: "line", action: "simple", reaction: "square", repost: "text" },
  },
  // ─── くせのあるデザイン（2026-11-02） ───
  {
    id: "satsos",
    label: "Sats-OS",
    hint: "1 件ずつレトロな OS のウィンドウに", // i18n-ignore
    look: { layout: "window", frame: "window", action: "window", reaction: "window", repost: "log" },
    palette: "genesis",
  },
  {
    id: "terminal",
    label: "ターミナル", // i18n-ignore
    hint: "黒い画面に緑の等幅の文字", // i18n-ignore
    look: { layout: "terminal", frame: "terminal", action: "terminal", reaction: "terminal", repost: "log" },
    palette: "mempool",
  },
  {
    id: "news",
    label: "新聞・号外", // i18n-ignore
    hint: "明朝の見出しと二重線。盛り上がると号外", // i18n-ignore
    look: { layout: "news", frame: "news", action: "news", reaction: "news", repost: "nested" },
    palette: "paper",
  },
  {
    id: "washi",
    label: "和紙と墨", // i18n-ignore
    hint: "和紙に墨の字、名前の判子", // i18n-ignore
    look: { layout: "washi", frame: "washi", action: "washi", reaction: "washi", repost: "stamp" },
    palette: "washi",
  },
  {
    id: "neon",
    label: "ネオン", // i18n-ignore
    hint: "夜の街の光る線", // i18n-ignore
    look: { layout: "neon", frame: "neon", action: "neon", reaction: "neon", repost: "faces" },
    palette: "lightning",
  },
  {
    id: "rpg",
    label: "RPG",
    hint: "ゲームのメッセージの窓とコマンド", // i18n-ignore
    look: { layout: "rpg", frame: "rpg", action: "rpg", reaction: "rpg", repost: "text" },
    palette: "cold",
  },
  {
    id: "comic",
    label: "コミック", // i18n-ignore
    hint: "太い線のコマと吹き出し", // i18n-ignore
    look: { layout: "comic", frame: "comic", action: "comic", reaction: "comic", repost: "faces" },
  },
];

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
