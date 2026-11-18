// 絵文字だけ投稿：絵文字かどうかの判定と、絵文字のほかを落とす関数。画面の部品を持たない（tests/unit/emojiText.test.ts）。
//
// 残すもの：絵文字（肌の色・つなぎ・国旗・キーキャップを含む）、空白（半角・全角）と改行、カスタム絵文字の :shortcode:（NIP-30）。
// 1 文字ずつ見る（文の長さに比例する時間。量指定子のある正規表現を文の全体に当てない）

const PICTO = /\p{Extended_Pictographic}/u;
const FLAG = /\p{Regional_Indicator}/u;
/** カスタム絵文字（NIP-30 の shortcode は英数字と _。- と + も、よく使われるので通す） */
const SHORTCODE = /^:[A-Za-z0-9_+-]{1,64}:/;

const ZWJ = "‍";
const VS16 = "️";
const KEYCAP = "⃣";

const isSpace = (ch: string) => ch === " " || ch === "\n" || ch === "　";

/** 絵文字のうしろに付く印（つなぎ・絵文字の形で出す印・肌の色・旗のタグ） */
function follows(cp: number): boolean {
  return cp === 0x200d || cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff) || (cp >= 0xe0020 && cp <= 0xe007f);
}

/** 絵文字・空白・改行・:shortcode: だけを残す */
export function keepEmoji(text: string): string {
  const chars = Array.from(text);
  const out: string[] = [];
  /** ひとつ前に残したものが絵文字か（うしろに付く印を残してよいか） */
  let afterEmoji = false;
  // つなぎ（ZWJ）で終わったまま、つなぐ相手がなかったら、つなぎを外す
  const closeJoin = () => {
    while (out.length > 0 && out[out.length - 1] === ZWJ) out.pop();
  };
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (isSpace(ch)) {
      closeJoin();
      out.push(ch);
      afterEmoji = false;
      continue;
    }
    if (ch === ":") {
      const m = SHORTCODE.exec(chars.slice(i, i + 66).join(""));
      closeJoin();
      if (m) {
        out.push(m[0]);
        // shortcode は 1 文字が 1 つの符号単位なので、文字数だけ進める
        i += m[0].length - 1;
      }
      afterEmoji = false;
      continue;
    }
    // キーキャップ（1️⃣・#️⃣）：数字・#・* に、絵文字の形で出す印（なくてもよい）と囲みが続く
    if ((ch >= "0" && ch <= "9") || ch === "#" || ch === "*") {
      const withVs = chars[i + 1] === VS16 && chars[i + 2] === KEYCAP;
      closeJoin();
      if (withVs || chars[i + 1] === KEYCAP) {
        out.push(ch, ...(withVs ? [VS16, KEYCAP] : [KEYCAP]));
        i += withVs ? 2 : 1;
        afterEmoji = true;
      } else afterEmoji = false;
      continue;
    }
    if (PICTO.test(ch) || FLAG.test(ch)) {
      out.push(ch);
      afterEmoji = true;
      continue;
    }
    if (afterEmoji && follows(ch.codePointAt(0)!)) {
      out.push(ch);
      continue;
    }
    // そのほかの文字は落とす
    closeJoin();
    afterEmoji = false;
  }
  closeJoin();
  return out.join("");
}

/** 絵文字が 1 つ以上あって、絵文字（と空白・改行・:shortcode:）のほかがない */
export function isEmojiOnly(text: string): boolean {
  if (text.trim() === "") return false;
  return keepEmoji(text) === text;
}
