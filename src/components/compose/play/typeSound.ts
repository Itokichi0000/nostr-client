// タイプライター音（遊び機能 typeSound）：投稿を打つたびに小さな打鍵の音、送るときにベルの「チーン」。
// 札は出さない（機能がオンなら、いつも働く）。設定の「効果音」がオフなら鳴らさない（playSound が見る）。
// 続けて打っても重ならないよう、鳴らすのは 60ms に 1 回まで（lib/play/typeSound.ts）
import { playSound } from "@/lib/feedback";
import { shouldTick } from "@/lib/play/typeSound";
import { registerComposePlay } from "./registry";

let lastAt = 0;

registerComposePlay({
  id: "typeSound",
  flag: "typeSound",
  icon: "pencil",
  label: "タイプライター音", // i18n-ignore（札は出さない）
  short: "打鍵の音", // i18n-ignore（札は出さない）
  ambient: true,
  onType: (prev, next) => {
    const now = Date.now();
    if (!shouldTick(prev, next, now, lastAt)) return;
    lastAt = now;
    playSound("key");
  },
  onSent: () => playSound("ding"),
});
