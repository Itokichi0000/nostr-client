// スクラッチ投稿：本文を銀色の面でおおって上げる。Noroshi では、こすると見えてくる（components/note/play/scratch.tsx）。
// ほかのクライアントでは、閲覧注意（NIP-36）として隠れる。本文は読める文のまま
import { isEnglish, t } from "@/i18n";
import { scratchTags } from "@/lib/play/postPlay";
import { PlayBox } from "./post1Parts";
import { registerComposePlay } from "./registry";

registerComposePlay<true>({
  id: "scratch",
  flag: "scratch",
  // 本文を作り替える・包む札（合言葉・俳句・スクラッチ・手紙）は 1 つだけ選べる
  group: "postBody",
  icon: "layers",
  label: "スクラッチにする", // i18n-ignore
  short: "スクラッチ", // i18n-ignore
  Panel: () => <PlayBox icon="layers" title={t("スクラッチで上げます")} note={t("Noroshi では、本文が銀色でおおわれ、こするとめくれます。ほかのアプリでは、閲覧注意として隠れます")} />,
  // 閲覧注意の理由は、送る人の画面の言葉で書く（ほかのアプリで、この理由が出る）
  apply: (draft) => ({ text: draft.text, tags: [...draft.tags, ...scratchTags(isEnglish())] }),
});
