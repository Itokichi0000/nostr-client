// みんなで遊ぶ（まとまり live8）の投稿の表示：じゃんけん（出した投稿・出した手・答え合わせ）と、落書きの返信の「絵しりとりで読む」。
// 一覧の行では返信を取りに行かない。勝ち負けを数えるのは、投稿を開いたとき（focus）だけ
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { PersonLine } from "@/components/live/LiveParts";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { HAND_EMOJI, HAND_LABEL, HANDS, JANKEN_NAMES, jankenResults, moveTag, readCommit, readMove, readReveal, revealMatches, revealTag, type Hand } from "@/lib/play/janken";
import { jankenSecret, markJankenRevealed } from "@/lib/play/jankenStore";
import { useAccount, useCanSign } from "@/nostr/account";
import { publishNote } from "@/nostr/actions";
import { readDoodleRefs } from "@/nostr/doodleSpec";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerNotePlay, type NotePlayProps } from "./registry";

const handText = (h: Hand) => `${HAND_EMOJI[h]} ${t(HAND_LABEL[h])}`;

/** いま明かしている投稿（同じ投稿を 2 回明かさない） */
const revealing = new Set<string>();

/** 返信で手を出す */
async function sendMove(target: NDKEvent, hand: Hand) {
  try {
    await publishNote(t("{hand}！", { hand: handText(hand) }), target, [moveTag(JANKEN_NAMES, hand)]);
    toast(t("{hand} を出しました。結果は、出した人が手を明かすと出ます", { hand: handText(hand) }));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  }
}

