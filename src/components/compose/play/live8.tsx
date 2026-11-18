// みんなで遊ぶ（まとまり live8）の投稿画面の札：じゃんけん・深夜（朝 5 時に消える）・一斉投稿。
// タグの形は docs/custom-events.md。表示は components/note/play/live8.tsx
import { t } from "@/i18n";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { commitTag, HAND_EMOJI, HAND_LABEL, HANDS, JANKEN_NAMES, jankenCommit, newSalt, type Hand } from "@/lib/play/janken";
import { rememberJanken } from "@/lib/play/jankenStore";
import { inBigBang, isMidnight, nextMorning, withMorningExpiry } from "@/lib/play/liveMath";
import { PlayBox, PlayChoices } from "./post1Parts";
import { registerComposePlay } from "./registry";

// じゃんけん：手そのものは出さず、手と乱数のハッシュを付ける。手と乱数はこの端末にだけ覚える
registerComposePlay<Hand>({
  id: "janken",
  flag: "janken",
  icon: "hand",
  label: "じゃんけんを出す", // i18n-ignore
  short: "じゃんけん", // i18n-ignore
  // 返信・引用では出さない（返信のつながりで勝ち負けを数えるため）
  available: (ctx) => !ctx.isReply,
  initial: () => "rock",
  noThread: true,
  Panel: ({ value, onChange }) => (
    <PlayBox
      icon="hand"
      title={t("じゃんけんを出します")}
      note={t("手はハッシュにして隠します。相手が返信で手を出したあと、この投稿を開いたときに Noroshi が手を明かします（手と乱数はこの端末にだけ覚えます）")}
    >
      <PlayChoices title={t("出す手")} options={HANDS.map((h) => ({ id: h, label: `${HAND_EMOJI[h]} ${t(HAND_LABEL[h])}` }))} value={value} onChange={onChange} />
    </PlayBox>
  ),
  apply: (draft, hand, ctx) => {
    const salt = newSalt();
    const commit = jankenCommit(hand, salt);
    if (ctx.author) rememberJanken(ctx.author, commit, hand, salt);
    const text = draft.text.trim() ? draft.text : t("じゃんけん…ぽん！ 返信で ✊・✌️・✋ を出してね");
    return { text, tags: [...draft.tags, commitTag(JANKEN_NAMES, commit)] };
  },
});

// 深夜タイムライン：0〜4 時（端末の時刻）に書く投稿を、朝 5 時に消えるようにする（NIP-40 の expiration）
registerComposePlay<true>({
  id: "midnightExpire",
  flag: "midnightTL",
  icon: "clock",
  label: "朝までで消す", // i18n-ignore
  short: "朝までで消す", // i18n-ignore
  available: () => isMidnight(new Date()),
  Panel: () => <PlayBox icon="clock" title={t("朝 5 時に消える投稿にします")} note={t("期限（NIP-40）を付けます。期限を読まないクライアント・リレーでは残ることがあります")} />,
  apply: (draft) => ({ text: draft.text, tags: withMorningExpiry(draft.tags, nextMorning(new Date())) }),
});

// 一斉投稿モード：その日の時刻の前後 5 分だけ選べる。t タグで集める
registerComposePlay<true>({
  id: "bigBang",
  flag: "bigBang",
  icon: "megaphone",
  label: "一斉に上げる", // i18n-ignore
  short: "一斉に", // i18n-ignore
  available: () => inBigBang(Math.floor(Date.now() / 1000)),
  Panel: () => <PlayBox icon="megaphone" title={t("一斉投稿として上げます")} note={t("いまは一斉投稿の時間です。タグ #noroshi-bigbang が付き、一斉投稿の画面に集まります")} />,
  apply: (draft) => ({ text: draft.text, tags: [...draft.tags, ["t", CUSTOM_TAGS.bigBang]] }),
});
