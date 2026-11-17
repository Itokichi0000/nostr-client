// 手紙モード：相手にあてた投稿を、封筒の形で届ける（components/note/play/letter.tsx）。
// 公開の投稿（ないしょの手紙ではない）。宛先は、メンション・返信で付く p タグの人。ほかのクライアントでは、ふつうの投稿に見える
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { hasPersonRef, letterTag, looksAddressed } from "@/lib/play/postPlay";
import { PlayBox } from "./post1Parts";
import { registerComposePlay, type ComposePlayCtx } from "./registry";

const addressed = (ctx: ComposePlayCtx) => ctx.isReply || looksAddressed(ctx.text);

registerComposePlay<true>({
  id: "letter",
  flag: "letter",
  group: "postBody",
  icon: "envelope",
  label: "手紙にする", // i18n-ignore
  short: "手紙", // i18n-ignore
  Panel: ({ ctx }) => (
    <PlayBox
      icon="envelope"
      title={t("手紙で上げます")}
      note={t("手紙は公開の投稿です（ないしょの手紙ではありません。だれでも読めます）。Noroshi では封筒の形で届き、押すと開きます")}
    >
      {addressed(ctx) ? null : (
        <Txt tone="hot" testID="letter-needs-recipient" className="text-[12px] leading-[18px]">
          {t("宛先がまだありません。@ で相手を入れるか、返信で使ってください")}
        </Txt>
      )}
    </PlayBox>
  ),
  // 宛先のない手紙は送らない（わけを出す）
  validate: (ctx) => (addressed(ctx) ? null : t("手紙には宛先が要ります。@ で相手を入れてください")),
  apply: (draft, _value, ctx) => {
    // @ を手で打っただけ（候補から選んでいない）だと、宛先（p タグ）が付かない。封筒に宛名を出せないので、送らずに知らせる
    if (!ctx.isReply && !hasPersonRef(draft.text)) throw new Error(t("手紙の宛先が見つかりません。@ を打って、出てきた候補から相手を選んでください"));
    return { text: draft.text, tags: [...draft.tags, letterTag()] };
  },
});
