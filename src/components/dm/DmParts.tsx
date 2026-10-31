// DM の画面の小さな部品：グループのアイコン・会話の名前・リアクションの並び（暗号化した写真・動画は DmMedia.tsx）
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { Pressable, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { stampByShortcode } from "@/nostr/stamps";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { usePreloadProfiles } from "@/nostr/directory";
import { useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { isGroupKey } from "@/nostr/dm/wrap";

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
  if (subject) return subject;
  const names = shown.map((p, i) => displayName(profiles[i], p));
  if (!isGroupKey(conv)) return names[0] ?? displayName(undefined, conv);
  return members.length > 3 ? `${names.join("、")} ほか ${members.length - 3} 人` : names.join("、");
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
        accessibilityLabel={`グループのアイコン ${icon}`}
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

/** 吹き出しの下のリアクションの並び。押すと同じ絵文字を付ける */
export function ReactionChips({ groups, me, onPress }: { groups: ReactionGroup[]; me: string | null; onPress: (g: ReactionGroup) => void }) {
  return (
    <View className="flex-row flex-wrap gap-[4px]">
      {groups.map((g) => {
        const mine = !!me && g.by.includes(me);
        // スタンプ・カスタム絵文字は絵で（のろしスタンプはアプリに同梱の絵）
        const code = g.emoji.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
        const custom = code ? (stampByShortcode(code)?.uri ?? g.url) : undefined;
        return (
          <Pressable
            key={g.emoji}
            accessibilityRole="button"
            accessibilityLabel={`${g.emoji} ${g.by.length}`}
            onPress={() => onPress(g)}
            hitSlop={6}
            className={`min-h-[30px] flex-row items-center gap-[3px] rounded-full border px-[7px] py-[2px] ${mine ? "border-accent/50 bg-soft" : "border-transparent bg-chip"}`}
          >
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
          </Pressable>
        );
      })}
    </View>
  );
}
