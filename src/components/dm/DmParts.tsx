// DM の画面の小さな部品：グループのアイコン・会話の名前・リアクションの並び（暗号化した写真・動画は DmMedia.tsx）
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { Kick, useIncreases } from "@/components/Flair";
import { Ghost } from "@/components/Ghost";
import { useLeaving } from "@/components/leaving";
import { MOTION, Squish } from "@/components/motion";
import { stampByShortcode } from "@/nostr/stamps";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { isGroupKey } from "@/nostr/dm/wrap";
import { isEnglish, t } from "@/i18n";

const EMPTY: string[] = [];

/** 会話の参加者（1 対 1 は相手だけ） */
export function useMembers(conv: string): string[] {
  const members = useDmStore((s) => (isGroupKey(conv) ? s.groups[conv]?.members : undefined));
  return isGroupKey(conv) ? (members ?? EMPTY) : [conv];
}

/** 会話の名前。グループは名前（subject）、なければ参加者の名前を並べる */
export function useConversationName(conv: string): string {
  const members = useMembers(conv);
  const subject = useDmStore((s) => (isGroupKey(conv) ? s.groups[conv]?.subject : undefined));
  usePreloadProfiles(members);
  // 名前に使う人（最大 3 人）のプロフィールだけを見る（ほかの人のプロフィールが届くたびに描き直さない）
  const shown = members.slice(0, 3);
  const profiles = useUserProfilesStore(useShallow((s) => shown.map((p) => s.profiles.get(p))));
  // 自分宛ての会話は「自分へのメモ」（自分の名前の会話が一覧にあると、何かわからない）
  const me = useAccount((s) => s.pubkey);
  if (subject) return subject;
  if (!isGroupKey(conv) && conv === me) return t("自分へのメモ");
  const names = shown.map((p, i) => displayName(profiles[i], p));
  if (!isGroupKey(conv)) return names[0] ?? displayName(undefined, conv);
  const sep = isEnglish() ? ", " : "、";
  return members.length > 3 ? t("{names} ほか {n} 人", { names: names.join(sep), n: members.length - 3 }) : names.join(sep);
}

/** グループのアイコン：参加者のアイコンを 2 つ重ねる */
export function ConversationAvatar({ conv, size, border }: { conv: string; size: number; border?: "accent" | "line" }) {
  const members = useMembers(conv);
  const icon = useDmStore((st) => (isGroupKey(conv) ? st.groups[conv]?.icon : undefined));
  if (!isGroupKey(conv)) return <Avatar pubkey={conv} size={size} border={border} />;
  // グループのアイコン（絵文字）を決めてあれば、それを丸の中に（LINE のグループのアイコン）
  if (icon)
    return (
      <View
        className="items-center justify-center rounded-full bg-soft"
        style={{ width: size, height: size }}
        accessibilityLabel={t("グループのアイコン {icon}", { icon })}
      >
        <Txt style={{ fontSize: Math.round(size * 0.52), lineHeight: Math.round(size * 0.68) }} maxFontSizeMultiplier={1}>
          {icon}
        </Txt>
      </View>
    );
  const small = Math.round(size * 0.68);
  return (
    <View style={{ width: size, height: size }}>
      {members[1] ? (
        <View style={{ position: "absolute", right: 0, top: 0 }}>
          <Avatar pubkey={members[1]} size={small} border="line" />
        </View>
      ) : null}
      {members[0] ? (
        <View style={{ position: "absolute", left: 0, bottom: 0 }}>
          <Avatar pubkey={members[0]} size={small} border={border ?? "line"} />
        </View>
      ) : null}
    </View>
  );
}

export type ReactionGroup = { emoji: string; url?: string; by: string[] };

