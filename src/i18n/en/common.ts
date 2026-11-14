// よく使う短い言葉（ボタン・知らせ・設定の言葉）。画面のまとまりに属さないもの
import type { Dict } from "../index";
import { plural } from "../plural";

const common: Dict = {
  "言語": "Language",
  "表示する言葉": "Display language",
  "端末に合わせる": "Match device",
  "日本語": "Japanese",
  "English": "English",
  "端末の言葉が日本語なら日本語、それ以外なら英語で出します": "Japanese if your device is set to Japanese, otherwise English",
  "{n} 件": (v) => plural(v.n, "item", "items"),
};

export default common;
