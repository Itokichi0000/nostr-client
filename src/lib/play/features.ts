// 遊び機能の一覧（機能フラグのもと）。設定 →「遊び機能」は、この表から作る。
//
// 機能を足すとき：
// - PLAY_FEATURES に 1 行足す（id は変えない。保存してある設定の鍵になる）
// - 初期でオンにしてよいのは、便利な機能と軽い演出だけ。重い演出・表示モード・だれかに何かを知らせるものは初期オフ
// - 外のサーバーに問い合わせる機能は net に相手を書く（設定の説明に出す。オフのあいだは問い合わせない）
// - 名前と説明は日本語のまま書き、出すところで t() を通す。英語の訳は src/i18n/en/play.ts に足す
// - 読むのは lib/play/flags.ts の usePlay(id)・isPlayOn(id) だけ（ここの表を画面から直に見ない）
//
// このファイルは画面の部品・保存の部品を import しない（ユニットテストからそのまま読む。tests/unit/playFeatures.test.ts）

/** 設定の中のまとまり（上から順に出す。機能のないまとまりは出さない） */
export type PlayGroup = "fx" | "handy" | "draw" | "post" | "react" | "scene" | "mode" | "collect" | "live";

/** 種類。fx は「演出オフ」で止まる。mode は表示モード（components/modes） */
export type PlayKind = "fx" | "feature" | "mode";

export type PlayPlatform = "ios" | "android" | "web";

/** 前からある設定（prefs.ts）に値がある機能。遊び機能の置き場には書かず、その設定を読み書きする */
export type LegacyPref = "zapFireworks" | "blockMeteors";

export type PlayFeature = {
  id: string;
  label: string;
  /** 1 行の説明 */
  desc: string;
  group: PlayGroup;
  kind: PlayKind;
  /** 初期値（共通方針：便利な機能と軽い演出だけオン） */
  defaultOn: boolean;
  /** 使える端末（省くと全部）。使えない端末では、設定に出さず、いつもオフ */
  platforms?: PlayPlatform[];
  /** 外に問い合わせる相手（あれば設定の説明に出す） */
  net?: string;
  pref?: LegacyPref;
};

export const PLAY_GROUPS: { id: PlayGroup; label: string }[] = [
  { id: "fx", label: "演出" }, // i18n-ignore
  { id: "handy", label: "便利な機能" }, // i18n-ignore
  { id: "draw", label: "描く" }, // i18n-ignore
  { id: "post", label: "投稿を作る" }, // i18n-ignore
  { id: "react", label: "反応と通知" }, // i18n-ignore
  { id: "scene", label: "タイムラインの景色" }, // i18n-ignore
  { id: "mode", label: "表示モード" }, // i18n-ignore
  { id: "collect", label: "集める・育てる" }, // i18n-ignore
  { id: "live", label: "みんなで遊ぶ" }, // i18n-ignore
];

