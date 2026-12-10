// 翻訳サーバー（LibreTranslate の形・DeepL）への頼み方と、返事の読み方。画面の部品・NDK・@/ を持たない
// （tests/unit/translateApi.test.ts が Node でそのまま読む）。実際に送るのは translate.ts。
//
// ・送る文は TRANSLATE_MAX_CHARS 文字まで（長い投稿は前の部分だけを訳す）
// ・返事は RESPONSE_MAX_BYTES まで読み、形を確かめる（知らない形・長すぎる訳は読めないものとする）
// ・URL は https だけ（allowLocalHttp のときだけ、このパソコンの http も。開発のテスト用リレーの設定）
// ・エラーは文でなく種類（TranslateFailure）で返す。画面の文は呼ぶ側が t() で作る
import { parseUrl, stripTrailingSlashes } from "./urlParts";

/** 翻訳のしかた。device：端末の中（できなければ Google 翻訳を開く。いままでどおり）、external：いつも Google 翻訳を開く */
export type TranslateBackend = "device" | "libre" | "deepl" | "external";
export const TRANSLATE_BACKENDS: TranslateBackend[] = ["device", "libre", "deepl", "external"];
/** 文を外の翻訳サーバーへ送るしかたか */
export const isServerBackend = (b: TranslateBackend) => b === "libre" || b === "deepl";

export type DeeplPlan = "free" | "pro";

/** 送る文の長さの上限（文字） */
export const TRANSLATE_MAX_CHARS = 4000;
/** 読む返事の大きさの上限（バイト） */
export const RESPONSE_MAX_BYTES = 128 * 1024;
/** 受け取る訳の長さの上限（文字）。これより長い訳は、おかしな返事として捨てる */
const MAX_RESULT_CHARS = 20_000;
/** API キーの長さの上限 */
export const API_KEY_MAX = 200;

export type TranslateFailure =
  | "badUrl" // URL が正しくない・https でない
  | "noKey" // API キーがない
  | "auth" // API キーが正しくない（401・403）
  | "rate" // 回数の上限（429）
  | "quota" // 文字数の上限（DeepL の 456）
  | "unsupported" // その言葉に対応していない（400）
  | "server" // ほかの失敗の返事
  | "parse" // 返事を読めない
  | "timeout" // 時間内に答えない
  | "network"; // つながらない（Web 版では、ブラウザからの通信を受け付けないサーバーも）

export type TranslateResult = { ok: true; text: string; from?: string } | { ok: false; failure: TranslateFailure; status?: number };

export type HttpRequest = { url: string; headers: Record<string, string>; body: string };

/** 言葉の名前（ISO-639-1 の 2 文字）だけを受け付ける。おかしなものは undefined */
export function cleanLangCode(code: unknown): string | undefined {
  if (typeof code !== "string") return undefined;
  const c = code.trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(c) ? c : undefined;
}

/** 送る文を上限で切る（サロゲートの途中で切らない） */
export function clipText(text: string): string {
  if (text.length <= TRANSLATE_MAX_CHARS) return text;
  let end = TRANSLATE_MAX_CHARS;
  const c = text.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return text.slice(0, end);
}

/**
 * LibreTranslate の URL（ユーザーが入れたもの）を、もとの URL（https://host[:port][/path]）にそろえる。
 * 末尾の「/」「/translate」は外す。https でない（allowLocalHttp のときの localhost の http を除く）・
 * 中に名前とパスワード・クエリのあるものは null
 */
