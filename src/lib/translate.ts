// 投稿の翻訳。ブラウザ（Chrome など）が端末の中で翻訳できるとき（Translator API）は、その場で訳を出す。
// できないとき（iPhone 版・ほかのブラウザ）は Google 翻訳を開く。本文を外へ送るのは、押したときだけ。
// 自動で訳す（設定）のは、端末の中で訳せるときだけ（外へは何も送らない）。訳す先は画面の言葉（日本語・英語）
import { create } from "zustand";

import { getLang, t } from "@/i18n";
import { onMemoryPressure } from "./memoryTrim";
import { openUrl } from "./openUrl";

type Entry =
  | { state: "loading"; auto?: boolean }
  | { state: "done"; text: string; from?: string; auto?: boolean; hidden?: boolean }
  | { state: "error"; message: string };

export const useTranslations = create<{ byId: Record<string, Entry> }>()(() => ({ byId: {} }));

type TranslatorApi = {
  availability: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
  create: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<{ translate: (t: string) => Promise<string> }>;
};
type DetectorApi = { create: () => Promise<{ detect: (t: string) => Promise<{ detectedLanguage: string; confidence: number }[]> }> };

const g = globalThis as { Translator?: TranslatorApi; LanguageDetector?: DetectorApi };

/** 訳す先：画面の言葉 */
export function targetLanguage(): string {
  return getLang();
}

/** この端末の中で訳せるか（Chrome などの Translator API）。iPhone・Android・Safari では訳せない（Google 翻訳を開く） */
export const canTranslateOnDevice = () => !!g.Translator;

const LANG_NAME: Record<string, string> = { en: "英語", ja: "日本語", es: "スペイン語", pt: "ポルトガル語", de: "ドイツ語", fr: "フランス語", zh: "中国語", ko: "韓国語", ru: "ロシア語", it: "イタリア語" }; // i18n-ignore（出すところで t() で訳す）
export const languageName = (code?: string) => (code ? (LANG_NAME[code] ? t(LANG_NAME[code]) : code) : "");

/** 覚えておく訳の数（古いものから忘れる） */
const MAX = 300;

const set = (id: string, e: Entry | null) =>
  useTranslations.setState((s) => {
    const byId = { ...s.byId };
    delete byId[id];
    if (e) {
      byId[id] = e;
      const keys = Object.keys(byId);
      for (let i = 0; i < keys.length - MAX; i++) delete byId[keys[i]];
    }
    return { byId };
  });

export function clearTranslation(id: string) {
  set(id, null);
}

/** 訳をしまって原文だけにする・もう一度出す（訳は覚えたまま。行を使い回しても消えない） */
export function setTranslationHidden(id: string, hidden: boolean) {
  const e = useTranslations.getState().byId[id];
  if (e?.state === "done") set(id, { ...e, hidden });
}

/** 言葉の組ごとに、翻訳の部品を 1 つだけ作る（作るのが重い） */
const translators = new Map<string, Promise<{ translate: (t: string) => Promise<string> }>>();
function translator(from: string, to: string) {
  const key = `${from}>${to}`;
  let p = translators.get(key);
  if (!p) {
    p = g.Translator!.create({ sourceLanguage: from, targetLanguage: to });
    translators.set(key, p);
    p.catch(() => translators.delete(key));
  }
  return p;
}

/** すぐ使えるか（"available"）。言葉の組ごとに覚える */
const ready = new Map<string, Promise<boolean>>();
function readyOnDevice(from: string, to: string): Promise<boolean> {
  const key = `${from}>${to}`;
  let p = ready.get(key);
  if (!p) {
    p = g
      .Translator!.availability({ sourceLanguage: from, targetLanguage: to })
      .then((a) => a === "available")
      .catch(() => false);
    ready.set(key, p);
  }
  return p;
}

async function detectSource(text: string): Promise<string | undefined> {
  if (!g.LanguageDetector) return undefined;
  try {
    const detector = await g.LanguageDetector.create();
    const from = (await detector.detect(text))[0]?.detectedLanguage?.split("-")[0];
    return from && from !== "und" ? from : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 投稿を訳す（押したとき）。source：わかっていれば元の言葉（ISO-639-1）。
 * 訳はこのアプリを開いているあいだだけ覚える
 */
export async function translateNote(id: string, text: string, source?: string): Promise<void> {
  const to = targetLanguage();
  const google = (from?: string) =>
    openUrl(`https://translate.google.com/?sl=${from ?? "auto"}&tl=${to}&op=translate&text=${encodeURIComponent(text.slice(0, 4000))}`);
  const had = useTranslations.getState().byId[id];
  // もう訳してあれば、しまっていた訳を出すだけ
  if (had?.state === "done") return setTranslationHidden(id, false);
  if (had?.state === "loading") return;
  if (!g.Translator) {
    google(source);
    return;
  }
  set(id, { state: "loading" });
  try {
    const from = source ?? (await detectSource(text));
    if (!from) throw new Error(t("言語がわかりませんでした"));
    if (from === to) {
      set(id, { state: "error", message: t("もう{lang}です", { lang: languageName(to) }) });
      return;
    }
    const tr = await translator(from, to);
    set(id, { state: "done", text: await tr.translate(text), from });
  } catch {
    // ブラウザの翻訳の部品がない・その言葉に対応していないときは、Google 翻訳で開く
    set(id, null);
    google(source);
  }
}

/** 自動で訳すのを試した投稿（うまくいかなかったものも。行を使い回しても訳し直さない） */
const tried = new Set<string>();
const queue: { id: string; text: string; from: string }[] = [];
let running = 0;
/** 同時に訳すのは 2 つまで */
const CONCURRENT = 2;

function pump() {
  while (running < CONCURRENT && queue.length > 0) {
    const job = queue.shift()!;
    running++;
    void autoOne(job).finally(() => {
      running--;
      pump();
    });
  }
}

async function autoOne({ id, text, from }: { id: string; text: string; from: string }) {
  const to = targetLanguage();
  // 押して訳しているもの・しまったものは触らない
  if (useTranslations.getState().byId[id]) return;
  // モデルをこれから取りに行く言葉は、自動では訳さない（取りに行くのは押したときだけ）
  if (!(await readyOnDevice(from, to))) return;
  try {
    const tr = await translator(from, to);
    const text2 = await tr.translate(text);
    if (!useTranslations.getState().byId[id]) set(id, { state: "done", text: text2, from, auto: true });
  } catch {
    // 訳せなかったら黙って原文のまま
  }
}

/**
 * 見えている投稿を自動で訳す（設定で自動翻訳をオンにしたとき）。端末の中で訳せるときだけ。
 * 1 つの投稿は 1 回だけ試す
 */
export function autoTranslate(id: string, text: string, from: string) {
  if (!g.Translator || tried.has(id) || from === targetLanguage()) return;
  tried.add(id);
  if (tried.size > 2000) tried.delete(tried.values().next().value as string);
  // 並びすぎたら古いもの（もう画面の外）を捨てる
  queue.push({ id, text: text.slice(0, 4000), from });
  if (queue.length > 12) tried.delete(queue.shift()!.id);
  pump();
}

// メモリが足りないときは忘れる（押せばまた訳せる）
onMemoryPressure((level) => {
  if (level !== "hard") return;
  useTranslations.setState({ byId: {} });
  tried.clear();
  translators.clear();
});
