// 酔っ払いガード（遊び機能 drunkGuard）：決めた時間帯（初期は 23 時〜5 時）に投稿しようとすると、送る前に
// 2 けたの足し算を出す。正しく答えたら送る。まちがえた・閉じたら送らない（打った文は残る）。
// 札は出さない（機能がオンなら、いつも働く）。時間帯は 設定 →「遊び機能」（components/settings/play/drunkGuard.tsx）
import { isSheetOpen, openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { GUARD_FROM, GUARD_TO, inGuardHours, makeQuiz } from "@/lib/play/drunkGuard";
import { getPlayOpt } from "@/lib/play/opts";
import { registerComposePlay } from "./registry";

/** 問題を出しているあいだ（もう一度投稿ボタンを押しても、2 つ目の問題を出さない） */
let asking = false;

/** 計算問題を出す。正しく答えたら true、まちがえた・答えずに閉じたら false */
function ask(): Promise<boolean> {
  if (asking) return Promise.resolve(false);
  asking = true;
  const quiz = makeQuiz();
  return new Promise<boolean>((resolve) => {
    let done = false;
    let watch: ReturnType<typeof setInterval> | null = null;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      asking = false;
      if (watch) clearInterval(watch);
      resolve(ok);
    };
    openSheet({
      title: t("酔っ払いガード：{a} ＋ {b} は？", { a: quiz.a, b: quiz.b }),
      items: quiz.choices.map((n) => ({
        label: String(n),
        icon: "hash" as const,
        onPress: () => {
          if (n === quiz.answer) return finish(true);
          feedback.error();
          toast(t("ちがいます。投稿は送っていません（少し休んでから、もう一度どうぞ）"), "error");
          finish(false);
        },
      })),
    });
    // 答えずに閉じた（後ろの暗い地・✕・戻る）：メニューには閉じた知らせがないので、開いているかを見張る。
    // 選んだときは、閉じたあとに onPress が来る（iPhone は閉じ終わるのを待つので、少し遅れる）ので、閉じてから少し待つ
    let closedAt = 0;
    watch = setInterval(() => {
      if (isSheetOpen()) return void (closedAt = 0);
      if (!closedAt) return void (closedAt = Date.now());
      if (Date.now() - closedAt > 1200) finish(false);
    }, 200);
  });
}

registerComposePlay({
  id: "drunkGuard",
  flag: "drunkGuard",
  icon: "shield",
  label: "酔っ払いガード", // i18n-ignore（札は出さない）
  short: "ガード", // i18n-ignore（札は出さない）
  ambient: true,
  confirm: () => {
    const from = getPlayOpt("drunkGuard", "from", GUARD_FROM);
    const to = getPlayOpt("drunkGuard", "to", GUARD_TO);
    if (!inGuardHours(from, to, new Date().getHours())) return Promise.resolve(true);
    return ask();
  },
});