export function normalizeLibreUrl(input: string, allowLocalHttp = false): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 512 || /\s/.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  const u = parseUrl(withScheme);
  if (!u || u.username || u.password || u.search || u.hash || !u.hostname) return null;
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && allowLocalHttp && local)) return null;
  let path = stripTrailingSlashes(u.pathname);
  if (path.toLowerCase().endsWith("/translate")) path = stripTrailingSlashes(path.slice(0, -"/translate".length));
  return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}${path}`;
}

/** 画面に出すホスト名（「libre.example.com」）。読めなければ空 */
export function endpointHost(url: string): string {
  const u = parseUrl(url);
  return u ? `${u.hostname}${u.port ? `:${u.port}` : ""}` : "";
}

/** LibreTranslate への頼み（POST {base}/translate、JSON） */
export function libreRequest(base: string, text: string, target: string, source?: string, apiKey?: string): HttpRequest {
  const body: Record<string, string> = { q: clipText(text), source: cleanLangCode(source) ?? "auto", target, format: "text" };
  const key = apiKey?.trim();
  if (key) body.api_key = key;
  return { url: `${base}/translate`, headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) };
}

/** 失敗の返事の種類 */
function failureOf(status: number, deepl: boolean): TranslateFailure {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate";
  if (deepl && status === 456) return "quota";
  if (status === 400) return "unsupported";
  return "server";
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

const okText = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= MAX_RESULT_CHARS;

/**
 * LibreTranslate の返事を読む：{ translatedText: string, detectedLanguage?: { language: string } }。
 * cut：返事が上限で切れた（読めないものとする）
 */
export function parseLibreResponse(status: number, body: string, cut = false): TranslateResult {
  if (status < 200 || status >= 300) return { ok: false, failure: failureOf(status, false), status };
  if (cut) return { ok: false, failure: "parse" };
  const j = parseJson(body);
  if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, failure: "parse" };
  const o = j as { translatedText?: unknown; detectedLanguage?: unknown };
  if (!okText(o.translatedText)) return { ok: false, failure: "parse" };
  const d = o.detectedLanguage;
  const from = d && typeof d === "object" && !Array.isArray(d) ? cleanLangCode((d as { language?: unknown }).language) : undefined;
  return { ok: true, text: o.translatedText, from };
}

/** DeepL の API の場所（Free と Pro で違う） */
export function deeplEndpoint(plan: DeeplPlan): string {
  return plan === "pro" ? "https://api.deepl.com/v2/translate" : "https://api-free.deepl.com/v2/translate";
}

/** Free の API キーは「:fx」で終わる（DeepL の決まり） */
export const deeplPlanOfKey = (key: string): DeeplPlan => (key.trim().endsWith(":fx") ? "free" : "pro");

/** DeepL の言葉の名前（訳す先の英語は EN-US。EN は古い書き方） */
function deeplTarget(lang: string): string {
  if (lang === "en") return "EN-US";
  if (lang === "pt") return "PT-BR";
  return lang.toUpperCase();
}

/** DeepL への頼み（POST、JSON、Authorization: DeepL-Auth-Key） */
export function deeplRequest(plan: DeeplPlan, apiKey: string, text: string, target: string, source?: string): HttpRequest {
  const body: { text: string[]; target_lang: string; source_lang?: string } = { text: [clipText(text)], target_lang: deeplTarget(target) };
  const src = cleanLangCode(source);
  if (src) body.source_lang = src.toUpperCase();
  return {
    url: deeplEndpoint(plan),
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `DeepL-Auth-Key ${apiKey.trim()}` },
    body: JSON.stringify(body),
  };
}

/** DeepL の返事を読む：{ translations: [{ text: string, detected_source_language?: string }] } */
export function parseDeeplResponse(status: number, body: string, cut = false): TranslateResult {
  if (status < 200 || status >= 300) return { ok: false, failure: failureOf(status, true), status };
  if (cut) return { ok: false, failure: "parse" };
  const j = parseJson(body);
  if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, failure: "parse" };
  const list = (j as { translations?: unknown }).translations;
  if (!Array.isArray(list) || list.length < 1) return { ok: false, failure: "parse" };
  const first = list[0] as { text?: unknown; detected_source_language?: unknown } | null;
  if (!first || typeof first !== "object" || !okText(first.text)) return { ok: false, failure: "parse" };
  return { ok: true, text: first.text, from: cleanLangCode(first.detected_source_language) };
}

/** API キーとして受け付ける形か（見える ASCII だけ・長さの上限） */
export function isApiKeyShape(key: string): boolean {
  const k = key.trim();
  return k.length > 0 && k.length <= API_KEY_MAX && /^[\x21-\x7e]+$/.test(k);
}
