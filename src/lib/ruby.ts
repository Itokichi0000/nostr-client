// ルビ（ふりがな）：小説の投稿サイトと同じ書き方を読む。
//   ｜漢字《かんじ》 … ｜から《までを親文字にする（かなや英字にも付けられる）
//   漢字《かんじ》   … 《の直前の漢字の続きを親文字にする
// ほかのクライアントでは、記号のまま見える
export type RubyPart = string | { base: string; ruby: string };

// i18n-ignore（漢字を見分ける文字の並び）
const KANJI = "\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF々〆ヶ";
// 他人が書いた文に当てるので、量指定子には上限を付ける
// i18n-ignore
const RUBY = new RegExp(`[｜|]([^｜|《》\\n]{1,20})《([^《》\\n]{1,30})》|([${KANJI}]{1,20})《([^《》\\n]{1,30})》`, "gu");

/** ルビの書き方がありそうか（ないものは、ふつうの文のまま速く返す） */
export const hasRuby = (text: string) => text.includes("《");

/** 文をルビのところで分ける */
export function parseRuby(text: string): RubyPart[] {
  if (!hasRuby(text)) return [text];
  const out: RubyPart[] = [];
  let last = 0;
  for (const m of text.matchAll(RUBY)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const base = m[1] ?? m[3];
    const ruby = (m[2] ?? m[4]).trim();
    out.push(ruby ? { base, ruby } : base);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** ルビを外した文（読み上げ・数えるとき）。「漢字（かんじ）」の形にする */
export function rubyPlain(text: string): string {
  return parseRuby(text)
    // i18n-ignore（読み上げのための形）
    .map((p) => (typeof p === "string" ? p : `${p.base}（${p.ruby}）`))
    .join("");
}
