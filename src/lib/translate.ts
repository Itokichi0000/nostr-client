// 投稿の翻訳。ブラウザ（Chrome など）が端末の中で翻訳できるとき（Translator API）は、その場で訳を出す。
// できないとき（iPhone 版・ほかのブラウザ）は Google 翻訳を開く。本文を外へ送るのは、押したときだけ
import { create } from "zustand";

import { openUrl } from "./openUrl";

type Entry = { state: "loading" } | { state: "done"; text: string; from?: string } | { state: "error"; message: string };

export const useTranslations = create<{ byId: Record<string, Entry> }>()(() => ({ byId: {} }));

type TranslatorApi = {
  availability: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
  create: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<{ translate: (t: string) => Promise<string> }>;
};
type DetectorApi = { create: () => Promise<{ detect: (t: string) => Promise<{ detectedLanguage: string; confidence: number }[]> }> };

const g = globalThis as { Translator?: TranslatorApi; LanguageDetector?: DetectorApi; navigator?: { language?: string } };

export function targetLanguage(): string {
  return (g.navigator?.language ?? "ja").split("-")[0] || "ja";
}

const LANG_NAME: Record<string, string> = { en: "英語", ja: "日本語", es: "スペイン語", pt: "ポルトガル語", de: "ドイツ語", fr: "フランス語", zh: "中国語", ko: "韓国語", ru: "ロシア語", it: "イタリア語" };
export const languageName = (code?: string) => (code ? (LANG_NAME[code] ?? code) : "");

const set = (id: string, e: Entry | null) =>
  useTranslations.setState((s) => {
    const byId = { ...s.byId };
    if (e) byId[id] = e;
    else delete byId[id];
    return { byId };
  });

export function clearTranslation(id: string) {
  set(id, null);
}

/** 投稿を訳す。訳はこの画面のあいだだけ覚える */
export async function translateNote(id: string, text: string): Promise<void> {
  const to = targetLanguage();
  const google = () => openUrl(`https://translate.google.com/?sl=auto&tl=${to}&op=translate&text=${encodeURIComponent(text.slice(0, 4000))}`);
  if (!g.Translator || !g.LanguageDetector) {
    google();
    return;
  }
  set(id, { state: "loading" });
  try {
    const detector = await g.LanguageDetector.create();
    const from = (await detector.detect(text))[0]?.detectedLanguage?.split("-")[0];
    if (!from || from === "und") throw new Error("言語がわかりませんでした");
    if (from === to) {
      set(id, { state: "error", message: `もう${languageName(to)}です` });
      return;
    }
    const tr = await g.Translator.create({ sourceLanguage: from, targetLanguage: to });
    set(id, { state: "done", text: await tr.translate(text), from });
  } catch {
    // ブラウザの翻訳の部品がない・その言葉に対応していないときは、Google 翻訳で開く
    set(id, null);
    google();
  }
}
