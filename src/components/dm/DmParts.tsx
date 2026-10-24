// DM の画面の小さな部品：グループのアイコン・会話の名前・暗号化した画像・リアクションの並び
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { bytesToDataUri, fetchDecrypted } from "@/lib/upload";
import { usePreloadProfiles } from "@/nostr/directory";
import { useDmStore } from "@/nostr/dm/store";
import type { DmFile, DmMessage } from "@/nostr/dm/types";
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
  if (!isGroupKey(conv)) return <Avatar pubkey={conv} size={size} border={border} />;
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

/** 暗号化した画像（kind 15）。取ってきて端末の中で復号して出す */
export function DmFileView({ file, faded }: { file: DmFile; faded?: boolean }) {
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!file.mime.startsWith("image/")) return;
    fetchDecrypted(file)
      .then((bytes) => alive && setUri(bytesToDataUri(bytes, file.mime)))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [file]);
  const [w, h] = (file.dim ?? "").split("x").map(Number);
  const ratio = w > 0 && h > 0 ? Math.min(Math.max(w / h, 0.5), 2) : 1;
  if (!file.mime.startsWith("image/"))
    return (
      <View className="rounded-[16px] bg-chip px-[12px] py-[9px]">
        <Txt className="text-[13px]">暗号化されたファイル（{file.mime}）</Txt>
      </View>
    );
  return (
    <View
      accessibilityLabel="暗号化された画像"
      className="overflow-hidden rounded-[18px] bg-chip"
      style={{ width: 220, aspectRatio: ratio, opacity: faded ? 0.6 : 1 }}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
      ) : (
        <View className="flex-1 items-center justify-center px-[10px]">
          <Txt tone={error ? "hot" : "sub"} className="text-center text-[12px]">
            {error ?? "画像を復号しています…"}
          </Txt>
        </View>
      )}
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
        const custom = /^:[a-zA-Z0-9_+-]+:$/.test(g.emoji) && g.url;
        return (
          <Pressable
            key={g.emoji}
            accessibilityRole="button"
            accessibilityLabel={`${g.emoji} ${g.by.length}`}
            onPress={() => onPress(g)}
            className={`flex-row items-center gap-[3px] rounded-full px-[7px] py-[2px] ${mine ? "bg-soft" : "bg-chip"}`}
            style={{ borderWidth: 1, borderColor: mine ? "rgba(255,122,47,0.5)" : "transparent" }}
          >
            {custom ? <Image source={{ uri: g.url }} style={{ width: 16, height: 16 }} contentFit="contain" /> : <Txt className="text-[13px]">{g.emoji}</Txt>}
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
