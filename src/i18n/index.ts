// 画面の言葉（日本語・英語）。文は日本語のまま書き、t("日本語の文") で引く。
// 英語のときは辞書（src/i18n/en/*.ts）の訳を返し、訳がなければ日本語のまま返す（壊れずに出る。npm run check:i18n が足りない訳を出す）。
//
// 決まり：
// - t() はモジュールの読み込みのとき（ファイルのいちばん上の定数など）に呼ばない。描くとき・知らせを出すときに呼ぶ
//   （言葉を切り替えると根元から描き直すので、描くときに呼んだものはすべて新しい言葉になる）
// - 定数の並び（タブの名前など）は日本語のまま持ち、出すところで t(item.label) とする（鍵が日本語の文なので、そのまま引ける）
// - 差し込む値は {name} で書く：t("{n} 件の投稿", { n })。英語の訳は文字列か、数で形を変える関数
// - このファイルは prefs.ts を import しない（prefs.ts が読み込む部品から t を使うため。言葉の設定は kv から直に読む）
import { create } from "zustand";

import { kv } from "@/lib/kv";
import { EN } from "./en";

export type Lang = "ja" | "en";
/** 設定の値：端末に合わせる・日本語・英語 */
export type LangPref = "auto" | Lang;
export const LANG_PREFS: LangPref[] = ["auto", "ja", "en"];
export const isLangPref = (v: unknown): v is LangPref => v === "auto" || v === "ja" || v === "en";

/** 訳：文字列か、差し込む値から作る関数（数で単数・複数を変えるときなど） */
export type Vars = Record<string, string | number>;
export type Translation = string | ((v: Vars) => string);
export type Dict = Record<string, Translation>;

/** 端末（iPhone・Android・ブラウザ）の言葉。日本語でなければ英語 */
export function deviceLang(): Lang {
  try {
    const nav = (globalThis as { navigator?: { language?: string; languages?: readonly string[] } }).navigator;
    const tags = [...(nav?.languages ?? []), nav?.language, Intl.DateTimeFormat().resolvedOptions().locale].filter(
      (x): x is string => typeof x === "string" && x.length > 0,
    );
    const first = tags[0];
    if (!first) return "ja";
    return first.toLowerCase().startsWith("ja") ? "ja" : "en";
  } catch {
    return "ja";
  }
}

export function resolveLang(pref: LangPref | undefined): Lang {
  return pref === "ja" || pref === "en" ? pref : deviceLang();
}

/** 保存してある設定（sats-os-nostr.prefs の language）を、prefs.ts を通さずに読む */
function storedPref(): LangPref {
  try {
    const raw = kv.getItem("sats-os-nostr.prefs");
    if (!raw) return "auto";
    const v = (JSON.parse(raw) as { state?: { language?: unknown } }).state?.language;
    return isLangPref(v) ? v : "auto";
  } catch {
    return "auto";
  }
}

let current: Lang = resolveLang(storedPref());

/** 描き直しのための置き場（useLang が見る） */
const useLangStore = create<{ lang: Lang }>()(() => ({ lang: current }));

export function getLang(): Lang {
  return current;
}

/** 言葉を決める（設定を変えたとき・起動したとき。同じなら何もしない） */
export function applyLangPref(pref: LangPref | undefined): Lang {
  const next = resolveLang(pref);
  if (next !== current) {
    current = next;
    useLangStore.setState({ lang: next });
  }
  syncDocumentLang(next);
  return next;
}

function syncDocumentLang(lang: Lang) {
  try {
    const doc = (globalThis as { document?: { documentElement?: { lang?: string } } }).document;
    if (doc?.documentElement && doc.documentElement.lang !== lang) doc.documentElement.lang = lang;
  } catch {
    // ブラウザでないとき
  }
}

/** いまの言葉（変わったら描き直す） */
export function useLang(): Lang {
  return useLangStore((s) => s.lang);
}

export const isEnglish = () => current === "en";

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w{1,40})\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
}

/** 画面の文。日本語の文を鍵にして、英語のときは訳を返す（訳がなければ日本語のまま） */
export function t(ja: string, vars?: Vars): string {
  if (current === "en" && ja) {
    const hit = Object.hasOwn(EN, ja) ? EN[ja] : undefined;
    if (hit !== undefined) return typeof hit === "function" ? hit(vars ?? {}) : fill(hit, vars);
  }
  return fill(ja, vars);
}

/**
 * 場面によって英語を分けたい言葉（同じ日本語でも、DM の「取り消す」は Unsend、バッジの「取り消す」は Revoke など）。
 * 辞書に「場面|日本語」の鍵があればそれ、なければ「日本語」の訳。日本語のときは ja のまま
 */
export function tc(context: string, ja: string, vars?: Vars): string {
  if (current === "en" && ja) {
    const key = `${context}|${ja}`;
    const hit = Object.hasOwn(EN, key) ? EN[key] : undefined;
    if (hit !== undefined) return typeof hit === "function" ? hit(vars ?? {}) : fill(hit, vars);
  }
  return t(ja, vars);
}

/** 訳があるか（自動の確認・言葉で中身を変えたいところ） */
export function hasTranslation(ja: string): boolean {
  return Object.hasOwn(EN, ja);
}

export { plural } from "./plural";
