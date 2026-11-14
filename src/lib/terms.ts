// 利用規約・プライバシーポリシー（src/legal/legal.json）への同意。
// App Store の決まり（ガイドライン 1.2：人が書いたものを見せるアプリは、不快な内容を許さない規約への同意を求める）のため、
// ログインの前に 1 回だけ同意してもらう。規約を変えたら TERMS_VERSION を上げる（もう一度同意してもらう）。
// 同じ文が Web の public/terms.html・privacy.html にもある（scripts/make-legal-pages.mjs が作る）。
// 英語の訳は src/legal/legal.en.json（最終更新の日と連絡先は legal.json のものを使う。Web は public/terms-en.html・privacy-en.html）。
import { create } from "zustand";

import { getLang } from "@/i18n";
import legalEn from "@/legal/legal.en.json";
import legal from "@/legal/legal.json";
import { kv } from "./kv";

export const TERMS_VERSION = 1;
const KEY = "noroshi.terms";

export type LegalDoc = "terms" | "privacy";
export type LegalSection = { h: string; p: string[] };
export type LegalText = { title: string; lead: string; sections: LegalSection[] };

export type Legal = { updated: string; contact: string } & Record<LegalDoc, LegalText>;
export const LEGAL: Legal = legal;
const LEGAL_EN: Legal = { ...legal, ...legalEn };

/** いまの言葉の規約・ポリシー（描くときに呼ぶ） */
export function legalText(): Legal {
  return getLang() === "en" ? LEGAL_EN : LEGAL;
}

function readAccepted(): boolean {
  try {
    return Number(kv.getItem(KEY)) >= TERMS_VERSION;
  } catch {
    return false;
  }
}

export const useTerms = create<{ accepted: boolean }>(() => ({ accepted: readAccepted() }));

export function acceptTerms() {
  try {
    kv.setItem(KEY, String(TERMS_VERSION));
  } catch {}
  useTerms.setState({ accepted: true });
}
