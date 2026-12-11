// 投稿の翻訳。訳し方は設定で選ぶ（translatePrefs.ts の backend）：
// ・端末の中（初期）：ブラウザ（Chrome など）が端末の中で翻訳できるとき（Translator API）は、その場で訳を出す。
//   できないとき（iPhone 版・ほかのブラウザ）は Google 翻訳を開く（いままでどおり）
// ・LibreTranslate（自分で立てたサーバー・入れた URL）・DeepL（API キー）：本文をそのサーバーへ送って、訳をその場に出す
// ・外のアプリで開く：いつも Google 翻訳を開く
// 本文を外へ送るのは、押したときだけ。自動で訳すのは、端末の中で訳せるとき（auto）と、サーバーを選んで自動で訳すを
// 自分でオンにしたとき（autoServer）だけ。秘密鍵（nsec など）の入った本文は、どこにも送らない。訳す先は画面の言葉（日本語・英語）
import { create } from "zustand";
import { ZAPSTORE_BUILD } from "./zapstoreBuild";

import { getLang, t } from "@/i18n";
import { onMemoryPressure } from "./memoryTrim";
import { openUrl } from "./openUrl";
import { usePrefs } from "./prefs";
import { fetchNoRedirect, readTextUpTo, timeoutSignal } from "./safeFetch";
import { findSecret } from "./secretText";
import {
  clipText,
  deeplRequest,
  endpointHost,
  isServerBackend,
  libreRequest,
  normalizeLibreUrl,
  parseDeeplResponse,
  parseLibreResponse,
  RESPONSE_MAX_BYTES,
  type HttpRequest,
  type TranslateFailure,
  type TranslateResult,
} from "./translateApi";
import { getTranslateKey } from "./translateKeys";
import { useTranslatePrefs } from "./translatePrefs";
import { safeEncode } from "./urlParts";

type Entry =
  | { state: "loading"; auto?: boolean }
  /** via：訳したサーバーのホスト名（端末の中で訳したときはなし） */
  | { state: "done"; text: string; from?: string; auto?: boolean; hidden?: boolean; via?: string }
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

// ─── 翻訳サーバー（LibreTranslate・DeepL） ───────────────

/** 返事を待つ長さ */
const SERVER_TIMEOUT_MS = 15_000;

/** 開発のテスト用リレーの設定のときだけ、このパソコンの http の翻訳サーバーも使える（mediaUrl.ts と同じ決まり） */
const allowLocalHttp = () => usePrefs.getState().relayMode === "dev";

/** 頼みを組み立てる（URL・キーがないときは失敗の種類） */
async function buildRequest(text: string, source?: string): Promise<{ req: HttpRequest; deepl: boolean; host: string } | { failure: TranslateFailure }> {
  const p = useTranslatePrefs.getState();
  const to = targetLanguage();
  if (p.backend === "libre") {
    const base = normalizeLibreUrl(p.libreUrl, allowLocalHttp());
    if (!base) return { failure: "badUrl" };
    const key = await getTranslateKey("libre");
    return { req: libreRequest(base, text, to, source, key ?? undefined), deepl: false, host: endpointHost(base) };
  }
  const key = await getTranslateKey("deepl");
  if (!key) return { failure: "noKey" };
  const req = deeplRequest(p.deeplPlan, key, text, to, source);
  return { req, deepl: true, host: endpointHost(req.url) };
}

/** 翻訳サーバーに頼む。本文・API キーは記録に出さない */
async function translateOnServer(text: string, source?: string): Promise<TranslateResult & { host?: string }> {
  const built = await buildRequest(clipText(text), source);
  if ("failure" in built) return { ok: false, failure: built.failure };
  const { req, deepl, host } = built;
  let res: Response;
  const signal = timeoutSignal(SERVER_TIMEOUT_MS);
  try {
    res = await fetchNoRedirect(req.url, { method: "POST", headers: req.headers, body: req.body, signal });
  } catch {
    return { ok: false, failure: signal.aborted ? "timeout" : "network", host };
  }
  try {
    const { text: body, cut } = await readTextUpTo(res, RESPONSE_MAX_BYTES);
    const r = deepl ? parseDeeplResponse(res.status, body, cut) : parseLibreResponse(res.status, body, cut);
    return { ...r, host };
  } catch {
    return { ok: false, failure: signal.aborted ? "timeout" : "network", host };
  }
}

/** 失敗の種類を、画面に出す文に */
function failureMessage(f: TranslateFailure, status?: number): string {
  switch (f) {
    case "badUrl":
      return t("翻訳サーバーの URL が入っていません。設定の「投稿の翻訳」で入れてください");
    case "noKey":
      return t("API キーが入っていません。設定の「投稿の翻訳」で入れてください");
    case "auth":
      return t("API キーが正しくありません");
    case "rate":
      return t("翻訳サーバーの回数の上限に達しました。しばらくしてからもう一度試してください");
    case "quota":
      return t("DeepL の文字数の上限に達しました");
    case "unsupported":
      return t("この言葉には対応していません");
    case "parse":
      return t("翻訳サーバーの返事を読めませんでした");
    case "timeout":
      return t("翻訳サーバーが時間内に答えませんでした");
    case "network":
      return t("翻訳サーバーにつながりませんでした");
    default:
      return t("翻訳サーバーがエラーを返しました（{status}）", { status: status ?? "?" });
  }
}

