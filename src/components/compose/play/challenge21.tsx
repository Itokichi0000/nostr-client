// 21 文字チャレンジ：札をオンにしているあいだ、ちょうど 21 文字のときだけ送れる（数え方は lib/play/challenge21.ts）。
// 送った投稿をリレーが受け取ったら、達成の数を端末に覚えて、紙吹雪（lib/play/challenge21Store.ts）。
// 投稿には印のタグを付ける。Noroshi では、数えて本当に 21 文字の投稿にだけ「21」の札が出る（components/note/play/challenge21.tsx）
import { View } from "react-native";

import { playFx } from "@/components/fx/fxBus";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { CHALLENGE_LEN, challengeCount } from "@/lib/play/challenge21";
import { useChallenge21Count, watchChallenge21 } from "@/lib/play/challenge21Store";
import { challenge21Tag } from "@/lib/play/postPlay";
import { PlayBox } from "./post1Parts";
import { registerComposePlay, type ComposePlayCtx } from "./registry";

function Panel({ ctx }: { ctx: ComposePlayCtx }) {
  const n = challengeCount(ctx.text);
  const cleared = useChallenge21Count(ctx.author);
  const left = CHALLENGE_LEN - n;
  const state = left === 0 ? t("ちょうど 21 文字！") : left > 0 ? t("あと {n} 文字", { n: left }) : t("{n} 文字多い", { n: -left });
  return (
    <PlayBox icon="target" title={t("21 文字チャレンジ")} note={t("ちょうど 21 文字のときだけ送れます。空白・改行・リンク・メンションは数えません")}>
      <View className="flex-row items-center gap-[10px]">
        <Txt
          tone={left === 0 ? "accent" : left < 0 ? "hot" : "fg"}
          className="text-[15px] font-bold"
          testID="challenge21-count"
          accessibilityLiveRegion="polite"
          accessibilityLabel={t("いま {n} 文字。{state}", { n, state })}
        >
          {n} / {CHALLENGE_LEN}
        </Txt>
        <Txt tone={left === 0 ? "accent" : left < 0 ? "hot" : "sub"} className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
          {state}
        </Txt>
        {cleared > 0 ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
            {t("これまでに {n} 回", { n: cleared })}
          </Txt>
        ) : null}
      </View>
    </PlayBox>
  );
}

/** 投稿画面の「上げました」の知らせ（undoSend.ts・compose.tsx は 550ms 待ってから出す）より後に出すための間 */
const DONE_TOAST_GAP_MS = 700;

const off = (n: number) => t("21 文字ちょうどのときだけ送れます（いま {n} 文字）", { n });

registerComposePlay<true>({
  id: "challenge21",
  flag: "challenge21",
  group: "textRule",
  icon: "target",
  label: "21 文字チャレンジに挑む", // i18n-ignore
  short: "21 文字", // i18n-ignore
  // 達成を数えるのは、ふつうの投稿（kind 1）をリレーが受け取ったとき（lib/localStats.ts）。投稿と返信で使える
  available: (ctx) => ctx.plain || ctx.isReply,
  Panel,
  validate: (ctx) => {
    const n = challengeCount(ctx.text);
    return n === CHALLENGE_LEN ? null : off(n);
  },
  apply: (draft) => {
    // 送る直前の文（メンションを書き換えたあと）で数え直す。打っているときの数と食いちがったら、送らずに知らせる
    const n = challengeCount(draft.text);
    if (n !== CHALLENGE_LEN) throw new Error(off(n));
    return { text: draft.text, tags: [...draft.tags, challenge21Tag()] };
  },
  // 送る手はずが済んだら（予約は呼ばれない。あとで上がるので数えない）、リレーが受け取るのを見張る。
  // 押した瞬間には数えない（届かなかった・取り消したときは数えない）
  onSent: (ctx) =>
    watchChallenge21(ctx.author, (count) => {
      playFx({ kind: "confetti", strength: 1, sound: "pop", feel: "pop" });
      // 「のろしを上げました」の知らせのあとに出す（ふつうの知らせは、あとの知らせと入れ替わるので、先に出すと消える）
      setTimeout(() => toast(t("21 文字チャレンジ達成！（{n} 回目）", { n: count }), "ok", { icon: "target" }), DONE_TOAST_GAP_MS);
    }),
  noThread: true,
});
