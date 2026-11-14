// i18n-ignore-file（日本語・ほかの言葉を見分けるための文字と言葉の表。画面には出さない）
// 投稿がどの言葉で書かれているかを、文字の種類とよく出る短い言葉から推しはかる（ライブラリなし・端末の中だけ）。
// 使うところ：言葉ごとのフィード（English・中文など）、投稿の「翻訳する」を出すかどうか。
// NIP-32 の言葉のラベル（["l", "en", "ISO-639-1"]）があれば、それを先に信じる
//
// 決まり：本文は先頭 2000 文字だけを見る（長い投稿で重くしない）。URL・nostr:・メンション・タグは外してから数える

export type PostLang = "ja" | "zh" | "ko" | "en" | "es" | "pt" | "de" | "fr" | "ru" | "other";

export const POST_LANGS: PostLang[] = ["ja", "zh", "ko", "en", "es", "pt", "de", "fr", "ru"];

const MAX_CHARS = 2000;

/** ラテン文字の言葉ごとの、よく出る短い言葉（多いほうを選ぶ） */
const WORDS: Record<"en" | "es" | "pt" | "de" | "fr", Set<string>> = {
  en: new Set("the and is are was were you your i it this that to of in for on with have has not but what just my me we they be at so do can will all about like".split(" ")),
  es: new Set("el la los las de que y en un una es por para con no se lo como pero más mi muy está hola gracias también".split(" ")),
  pt: new Set("o a os as de que e em um uma é por para com não se do da no na mais muito você obrigado também está".split(" ")),
  de: new Set("der die das und ist nicht ich du wir sie es ein eine zu mit auf für von dem den auch aber sehr danke".split(" ")),
  fr: new Set("le la les de des et est un une que qui pour pas en du dans sur avec ce je tu nous vous mais très merci".split(" ")),
};

function cleanText(text: string): string {
  return text
    .slice(0, MAX_CHARS)
    .replace(/https?:\/\/\S{1,2000}/g, " ")
    .replace(/nostr:[a-z0-9]{1,2000}/gi, " ")
    .replace(/(^|\s)[#@][^\s#@]{1,80}/g, " ")
    .replace(/:[a-z0-9_-]{1,60}:/gi, " ");
}

/** NIP-32 の言葉のラベル（ISO-639-1） */
export function labeledLang(tags: string[][] | undefined): PostLang | null {
  if (!tags) return null;
  for (const t of tags) {
    if (t[0] === "l" && t[2] === "ISO-639-1" && typeof t[1] === "string") {
      const code = t[1].toLowerCase().slice(0, 2) as PostLang;
      if (POST_LANGS.includes(code)) return code;
    }
  }
  return null;
}

/** 本文の言葉。短すぎる・絵文字だけ・URL だけのときは null（わからない） */
export function detectLang(text: string, tags?: string[][]): PostLang | null {
  const labeled = labeledLang(tags);
  if (labeled) return labeled;
  const s = cleanText(text);
  let kana = 0;
  let han = 0;
  let hangul = 0;
  let latin = 0;
  let cyr = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0xff66 && c <= 0xff9d)) kana++;
    else if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) han++;
    else if ((c >= 0xac00 && c <= 0xd7af) || (c >= 0x1100 && c <= 0x11ff)) hangul++;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f)) latin++;
    else if (c >= 0x400 && c <= 0x4ff) cyr++;
  }
  const letters = kana + han + hangul + latin + cyr;
  if (letters < 2) return null;
  // かなが少しでもあれば日本語（漢字だけの短い日本語は中国語と見分けにくいので、かなを手がかりにする）
  if (kana > 0 && kana + han >= letters * 0.3) return "ja";
  if (hangul >= letters * 0.3) return "ko";
  if (han >= letters * 0.3) return "zh";
  if (cyr >= letters * 0.4) return "ru";
  if (latin >= letters * 0.5) {
    if (latin < 6) return null;
    const words = s.toLowerCase().match(/[a-zà-ÿ']{1,20}/g) ?? [];
    let best: PostLang = "other";
    let bestScore = 0;
    for (const lang of Object.keys(WORDS) as (keyof typeof WORDS)[]) {
      let score = 0;
      for (const w of words) if (WORDS[lang].has(w)) score++;
      if (score > bestScore) {
        bestScore = score;
        best = lang;
      }
    }
    // 短い言葉が 1 つも当たらないときは、英語の名前・単語だけのことが多いので英語とみる
    return bestScore === 0 ? (words.length <= 3 ? null : "en") : best;
  }
  return "other";
}

/** 画面の言葉（ja・en）と違う言葉で書かれているか（「翻訳する」を出すかどうか） */
export function isForeign(text: string, uiLang: "ja" | "en", tags?: string[][]): boolean {
  const lang = detectLang(text, tags);
  if (!lang) return false;
  return lang !== uiLang;
}