function MoveButtons({ event }: { event: NDKEvent }) {
  const canSign = useCanSign();
  const [sent, setSent] = useState<Hand | null>(null);
  if (sent) {
    return (
      <Txt tone="sub" className="text-[12px]">
        {t("{hand} を出しました", { hand: handText(sent) })}
      </Txt>
    );
  }
  return (
    <View className="flex-row flex-wrap gap-[6px]">
      {HANDS.map((h) => (
        <Pressable
          key={h}
          accessibilityRole="button"
          accessibilityLabel={t("{hand} を出す", { hand: t(HAND_LABEL[h]) })}
          onPress={() => {
            if (!canSign) return explainReadonly();
            setSent(h);
            void sendMove(event, h);
          }}
          hitSlop={4}
          className="flex-row items-center gap-[4px] rounded-full border border-line bg-panel px-[10px] py-[5px]"
        >
          <Txt className="text-[16px]" maxFontSizeMultiplier={1.2}>
            {HAND_EMOJI[h]}
          </Txt>
          <Txt className="text-[12px] font-bold">{t(HAND_LABEL[h])}</Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** 投稿を開いたときの勝ち負け。出した本人が開いて、相手の手が届いていて、まだ明かしていなければ、明かす */
function JankenResults({ event, commit }: { event: NDKEvent; commit: string }) {
  const me = useAccount((s) => s.pubkey);
  const replies = useNoteFeed({ kinds: [NDKKind.Text], "#e": [event.id] }, `janken:${event.id}`, undefined, { paged: false, limit: 300 });
  // 勝ち負けを人の名前と一緒に出すので、署名を確かめたものだけ
  const checked = useVerifiedOnly(replies.events);
  const { moves, reveal } = useMemo(() => {
    const moves: { pubkey: string; hand: Hand; at: number }[] = [];
    let reveal: { hand: Hand; salt: string; at: number } | null = null;
    for (const r of checked) {
      const m = readMove(r.tags, JANKEN_NAMES);
      if (m && r.pubkey !== event.pubkey) moves.push({ pubkey: r.pubkey, hand: m, at: r.created_at ?? 0 });
      const rv = r.pubkey === event.pubkey ? readReveal(r.tags, JANKEN_NAMES) : null;
      if (rv && revealMatches(commit, rv) && (!reveal || (r.created_at ?? 0) < reveal.at)) reveal = { ...rv, at: r.created_at ?? 0 };
    }
    return { moves, reveal };
  }, [checked, event.pubkey, commit]);
  const result = useMemo(() => jankenResults(commit, event.pubkey, reveal, moves), [commit, event.pubkey, reveal, moves]);

  // 自動で明かす：出した本人がこの投稿を開いて、相手の手が届いていて、まだ明かしていないとき（読み終えてから）
  const author = me === event.pubkey;
  const secret = author ? jankenSecret(me, commit) : null;
  const shouldReveal = author && !!secret && !reveal && moves.length > 0 && replies.eose;
  useEffect(() => {
    if (!shouldReveal || !secret || !me || revealing.has(event.id)) return;
    revealing.add(event.id);
    publishNote(t("{hand} でした！（じゃんけんの答え合わせ）", { hand: handText(secret.hand) }), event, [revealTag(JANKEN_NAMES, secret.hand, secret.salt)])
      .then(() => {
        markJankenRevealed(me, commit);
        toast(t("じゃんけんの手を明かしました"));
      })
      .catch((e: unknown) => {
        revealing.delete(event.id);
        toast(e instanceof Error ? e.message : String(e), "error");
      });
  }, [shouldReveal, secret, me, event, commit]);

  if (!result) {
    return (
      <Txt testID="janken-waiting" tone="sub" className="text-[12px]">
        {moves.length === 0
          ? t("まだだれも手を出していません")
          : author && !secret
            ? t("{n} 人が手を出しました（この端末には出した手がないので、明かせません）", { n: new Set(moves.map((m) => m.pubkey)).size })
            : t("{n} 人が手を出しました。出した人が手を明かすと、結果が出ます", { n: new Set(moves.map((m) => m.pubkey)).size })}
      </Txt>
    );
  }
  return (
    <View testID="janken-result" className="gap-[6px]">
      <Txt className="text-[13px] font-bold">{t("出した手：{hand}", { hand: handText(result.hand) })}</Txt>
      {result.outcomes.map((o) => (
        <View key={o.pubkey} className="flex-row items-center gap-[8px]">
          <View style={{ flexShrink: 1 }}>
            <PersonLine pubkey={o.pubkey} size={18} />
          </View>
          <Txt className="text-[13px]">{handText(o.hand)}</Txt>
          <Txt tone={o.result === 0 ? "sub" : o.result === -1 ? "accent" : "fg"} className="text-[12.5px] font-bold">
            {o.result === 0 ? t("あいこ") : o.result === -1 ? t("勝ち") : t("負け")}
          </Txt>
        </View>
      ))}
      {result.outcomes.length === 0 ? (
        <Txt tone="sub" className="text-[12px]">
          {t("手を明かす前に出した人がいませんでした")}
        </Txt>
      ) : null}
    </View>
  );
}

function JankenBadge({ event, focus }: NotePlayProps) {
  const me = useAccount((s) => s.pubkey);
  const commit = useMemo(() => readCommit(event.tags, JANKEN_NAMES), [event]);
  if (!commit) return null;
  return (
    <View testID="janken-badge" className="gap-[8px] self-stretch rounded-[14px] border border-line bg-chip px-[12px] py-[10px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="hand" size={14} tone="accent" />
        <Txt className="text-[13px] font-bold">{t("じゃんけん")}</Txt>
        <Txt tone="sub" className="text-[11.5px]">
          {t("手はハッシュで隠してあります")}
        </Txt>
      </View>
      {me !== event.pubkey ? <MoveButtons event={event} /> : null}
      {focus ? (
        <JankenResults event={event} commit={commit} />
      ) : (
        <Txt tone="sub" className="text-[11.5px]">
          {t("結果は、投稿を開くと見られます")}
        </Txt>
      )}
    </View>
  );
}

function MoveBadge({ event }: NotePlayProps) {
  const hand = readMove(event.tags, JANKEN_NAMES);
  if (!hand) return null;
  return (
    <View testID="janken-move" className="flex-row items-center gap-[6px] self-start rounded-full border border-line bg-chip px-[10px] py-[4px]">
      <Icon name="hand" size={13} tone="sub" />
      <Txt className="text-[12px] font-bold">{t("じゃんけんで {hand} を出した", { hand: handText(hand) })}</Txt>
    </View>
  );
}

function RevealBadge({ event }: NotePlayProps) {
  const r = readReveal(event.tags, JANKEN_NAMES);
  if (!r) return null;
  return (
    <View testID="janken-reveal" className="flex-row items-center gap-[6px] self-start rounded-full border border-line bg-chip px-[10px] py-[4px]">
      <Icon name="hand" size={13} tone="accent" />
      <Txt className="text-[12px] font-bold">{t("じゃんけんの答え合わせ：{hand}", { hand: handText(r.hand) })}</Txt>
    </View>
  );
}

/** 落書きの返信に「絵しりとりで読む」 */
function ShiritoriLink({ event }: NotePlayProps) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("絵しりとりで読む")}
      onPress={() => router.push(`/shiritori/${event.id}`)}
      hitSlop={6}
      className="flex-row items-center gap-[5px] self-start rounded-full border border-line px-[10px] py-[4px]"
    >
      <Icon name="pencil" size={13} tone="accent" />
      <Txt tone="accent" className="text-[12px] font-bold">
        {t("絵しりとりで読む")}
      </Txt>
    </Pressable>
  );
}

registerNotePlay({ id: "janken", flag: "janken", match: (e) => e.tags.some((x) => x[0] === JANKEN_NAMES.commit), Badge: JankenBadge });
registerNotePlay({ id: "jankenMove", flag: "janken", match: (e) => e.tags.some((x) => x[0] === JANKEN_NAMES.move), Badge: MoveBadge });
registerNotePlay({ id: "jankenReveal", flag: "janken", match: (e) => e.tags.some((x) => x[0] === JANKEN_NAMES.reveal), Badge: RevealBadge });
// 落書きの返信（返信の e タグと、描き順の印のある投稿）だけ
registerNotePlay({
  id: "drawShiritori",
  flag: "drawShiritori",
  match: (e) => e.tags.some((x) => x[0] === "e") && readDoodleRefs(e.tags).length > 0,
  Badge: ShiritoriLink,
});
