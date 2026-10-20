import { View } from "react-native";

import { Txt } from "./Txt";

export type TagKind = "zap" | "like" | "reply" | "repost" | "mention" | "quote" | "legacy";

const STYLE: Record<TagKind, { box: string; tone: "papier" | "braise" | "creme" | "dim" }> = {
  // ZAP は encre 塗り、LIKE は braise 枠、REPLY は creme 枠、REPOST・MENTION は dim 枠
  zap: { box: "bg-encre px-[6px] py-[1px]", tone: "papier" },
  like: { box: "border border-braise px-[5px]", tone: "braise" },
  reply: { box: "border border-creme px-[5px]", tone: "creme" },
  repost: { box: "border border-dim px-[5px]", tone: "dim" },
  mention: { box: "border border-dim px-[5px]", tone: "dim" },
  quote: { box: "border border-dim px-[5px]", tone: "dim" },
  legacy: { box: "border border-dim px-[4px]", tone: "dim" },
};

/** 小さく四角いタグ（通知の種類、NIP-04 旧形式など） */
export function Tag({ kind, label, size = 11 }: { kind: TagKind; label: string; size?: number }) {
  const s = STYLE[kind];
  return (
    <View className={s.box}>
      <Txt tone={s.tone} style={{ fontSize: size }}>
        {label}
      </Txt>
    </View>
  );
}
