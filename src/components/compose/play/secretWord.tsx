// 合言葉投稿（遊び機能 secretWord）：投稿画面の札「合言葉で包む」。送るときに、本文を合言葉から作った鍵で包む。
// 包み方は lib/play/secretWord.ts（scrypt と XChaCha20-Poly1305。暗号は自分で書かない）。形は docs/custom-events.md。
// 合言葉は保存しない（この画面を閉じたら消える）。写真・動画は包めないので、付いているときは送らない
import { View } from "react-native";

import { TextField } from "@/components/TextField";
import { t } from "@/i18n";
import { fitsSecret, sealSecret, SECRET_HINT_MAX, SECRET_WORD_MAX, secretDraft, wordProblem } from "@/lib/play/secretWord";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { PanelNote, PlayPanel } from "./post2Parts";
import { registerComposePlay } from "./registry";

type Value = { word: string; hint: string };

registerComposePlay<Value>({
  id: "secretWord",
  flag: "secretWord",
  icon: "key",
  label: "合言葉で包む", // i18n-ignore（出すところで t() を通す）
  short: "合言葉", // i18n-ignore（出すところで t() を通す）
  noThread: true,
  // 合言葉と俳句は、どちらも本文を丸ごと作り替えるので、一緒には選べない（あとから選んだものが残る）
  group: "post2Body",
  // 引用は、引用元の印（nostr:nevent…）まで包んでしまうので選べない
  available: (ctx) => !ctx.isQuote,
  initial: () => ({ word: "", hint: "" }),
  Panel: ({ value, onChange }) => (
    <PlayPanel icon="key" title={t("合言葉で包む")} testID="play-secret-panel">
      <View className="gap-[6px]">
        <TextField
          accessibilityLabel={t("合言葉")}
          placeholder={t("合言葉（4 文字以上）")}
          value={value.word}
          onChangeText={(word) => onChange({ ...value, word })}
          maxLength={SECRET_WORD_MAX}
          autoComplete="off"
          importantForAutofill="no"
        />
        <TextField
          accessibilityLabel={t("合言葉のヒント")}
          placeholder={t("ヒント（だれでも読めます。なくてもよい）")}
          value={value.hint}
          onChangeText={(hint) => onChange({ ...value, hint })}
          maxLength={SECRET_HINT_MAX}
        />
      </View>
      <PanelNote tone="hot">{t("短い合言葉は総当たりで破られます。本当の秘密には DM を")}</PanelNote>
      <PanelNote>{t("本文だけを包みます（写真・動画は包めません）。合言葉はどこにも保存しません。")}</PanelNote>
    </PlayPanel>
  ),
  validate: (ctx, value) => {
    const problem = wordProblem(value.word);
    if (problem === "short") return "合言葉を 4 文字以上で入れてください"; // i18n-ignore（host が t() を通す）
    if (problem === "long") return "合言葉が長すぎます"; // i18n-ignore（host が t() を通す）
    if (!ctx.text.trim()) return "合言葉で包む本文を書いてください"; // i18n-ignore（host が t() を通す）
    if (ctx.mediaCount > 0) return "合言葉で包む投稿には、写真・動画を付けられません"; // i18n-ignore（host が t() を通す）
    if (!fitsSecret(ctx.text)) return "合言葉で包める長さをこえています"; // i18n-ignore（host が t() を通す）
    return null;
  },
  // 合言葉・ヒントに秘密鍵が入っていたら送らない（投稿画面が stopIfSecret に通す）
  secrets: (value) => [value.word, value.hint],
  apply: async (draft, value) => {
    const payload = await sealSecret(draft.text, value.word);
    const made = secretDraft(t("🔑 合言葉で読める投稿です（Noroshi）"), payload, value.hint, { secret: CUSTOM_TAGS.secret, hint: CUSTOM_TAGS.secretHint });
    return { text: made.text, tags: [...draft.tags, ...made.tags] };
  },
});
