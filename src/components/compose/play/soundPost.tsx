// 効果音付き投稿：投稿に、音の名前のタグを付ける。Noroshi では「♪ 効果音」の札が出て、押すと鳴る（components/note/play/soundPost.tsx）。
// 付けられるのは、アプリに入っている演出用の音だけ（音のファイルは送らない）。ほかのクライアントでは、ふつうの投稿に見える
import { t } from "@/i18n";
import { playSound } from "@/lib/feedback";
import { POST_SOUNDS, soundTag, type PostSound } from "@/lib/play/postPlay";
import { PlayBox, PlayChoices } from "./post1Parts";
import { registerComposePlay } from "./registry";

/** 音の名前（札に出す）。音そのものは lib/feedback.ts（名前が合わなければ、下の playSound が型で止まる） */
const SOUND_LABELS: Record<PostSound, string> = {
  coin: "コイン", // i18n-ignore
  puff: "けむり", // i18n-ignore
  crackle: "たき火", // i18n-ignore
  pop: "ぽんっ", // i18n-ignore
};

registerComposePlay<PostSound>({
  id: "soundPost",
  flag: "soundPost",
  icon: "megaphone",
  label: "効果音を付ける", // i18n-ignore
  short: "効果音", // i18n-ignore
  initial: () => "pop",
  Panel: ({ value, onChange }) => (
    <PlayBox icon="megaphone" title={t("効果音を付けて上げます")} note={t("Noroshi で投稿を開くと 1 回鳴り、札を押すと何度でも鳴ります（効果音をオフにしている人には鳴りません）")}>
      <PlayChoices
        title={t("効果音")}
        options={POST_SOUNDS.map((id) => ({ id, label: t(SOUND_LABELS[id]) }))}
        value={value}
        onChange={(next) => {
          // 選んだ音を聞かせる（設定の効果音がオフなら鳴らない）
          playSound(next);
          onChange(next);
        }}
      />
    </PlayBox>
  ),
  apply: (draft, value) => ({ text: draft.text, tags: [...draft.tags, soundTag(value)] }),
});