export const PLAY_FEATURES: PlayFeature[] = [
  // ── 演出（前からあるもの。値は prefs.ts にある）
  { id: "zapFireworks", label: "Zap で空に花火", desc: "金額が大きいほど大きく。朝・昼は紙吹雪", group: "fx", kind: "fx", defaultOn: true, pref: "zapFireworks" }, // i18n-ignore
  { id: "blockMeteors", label: "新しいブロックで流れ星", desc: "1 分ごとにブロック高を確かめます", group: "fx", kind: "fx", defaultOn: true, pref: "blockMeteors", net: "mempool.space" }, // i18n-ignore
  // ── 便利な機能（フェーズ 1）
  { id: "selfMemo", label: "自分へのメモ", desc: "DM の一覧のいちばん上に、自分だけが読めるメモの置き場を出します", group: "handy", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "reminderNotify", label: "リマインダーを端末の通知でも", desc: "「あとで知らせる」を、アプリを閉じていても端末の通知で知らせます", group: "handy", kind: "feature", defaultOn: true, platforms: ["ios", "android"] }, // i18n-ignore
  { id: "musicStatus", label: "聴いている曲", desc: "空の合図に、いま聴いている曲を出せます（ほかの人の曲も出ます）", group: "handy", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "shorts", label: "ショート動画", desc: "フォローの人の縦の短い動画を、縦にはらって続けて見る画面（メニューに出ます）", group: "handy", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "bookmarkFolders", label: "ブックマークのフォルダ", desc: "ブックマークをフォルダに分けて取っておけます（フォルダの中身は公開のリストです）", group: "handy", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "bookmarkFire", label: "薪をくべる", desc: "ブックマークすると、焚き火に薪をくべる小さな火が上がります", group: "fx", kind: "fx", defaultOn: true }, // i18n-ignore
  // ── 投稿を作る（post2：合言葉・俳句・語尾・酔っ払いガード・タイプライター音・ルーレット・使い捨て）
  { id: "secretWord", label: "合言葉投稿", desc: "合言葉を知っている人だけが読める投稿を作れます（短い合言葉は破られます。本当の秘密には DM を）", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "haiku", label: "俳句モード", desc: "5・7・5 の音を数えながら書けます。俳句・川柳の投稿は短冊の形で出ます", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "dialect", label: "語尾フィルター", desc: "投稿の文を、関西弁・武士語などの口調に変えるボタンを出します", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "drunkGuard", label: "酔っ払いガード", desc: "決めた時間帯に投稿するとき、送る前にかんたんな計算問題を出します", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "typeSound", label: "タイプライター音", desc: "投稿を打つたびに打鍵の音、送るときにベルの音を鳴らします（効果音がオンのとき）", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "draftRoulette", label: "投稿ルーレット", desc: "下書きの一覧に、くじで 1 つ選んで開くボタンを出します（送るのは自分で）", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "burner", label: "使い捨て投稿", desc: "その場で作ってすぐ捨てる鍵で、名前のない投稿を上げる画面（メニューに出ます）", group: "post", kind: "feature", defaultOn: false, platforms: ["web"] }, // i18n-ignore
  // ── 投稿を作る（まとまり post1。投稿画面の札は components/compose/play、表示は components/note/play）
  { id: "scratch", label: "スクラッチ投稿", desc: "本文を銀色でおおって上げ、こすると読める投稿（ほかのアプリでは閲覧注意に見えます）", group: "post", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "letter", label: "手紙モード", desc: "相手にあてた投稿を、封筒の形で届けます（公開の投稿です。ないしょの手紙ではありません）", group: "post", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "dice", label: "サイコロ投稿", desc: "投稿にサイコロを付けます。目は投稿の id から決まり、だれが見ても同じです", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "omikuji", label: "おみくじ投稿", desc: "投稿におみくじを付けます。運勢は投稿の id から決まり、だれが見ても同じです", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "soundPost", label: "効果音付き投稿", desc: "投稿に効果音を付けます。投稿を開くと 1 回鳴り、札を押すと鳴ります", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "emojiOnly", label: "絵文字だけ投稿", desc: "札をオンにすると、絵文字のほかは打てなくなる投稿のしばり", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "challenge21", label: "21 文字チャレンジ", desc: "ちょうど 21 文字のときだけ送れる投稿のしばり。達成の数を端末に覚えます", group: "post", kind: "feature", defaultOn: false }, // i18n-ignore
  // ── タイムラインの景色（scene1。components/scene・lib/sceneMath.ts）
  { id: "blockTime", label: "ブロック高の時刻表示", desc: "投稿の時刻の代わりに、書かれたころのブロック高を出します（押すと日時）", group: "scene", kind: "feature", defaultOn: false, net: "mempool.space" }, // i18n-ignore
  { id: "blockLines", label: "新ブロックの区切り線", desc: "ホームのタイムラインの、新しいブロックが見つかったところに区切りを出します", group: "scene", kind: "feature", defaultOn: false, net: "mempool.space" }, // i18n-ignore
  { id: "priceWeather", label: "価格で天気が変わる", desc: "ホームの見出しに、ビットコインの価格の 24 時間の変わり方を天気の絵で出します", group: "scene", kind: "feature", defaultOn: false, net: "mempool.space" }, // i18n-ignore
  { id: "timeSky", label: "時間帯で景色が変わる", desc: "ホームの見出しの地が、朝・昼・夕方・夜の空の色にうっすら変わります", group: "scene", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "halving", label: "半減期カウントダウン", desc: "次の半減期までの残りのブロック数と目安の日数（メニューの「遊び場」と、パソコンの右の列）", group: "scene", kind: "feature", defaultOn: false, net: "mempool.space" }, // i18n-ignore
  // ── 描く（ドット絵・手描きアイコン・署名・写真フレーム・投稿カード。docs/notes/draw2.md）
  { id: "pixelArt", label: "ドット絵", desc: "投稿画面で、16×16・32×32 のマス目にドット絵を描いて添付できます", group: "draw", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "drawAvatar", label: "手描きアイコン", desc: "プロフィールの編集で、アイコンを描いて作れます", group: "draw", kind: "feature", defaultOn: true }, // i18n-ignore
  { id: "signature", label: "署名", desc: "投稿の最後に、自分で描いた小さな絵を付けます（ほかのクライアントでは、毎回画像が 1 枚付いて見えます）", group: "draw", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "photoFrame", label: "写真フレームとステッカー", desc: "投稿画面で、写真に枠とステッカーを重ねて 1 枚の画像にできます", group: "draw", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "noteCard", label: "投稿を画像にして共有", desc: "投稿の「共有・コピー」から、投稿を 1 枚の画像（カード）にして保存・共有できます", group: "draw", kind: "feature", defaultOn: true }, // i18n-ignore
  // ── 表示モード（modes1。components/modes/<名前>。どれも初期オフ。ホームのタイムラインの上の札で選ぶ）
  { id: "modeInstagram", label: "Instagram モード", desc: "写真のある投稿だけを、3 列のタイルで並べます", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modeHN", label: "Hacker News モード", desc: "投稿を 1 行ずつ、反応と Zap の点と新しさの順に並べます", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "mode2ch", label: "2 ちゃんねるモード", desc: "番号・名前・日付・日替わりの ID を付けて、掲示板のように並べます", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modeLine", label: "LINE モード", desc: "投稿を吹き出しで並べます（自分の投稿は右）。返信は返信先を上に小さく", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modePasocom", label: "パソコン通信モード", desc: "黒い地に緑の文字だけで、番号つきの書き込みとして並べます", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modeTerminal", label: "ターミナルモード", desc: "流れる行と、post・like・open のコマンドで読み書きします（Zap はできません）", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modeRPG", label: "RPG モード", desc: "メッセージウィンドウで 1 件ずつ読みます。押すと次へ", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  { id: "modeNewspaper", label: "朝刊モード", desc: "きのう（日本時間）の投稿を紙面に。反応のいちばん多い投稿が一面です", group: "mode", kind: "mode", defaultOn: false }, // i18n-ignore
  // ── みんなで遊ぶ（live8。components/live・lib/play/liveMath.ts・janken.ts。「いまいる」がわかるものは初期オフ）
  { id: "campfireRoom", label: "焚き火部屋", desc: "同じ部屋にいる人の顔を焚き火のまわりに並べます（入っているあいだ「いる」を公開の一時イベントで出します。だれでも読めます）", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "kanpai", label: "乾杯ボタン", desc: "焚き火部屋に乾杯のボタンを出します。同じ 10 秒のあいだに押した人どうしで乾杯（押したことは公開の一時イベントです）", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "drawShiritori", label: "絵しりとり", desc: "落書きの返信のつながりを、1 本の絵の列として読めます（投稿の「⋯」→「そのほか…」）", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "relayNovel", label: "リレー小説・連歌", desc: "返信のつながりのいちばん長い 1 本を、本のように続けて読めます（投稿の「⋯」→「そのほか…」）", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "janken", label: "じゃんけん", desc: "投稿画面でじゃんけんを出せます。手はハッシュにして隠し、相手が返信で手を出したあとに明かします", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "midnightTL", label: "深夜タイムライン", desc: "0〜4 時（端末の時刻）だけ開くフィードをホームに出します。そこで書く投稿は朝 5 時に消えるようにできます", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "bigBang", label: "一斉投稿モード", desc: "日付から決まる 1 日 1 回の時刻に、みんなで一斉に投稿します（iPhone・Android は端末の通知で知らせます）", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
  { id: "checkin", label: "会場チェックイン", desc: "主催者は会場の QR を出し、参加者は QR から主催者に DM でチェックインを知らせます。バッジは主催者が確かめてから贈ります", group: "live", kind: "feature", defaultOn: false }, // i18n-ignore
];

const BY_ID = new Map(PLAY_FEATURES.map((f) => [f.id, f]));

export function playFeature(id: string): PlayFeature | undefined {
  return BY_ID.get(id);
}

/** この端末で使える機能か */
export function playSupported(feature: PlayFeature, platform: string): boolean {
  return !feature.platforms || (feature.platforms as string[]).includes(platform);
}

/**
 * 機能がオンか。stored：保存してある値（まだ選んでいなければ undefined → 初期値）。
 * 演出（kind "fx"）は「演出オフ」のあいだ、いつもオフ
 */
export function resolvePlay(feature: PlayFeature | undefined, stored: boolean | undefined, fxOff: boolean, platform: string): boolean {
  if (!feature) return false;
  if (!playSupported(feature, platform)) return false;
  if (fxOff && feature.kind === "fx") return false;
  return typeof stored === "boolean" ? stored : feature.defaultOn;
}

/** 保存する形 */
export type PlayState = {
  /** 機能の id → オン・オフ（自分で切り替えたものだけ。ないものは初期値） */
  on: Record<string, boolean>;
  /** 演出オフ：粒・花火などの演出を全部止める */
  fxOff: boolean;
  /** フィードごとに選んだ表示モード（フィードの id → モードの id） */
  modes: Record<string, string>;
};

export const EMPTY_PLAY_STATE: PlayState = { on: {}, fxOff: false, modes: {} };

/** 表示モードを覚えておくフィードの数 */
export const MAX_MODE_MEMORY = 60;

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * 保存してあった値を確かめる。知らない機能・形の違う値は捨てる（あとの版で足した機能・壊れた値で落ちないように）。
 * 前からある設定に値がある機能（pref）は、ここには持たない
 */
export function cleanPlayState(raw: unknown): PlayState {
  if (!isRecord(raw)) return { on: {}, fxOff: false, modes: {} };
  const on: Record<string, boolean> = {};
  if (isRecord(raw.on))
    for (const [id, v] of Object.entries(raw.on)) {
      const f = BY_ID.get(id);
      if (f && !f.pref && typeof v === "boolean") on[id] = v;
    }
  const modes: Record<string, string> = {};
  if (isRecord(raw.modes)) {
    let n = 0;
    for (const [feed, mode] of Object.entries(raw.modes)) {
      if (n >= MAX_MODE_MEMORY) break;
      if (feed.length === 0 || feed.length > 120 || typeof mode !== "string" || mode.length === 0 || mode.length > 40) continue;
      modes[feed] = mode;
      n++;
    }
  }
  return { on, fxOff: raw.fxOff === true, modes };
}

/** 表示モードの候補から、いま使うものを決める。選んだものがない・オフなら、はじめのもの（タイムライン） */
export function pickMode(available: string[], chosen: string | undefined): string {
  if (chosen && available.includes(chosen)) return chosen;
  return available[0] ?? "timeline";
}
