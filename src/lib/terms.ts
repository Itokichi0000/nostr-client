// 利用規約・プライバシーポリシー（src/legal/legal.json）への同意。
// App Store の決まり（ガイドライン 1.2：人が書いたものを見せるアプリは、不快な内容を許さない規約への同意を求める）のため、
// ログインの前に 1 回だけ同意してもらう。規約を変えたら TERMS_VERSION を上げる（もう一度同意してもらう）。
// 同じ文が Web の public/terms.html・privacy.html にもある（scripts/make-legal-pages.mjs が作る）。
import { create } from "zustand";

import legal from "@/legal/legal.json";
import { kv } from "./kv";

export const TERMS_VERSION = 1;
const KEY = "noroshi.terms";

export type LegalDoc = "terms" | "privacy";
export type LegalSection = { h: string; p: string[] };
export type LegalText = { title: string; lead: string; sections: LegalSection[] };

export const LEGAL: { updated: string; contact: string } & Record<LegalDoc, LegalText> = legal;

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
