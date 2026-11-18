// サイコロ投稿・おみくじ投稿：投稿に印のタグを付ける。結果は、できあがった投稿の id から決まる（lib/play/fortune.ts）。
// 上げる前には、結果は見えない。表示は components/note/play/fortune.tsx。ほかのクライアントでは、ふつうの投稿に見える
import { t } from "@/i18n";
import { DICE_KINDS, diceTag, omikujiTag, type DiceKind } from "@/lib/play/fortune";
import { PlayBox, PlayChoices } from "./post1Parts";
import { registerComposePlay } from "./registry";

registerComposePlay<DiceKind>({
  id: "dice",
  flag: "dice",
  icon: "grid",
  label: "サイコロを振る", // i18n-ignore
  short: "サイコロ", // i18n-ignore
  initial: () => "d6",
  Panel: ({ value, onChange }) => (
    <PlayBox icon="grid" title={t("サイコロを付けて上げます")} note={t("目は、上げた投稿の id から決まります。上げるまでわからず、だれが見ても同じ目になります")}>
      <PlayChoices title={t("サイコロ")} options={DICE_KINDS.map((id) => ({ id, label: id }))} value={value} onChange={onChange} />
    </PlayBox>
  ),
  apply: (draft, value) => ({ text: draft.text, tags: [...draft.tags, diceTag(value)] }),
});

registerComposePlay<true>({
  id: "omikuji",
  flag: "omikuji",
  icon: "flag",
  label: "おみくじを引く", // i18n-ignore
  short: "おみくじ", // i18n-ignore
  Panel: () => <PlayBox icon="flag" title={t("おみくじを付けて上げます")} note={t("運勢は、上げた投稿の id から決まります。上げるまでわからず、だれが見ても同じ結果になります")} />,
  apply: (draft) => ({ text: draft.text, tags: [...draft.tags, omikujiTag()] }),
});
