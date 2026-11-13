// 川柳・俳句（["noroshi-verse","5-7-5"]）と縦書き（["noroshi-vertical","1"]）の印を読む。
// 投稿画面から付けるのはやめた（2026-11-13）が、前に上げた投稿・ほかの Noroshi の投稿は短冊・縦書きで出す

/** 投稿の印（ほかのクライアントでは、ただの 3 行の文に見える） */
export const VERSE_TAG = "noroshi-verse";
export const VERSE_SHAPE = "5-7-5";
/** 縦書きの印 */
export const VERTICAL_TAG = "noroshi-vertical";

/** 本文を縦書き・短冊で出すか（川柳の印か、縦書きの印） */
export function verticalMode(tags: string[][]): "verse" | "vertical" | null {
  let vertical = false;
  for (const t of tags) {
    if (t[0] === VERSE_TAG && t[1] === VERSE_SHAPE) return "verse";
    if (t[0] === VERTICAL_TAG && t[1] === "1") vertical = true;
  }
  return vertical ? "vertical" : null;
}
