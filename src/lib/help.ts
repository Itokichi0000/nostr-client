// 使い方（src/help/guide.json）。アプリの中の「使い方」の画面・はじめてのガイドと、
// Nostr に置く解説サイト（nsite。scripts/make-help-site.mjs が同じ文から作り、scripts/deploy-site.sh で上げる）で同じ文を使う。
// 解説サイトを上げた人の npub は src/config/helpSite.json（deploy-site.sh が書く）。空のあいだは、アプリの中の「使い方」を開く
import { nip19 } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";

import site from "@/config/helpSite.json";
import guideEn from "@/help/guide.en.json";
import guide from "@/help/guide.json";
import { getLang } from "@/i18n";
import type { IconName } from "@/components/icons/Icon";
import { NSITE_GATEWAY } from "@/nostr/nsite";
import { openUrl } from "./openUrl";

export type GuideStep = { icon: IconName; color: string; title: string; body: string };
export type Guide = { title: string; lead: string; steps: GuideStep[]; faq: { q: string; a: string }[] };
export const GUIDE = guide as Guide;
/** 英語の使い方（src/help/guide.en.json）。並びと絵は日本語のものと同じ */
const GUIDE_EN = guideEn as Guide;

/** いまの言葉の使い方（描くときに呼ぶ） */
export function guideText(): Guide {
  return getLang() === "en" ? GUIDE_EN : GUIDE;
}

/** 解説サイトの公開鍵（hex）。npub が書かれていないか壊れていれば null */
export function helpSitePubkey(): string | null {
  try {
    const d = nip19.decode(site.npub);
    return d.type === "npub" ? d.data : null;
  } catch {
    return null;
  }
}

/** 解説サイトの URL（ゲートウェイで見る。いちばん上のサイトは <npub>.nsite.lol） */
export function helpSiteUrl(): string | null {
  return helpSitePubkey() ? `https://${site.npub}.${NSITE_GATEWAY}/` : null;
}

/** 左上の Noroshi を押したとき：解説サイトを上げてあればそれを開き、まだならアプリの中の「使い方」 */
export function openHelp() {
  const url = helpSiteUrl();
  if (url) openUrl(url);
  else router.push("/help");
}