/** 秘密鍵の入った本文を、外の翻訳に送らない */
const SECRET_MESSAGE = () => t("秘密鍵の入った投稿は、外の翻訳に送りません");

function openGoogle(id: string, text: string, from?: string) {
  // Zapstore 版は Google 翻訳を開かない（src/lib/zapstoreBuild.ts）
  if (ZAPSTORE_BUILD) {
    set(id, { state: "error", message: t("この版では Google 翻訳を使いません。設定の「投稿の翻訳」で翻訳サーバー（LibreTranslate・DeepL など）を入れると訳せます") });
    return;
  }
  if (findSecret(text)) {
    set(id, { state: "error", message: SECRET_MESSAGE() });
    return;
  }
  const q = safeEncode(text.slice(0, 4000));
  if (q === null) {
    set(id, { state: "error", message: t("訳せませんでした") });
    return;
  }
  openUrl(`https://translate.google.com/?sl=${from ?? "auto"}&tl=${targetLanguage()}&op=translate&text=${q}`);
}

/**
 * 投稿を訳す（押したとき）。source：わかっていれば元の言葉（ISO-639-1）。
 * 訳はこのアプリを開いているあいだだけ覚える
 */
export async function translateNote(id: string, text: string, source?: string): Promise<void> {
  const to = targetLanguage();
  const had = useTranslations.getState().byId[id];
  // もう訳してあれば、しまっていた訳を出すだけ
  if (had?.state === "done") return setTranslationHidden(id, false);
  if (had?.state === "loading") return;
  const backend = useTranslatePrefs.getState().backend;
  if (backend === "external") return openGoogle(id, text, source);
  if (isServerBackend(backend)) {
    if (findSecret(text)) {
      set(id, { state: "error", message: SECRET_MESSAGE() });
      return;
    }
    set(id, { state: "loading" });
    const r = await translateOnServer(text, source);
    if (!r.ok) {
      set(id, { state: "error", message: failureMessage(r.failure, r.status) });
      return;
    }
    const from = r.from ?? source;
    if (from === to) {
      set(id, { state: "error", message: t("もう{lang}です", { lang: languageName(to) }) });
      return;
    }
    set(id, { state: "done", text: r.text, from, via: r.host });
    return;
  }
  if (!g.Translator) return openGoogle(id, text, source);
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
    openGoogle(id, text, source);
  }
}

// ─── 自動で訳す ───────────────

/** 自動で訳すのを試した投稿（うまくいかなかったものも。行を使い回しても訳し直さない） */
const tried = new Set<string>();
const queue: { id: string; text: string; from: string }[] = [];
let running = 0;
/** 同時に訳すのは 2 つまで */
const CONCURRENT = 2;
/** 翻訳サーバーに自動で頼むのは、1 分に SERVER_AUTO_PER_MIN 回まで（スクロールしただけで回数・文字数を使い切らない） */
const SERVER_AUTO_PER_MIN = 20;
const serverAutoTimes: number[] = [];

/** 自動で訳せるか：端末の中で訳せて「自動で訳す」がオン、または翻訳サーバーを選んで「自動で訳す」を自分でオンにしたとき */
export function canAutoTranslate(): boolean {
  const p = useTranslatePrefs.getState();
  if (p.backend === "device") return p.auto && !!g.Translator;
  if (isServerBackend(p.backend)) return p.autoServer;
  return false;
}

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
  if (!canAutoTranslate()) {
    tried.delete(id);
    return;
  }
  if (isServerBackend(useTranslatePrefs.getState().backend)) {
    if (findSecret(text)) return;
    const now = Date.now();
    while (serverAutoTimes.length > 0 && now - serverAutoTimes[0] > 60_000) serverAutoTimes.shift();
    if (serverAutoTimes.length >= SERVER_AUTO_PER_MIN) {
      // 上限のあいだは見送る（また見えたときに試す）
      tried.delete(id);
      return;
    }
    serverAutoTimes.push(now);
    const r = await translateOnServer(text, from);
    // 訳せなかったら黙って原文のまま
    if (!r.ok || (r.from ?? from) === to) return;
    if (!useTranslations.getState().byId[id]) set(id, { state: "done", text: r.text, from: r.from ?? from, auto: true, via: r.host });
    return;
  }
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
 * 見えている投稿を自動で訳す（設定で自動翻訳をオンにしたとき）。1 つの投稿は 1 回だけ試す
 */
export function autoTranslate(id: string, text: string, from: string) {
  if (!canAutoTranslate() || tried.has(id) || from === targetLanguage()) return;
  tried.add(id);
  if (tried.size > 2000) tried.delete(tried.values().next().value as string);
  // 並びすぎたら古いもの（もう画面の外）を捨てる
  queue.push({ id, text: clipText(text), from });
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
