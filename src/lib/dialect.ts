// i18n-ignore-file（口調の置き換えの表。口調の名前は、出すところで t() を通す。訳は src/i18n/en/playPost2.ts）
// 投稿の口調を変える（関西弁・武士語・お嬢様言葉・ギャル）。AI は使わず、手元の置き換えの表（語尾・よく使う言葉）だけで変える。
// URL・nostr: の文字列・ハッシュタグ・メンション・絵文字・カスタム絵文字（:name:）は変えない（そこを切り分けて、あいだの文だけを置き換える）
export type Dialect = "kansai" | "bushi" | "ojou" | "gyaru";

export const DIALECTS: { id: Dialect; label: string; sample: string }[] = [
  { id: "kansai", label: "関西弁", sample: "ほんまおおきに！" },
  { id: "bushi", label: "武士語", sample: "かたじけないでござる" },
  { id: "ojou", label: "お嬢様言葉", sample: "ごきげんようですわ" },
  { id: "gyaru", label: "ギャル", sample: "マジあざ〜✨" },
];

export const isDialect = (v: unknown): v is Dialect => DIALECTS.some((d) => d.id === v);

/** 変えないところ：URL・nostr: の文字列・ハッシュタグ・メンション・カスタム絵文字・絵文字 */
const PROTECT =
  /(https?:\/\/[^\s]+|nostr:[a-z0-9]+|lightning:[a-z0-9]+|[#＃][^\s#＃、。！？!?,，]+|[@＠][^\s@＠、。]+|:[a-zA-Z0-9_+-]+:|\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*)/gu;

/** 文の終わりのしるし（「だ」「です」などを語尾として扱う） */
const END = "(?=[。．.！!？?\\s…〜~ー）)」』♪☆★♡❤wｗ笑]|$)";
/** 打ち消しの「ない」の前に来る音（行かない・取らない・読まない…）。「ない」をそれぞれの言い方に変える */
const NEG = "[かさなばまらわ]";

type Rule = { re: string; to: string | ((m: string) => string) };

/** 文のはじめ（または句点のあと）の言葉。前の句点などはそのまま残す */
const atStart = (word: string, to: string): Rule => ({
  re: `(?:^|[。！!？?\\n]\\s*)${word}(?=[、,，\\s])`,
  to: (m) => m.slice(0, m.length - word.length) + to,
});

/** どの口調でも変えない言葉（「まだ」「ただ」の「だ」を語尾と見まちがえない・「汚い」を打ち消しと見まちがえない） */
const KEEP: Rule = { re: "まだ|ただ|あいだ|きたない|つたない", to: (m) => m };

const RULES: Record<Dialect, Rule[]> = {
  kansai: [
    KEEP,
    { re: "ありがとうございます|ありがとう", to: "おおきに" },
    { re: "こんにちは", to: "まいど" },
    { re: "おはようございます", to: "おはようさん" },
    { re: "さようなら", to: "ほなさいなら" },
    { re: "またね", to: "ほなまたな" },
    { re: "ごめんなさい", to: "かんにんな" },
    { re: "すみません", to: "すんまへん" },
    { re: "本当に|ほんとうに|ほんとに", to: "ほんまに" },
    { re: "本当|ほんとう", to: "ほんま" },
    { re: "とても|すごく|めちゃくちゃ", to: "めっちゃ" },
    { re: "面白い|おもしろい", to: "おもろい" },
    { re: "ダメ|だめ", to: "あかん" },
    { re: "私たち|わたしたち", to: "うちら" },
    { re: "私|わたし", to: "うち" },
    { re: "僕|ぼく|俺|おれ", to: "ワイ" },
    { re: "あなた", to: "あんた" },
    { re: "そうなんだ", to: "せやねん" },
    atStart("そうだね", "せやな"),
    atStart("そうだ", "せや"),
    atStart("でも", "せやけど"),
    { re: "じゃない|ではない", to: "ちゃう" },
    { re: "しかない", to: "しかあらへん" },
    { re: "わからない", to: "わからへん" },
    { re: "知らない|しらない", to: (m) => m.replace("ない", "ん") },
    { re: "できない", to: "できへん" },
    { re: "しないで", to: "せんといて" },
    { re: "しない", to: "せえへん" },
    { re: "来ない|こない", to: "けえへん" },
    { re: "いない", to: "おらへん" },
    { re: `${NEG}ないでください`, to: (m) => `${m[0]}んといてや` },
    { re: `${NEG}ないで(?!す)`, to: (m) => `${m[0]}んといて` },
    { re: `${NEG}ない`, to: (m) => `${m[0]}へん` },
    { re: "てください|でください", to: (m) => `${m[0]}や` },
    { re: "ください", to: "ちょうだい" },
    { re: "している", to: "しとる" },
    { re: "ている", to: "てる" },
    { re: "ませんでした", to: "まへんでした" },
    { re: `ません${END}`, to: "まへん" },
    { re: `ました${END}`, to: "ましたわ" },
    { re: `ます${END}`, to: "まっせ" },
    { re: "ですよね|だよね", to: "やんな" },
    { re: "ですよ|だよ", to: "やで" },
    { re: "ですね|だね", to: "やな" },
    { re: "でした|だった", to: "やった" },
    { re: "でしょう|だろう|だろ", to: "やろ" },
    { re: "だから", to: "やから" },
    { re: "だけど|ですけど", to: "やけど" },
    { re: "なんだ|なのだ", to: "やねん" },
    { re: `んだ${END}`, to: "ねん" },
    { re: "なの(?=[？?])", to: "なん" },
    { re: `かったです${END}`, to: "かったわ" },
    { re: `[いしたかきくごそつむゆるろわぶ]いです${END}`, to: (m) => `${m[0]}いわ` },
    { re: `のだ${END}`, to: "ねん" },
    { re: `(?:です|だ)${END}`, to: "や" },
    { re: "よね", to: "よな" },
    { re: "がいい|もいい|でいい|はいい", to: (m) => `${m[0]}ええ` },
    { re: "ていい", to: "てええ" },
  ],
  bushi: [
    KEEP,
    { re: "ありがとうございます|ありがとう", to: "かたじけない" },
    { re: "ごめんなさい|すみません", to: "相すまぬ" },
    { re: "ごめん", to: "御免" },
    { re: "こんにちは", to: "お頼み申す" },
    { re: "おはようございます", to: "おはようでござる" },
    { re: "わかりました|了解です|了解", to: "承知つかまつった" },
    { re: "わかった", to: "承知した" },
    { re: "本当に|ほんとうに|ほんとに|とても|すごく", to: "誠に" },
    { re: "本当|ほんとう", to: "誠" },
    { re: "私たち|わたしたち", to: "我ら" },
    { re: "私|わたし|僕|ぼく|俺|おれ", to: "拙者" },
    { re: "あなた", to: "そなた" },
    { re: "お金", to: "金子" },
    atStart("でも", "されど"),
    { re: "しかない", to: "しかござらぬ" },
    { re: "わからない", to: "わからぬ" },
    { re: "知らない|しらない", to: (m) => m.replace("ない", "ぬ") },
    { re: "できない", to: "できぬ" },
    { re: "しないで", to: "せずに" },
    { re: "しない", to: "せぬ" },
    { re: `${NEG}ないでください`, to: (m) => `${m[0]}ぬようにされよ` },
    { re: `${NEG}ないで(?!す)`, to: (m) => `${m[0]}ずに` },
    { re: `${NEG}ない`, to: (m) => `${m[0]}ぬ` },
    { re: "しよう", to: "いたそう" },
    { re: "行こう|いこう", to: "参ろう" },
    { re: "ください", to: "くだされ" },
    { re: "ませんでした", to: "ませなんだ" },
    { re: `ません${END}`, to: "ませぬ" },
    { re: `しました${END}`, to: "いたした" },
    { re: `ました${END}`, to: "申した" },
    { re: `ます${END}`, to: "まする" },
    { re: "ですね|だね", to: "でござるな" },
    { re: "ですよ|だよ", to: "でござるぞ" },
    { re: "ですか", to: "でござるか" },
    { re: "でした|だった", to: "でござった" },
    { re: "でしょう|だろう", to: "であろう" },
    { re: "なの(?=[？?])", to: "でござるか" },
    { re: "だから", to: "ゆえ" },
    { re: `(?:です|だ)${END}`, to: "でござる" },
  ],
  ojou: [
    KEEP,
    { re: "ありがとうございます|ありがとう", to: "ありがとうございますわ" },
    { re: "ごめんなさい|ごめん", to: "ごめんあそばせ" },
    { re: "すみません", to: "失礼いたしましたわ" },
    { re: "おはようございます|おはよう|こんにちは|さようなら|またね|バイバイ", to: "ごきげんよう" },
    { re: "私たち|わたしたち", to: "わたくしたち" },
    { re: "私|わたし|僕|ぼく|俺|おれ", to: "わたくし" },
    { re: "お前|おまえ|あんた", to: "あなた" },
    { re: "とても|すごく|めっちゃ", to: "とっても" },
    { re: "すごい", to: "すばらしい" },
    { re: "やばい|ヤバい", to: "とんでもない" },
    { re: "うまい", to: "おいしい" },
    { re: "めし|飯", to: "お食事" },
    { re: "てください|でください", to: (m) => `${m[0]}くださいまし` },
    { re: "ください", to: "くださいまし" },
    { re: `ません${END}`, to: "ませんわ" },
    { re: `ました${END}`, to: "ましたわ" },
    { re: `ます${END}`, to: "ますわ" },
    { re: "ですよね|だよね", to: "ですわよね" },
    { re: "ですよ|だよ", to: "ですわよ" },
    { re: "ですね|だね", to: "ですわね" },
    { re: `(?:でした|だった)${END}`, to: "でしたわ" },
    { re: "だろう", to: "でしょう" },
    { re: "なの(?=[？?])", to: "ですの" },
    { re: `(?:です|だ)${END}`, to: "ですわ" },
  ],
  gyaru: [
    KEEP,
    { re: "ありがとうございます|ありがとう", to: "あざまる〜" },
    { re: "ごめんなさい|ごめん", to: "ごめんち" },
    { re: "すみません", to: "すまん〜" },
    { re: "おはようございます|おはよう", to: "おは〜" },
    { re: "こんにちは", to: "ちわ〜" },
    { re: "わかりました|わかった|了解です|了解", to: "りょ" },
    { re: "本当に|ほんとうに|ほんとに|とても|すごく|めちゃくちゃ", to: "マジで" },
    { re: "本当|ほんとう", to: "マジ" },
    { re: "すごい", to: "ヤバい" },
    { re: "かわいい|可愛い", to: "かわちい" },
    { re: "嬉しい|うれしい", to: "うれぴ" },
    { re: "悲しい|かなしい", to: "ぴえん" },
    { re: "面白い|おもしろい", to: "ウケる" },
    { re: "最高", to: "神" },
    { re: "大丈夫", to: "だいじょぶ" },
    { re: "私|わたし", to: "うち" },
    { re: "てください|でください", to: (m) => `${m[0]}ほしい〜` },
    { re: `ません${END}`, to: "ませ〜ん" },
    { re: `ました${END}`, to: "ましたぁ" },
    { re: `ます${END}`, to: "まーす" },
    { re: "ですよね|だよね", to: "だよね〜" },
    { re: "ですよ|だよ", to: "だよ〜" },
    { re: "ですね|だね", to: "だね〜" },
    { re: `(?:でした|だった)${END}`, to: "だった〜" },
    { re: `かったです${END}`, to: "かった〜" },
    { re: `のだ${END}`, to: "んだよ〜" },
    { re: `(?:です|だ)${END}`, to: "じゃん" },
  ],
};

type Compiled = { re: RegExp; rules: Rule[] };
const compiled = new Map<Dialect, Compiled>();

/** 1 つの口調の表を 1 本の正規表現にまとめる（同じところを 2 回置き換えないように、左から 1 回だけなめる） */
function compile(d: Dialect): Compiled {
  const hit = compiled.get(d);
  if (hit) return hit;
  const rules = RULES[d];
  const re = new RegExp(rules.map((r) => `(${r.re})`).join("|"), "g");
  const c = { re, rules };
  compiled.set(d, c);
  return c;
}

function convertPlain(text: string, d: Dialect): string {
  const { re, rules } = compile(d);
  re.lastIndex = 0;
  return text.replace(re, (m: string, ...groups: unknown[]) => {
    const i = groups.findIndex((g) => g !== undefined);
    const rule = rules[i];
    if (!rule) return m;
    return typeof rule.to === "function" ? rule.to(m) : rule.to;
  });
}

/** 文の終わり（最後の文字の前の空白をのぞく）に、ギャルの ✨ を足すか */
const ENDS_WITH_TEXT = /[\p{L}\p{N}ー〜~。！!？?]$/u;

/** 本文をその口調に変える。URL・nostr:・ハッシュタグ・メンション・絵文字はそのまま */
export function convertDialect(text: string, d: Dialect): string {
  if (!text) return text;
  PROTECT.lastIndex = 0;
  const parts = text.split(PROTECT);
  // split に丸かっこ 1 つの正規表現を渡すと、奇数番目が切り分けたもの（変えないところ）
  const out = parts.map((p, i) => (i % 2 === 1 || !p ? p : convertPlain(p, d)));
  let result = out.join("");
  if (d === "gyaru") {
    const trimmed = result.trimEnd();
    const lastPart = out[out.length - 1] ?? "";
    // 最後が URL などで終わるときは足さない
    if (lastPart.trim() && ENDS_WITH_TEXT.test(trimmed)) result = `${trimmed}✨${result.slice(trimmed.length)}`;
  }
  return result;
}