/** メッセージごとのリアクションをまとめる（同じ人の同じ絵文字は 1 つ） */
export function groupReactions(messages: DmMessage[]): Map<string, ReactionGroup[]> {
  const out = new Map<string, ReactionGroup[]>();
  for (const m of messages) {
    if (!m.react) continue;
    const list = out.get(m.react.target) ?? [];
    const label = m.react.emoji === "+" ? "❤️" : m.react.emoji;
    let g = list.find((x) => x.emoji === label);
    if (!g) {
      g = { emoji: label, url: m.react.url, by: [] };
      list.push(g);
    }
    if (!g.by.includes(m.sender)) g.by.push(m.sender);
    out.set(m.react.target, list);
  }
  return out;
}

/** いまの時刻（ミリ秒）。描くあいだに呼ぶので、関数で包む */
const nowMs = () => Date.now();

/** 吹き出しが出てから、これより前のリアクションの変化は動かさない（読み込みで並ぶところ・さかのぼって出た吹き出し） */
const CHIP_SETTLE_MS = 800;

const groupKey = (g: ReactionGroup) => g.emoji;

/**
 * 吹き出しの下のリアクションの並び。押すと同じ絵文字を付ける。
 * since（吹き出しが出た時刻）から少したって付いた札だけ、ぽんっと出る。同じ絵文字が増えたら札がぷにっと弾み、
 * なくなった札（取り消し・届かなかったので戻した）は、ふわっと消える。過去の会話をさかのぼって出た吹き出しでは動かさない
 */
export function ReactionChips({ groups, me, onPress, since }: { groups: ReactionGroup[]; me: string | null; onPress: (g: ReactionGroup) => void; since?: number }) {
  const settled = since !== undefined && nowMs() - since > CHIP_SETTLE_MS;
  const { shown, drop } = useLeaving(groups, groupKey, settled);
  if (shown.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-[4px]">
      {shown.map((sh) =>
        sh.gone ? (
          <Ghost key={sh.key} onGone={() => drop(sh.key)}>
            <DmReactionChip g={sh.item} mine={!!me && sh.item.by.includes(me)} fresh={false} />
          </Ghost>
        ) : (
          <DmReactionChip key={sh.key} g={sh.item} mine={!!me && sh.item.by.includes(me)} fresh={settled} onPress={onPress} />
        ),
      )}
    </View>
  );
}

function DmReactionChip({ g, mine, fresh, onPress }: { g: ReactionGroup; mine: boolean; fresh: boolean; onPress?: (g: ReactionGroup) => void }) {
  // 出たときに決める（あとから付いた札だけ、ぽんっと出る。動かさない札には入れものを置かない）
  const [pop] = useState(() => (fresh ? g.emoji : null));
  // 同じ絵文字を付けた人が増えたら、1 回だけぷにっと弾む
  const ups = useIncreases(g.by.length);
  // スタンプ・カスタム絵文字は絵で（のろしスタンプはアプリに同梱の絵）
  const code = g.emoji.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  const custom = code ? (stampByShortcode(code)?.uri ?? g.url) : undefined;
  const chip = (
    <Squish accessibilityRole="button" accessibilityLabel={`${g.emoji} ${g.by.length}`} disabled={!onPress} onPress={() => onPress?.(g)} hitSlop={6} to={MOTION.pressIcon}>
      <Kick fire={ups} kind="nudge" swap>
        <View className={`min-h-[30px] flex-row items-center gap-[3px] rounded-full border px-[7px] py-[2px] ${mine ? "border-accent/50 bg-soft" : "border-transparent bg-chip"}`}>
          {custom ? (
            <Image source={custom} style={{ width: 24, height: 24 }} contentFit="contain" transition={0} />
          ) : (
            <Txt className="text-[13px]" maxFontSizeMultiplier={1.2}>
              {g.emoji}
            </Txt>
          )}
          {g.by.length > 1 ? (
            <Txt tone="sub" className="text-[11px] font-bold">
              {g.by.length}
            </Txt>
          ) : null}
        </View>
      </Kick>
    </Squish>
  );
  if (!pop) return chip;
  return (
    <Enter playKey={pop} kind="pop">
      {chip}
    </Enter>
  );
}
