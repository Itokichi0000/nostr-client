// 英語の辞書。画面のまとまりごとにファイルを分けている（作業をいくつかに分けても、ぶつからないように）。
// 鍵は t() に渡す日本語の文そのもの。同じ鍵を 2 つのファイルに書いたときは、あとのファイルが勝つ（npm run check:i18n が知らせる）
import type { Dict } from "../index";

import common from "./common";

export const EN_PARTS: Record<string, Dict> = {
  common,
};

export const EN: Dict = Object.assign({}, ...Object.values(EN_PARTS)) as Dict;
