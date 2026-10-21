import { View } from "react-native";

import { Txt } from "./Txt";

export type TagKind = "zap" | "like" | "reply" | "repost" | "mention" | "quote" | "legacy";

const STYLE: Record<TagKind, { box: string; tone: "panel" | "hot" | "fg" | "sub" | "accent" }> = {
  zap: { box: "bg-accent", tone: "panel" },
  like: { box: "bg-soft", tone: "accent" },
  reply: { box: "bg-chip", tone: "fg" },
  repost: { box: "bg-chip", tone: "sub" },
  mention: { box: "bg-chip", tone: "sub" },
  quote: { box: "bg-chip", tone: "sub" },
  legacy: { box: "bg-chip", tone: "sub" },
};

/** 小さな丸いタグ（通知の種類、NIP-04 旧形式など） */
export function Tag({ kind, label, size = 11 }: { kind: TagKind; label: string; size?: number }) {
  const s = STYLE[kind];
  return (
    <View className={`rounded-full px-[8px] py-[1px] ${s.box}`}>
      <Txt tone={s.tone} className="font-bold" style={{ fontSize: size }}>
        {label}
      </Txt>
    </View>
  );
}
