// かんたん表示（2026-12-15、はじめての人の目で見た改善 #1）：
// はじめのうち（フォローが 10 人になるまで）は、上級者向けの道具を隠す。
// 隠すもの：見出しのリレーの札（つながらないときだけ出す）・メニューの上級者向けの項目（MenuItem の advanced）・
// 投稿画面の「そのほか」の遊びの札。設定 → 見た目 か、メニューのいちばん上から「すべての機能を出す」に切り替えられる
import { useFollows } from "@nostr-dev-kit/react";

import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { knownEmptyContacts } from "@/nostr/actions";

/** auto のとき、この人数より少なければかんたん表示 */
export const SIMPLE_UNTIL_FOLLOWS = 10;

/** いま、かんたん表示か */
export function useSimpleMode(): boolean {
  const pref = usePrefs((s) => s.simpleMode);
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  if (pref === "on") return true;
  if (pref === "off" || !me) return false;
  // フォロー一覧がまだ届いていないあいだ（0 人で、空だとわかっていない）は、前の人を驚かせないよう、すべてを出す
  if (follows.size === 0) return knownEmptyContacts(me);
  return follows.size < SIMPLE_UNTIL_FOLLOWS;
}
