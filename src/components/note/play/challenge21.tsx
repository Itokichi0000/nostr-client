// 21 文字チャレンジの表示：印のタグがあって、数えて本当に 21 文字の投稿にだけ、本文の下に小さな「21」の札を出す。
// 数え方は投稿画面と同じ（lib/play/challenge21.ts）。印だけ付けた、21 文字でない投稿には出さない
import { useMemo } from "react";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { isChallenge21 } from "@/lib/play/challenge21";
import { hasChallenge21 } from "@/lib/play/postPlay";
import { registerNotePlay, type NotePlayProps } from "./registry";

function Challenge21Badge({ event }: NotePlayProps) {
  const ok = useMemo(() => isChallenge21(event.content), [event]);
  if (!ok) return null;
  return (
    <View testID="challenge21-badge" accessible accessibilityLabel={t("21 文字チャレンジ達成")} className="h-[24px] flex-row items-center gap-[4px] self-start rounded-full border border-accent bg-soft px-[9px]">
      <Icon name="target" size={12} tone="accent" />
      <Txt tone="accent" className="text-[12px] font-bold" round maxFontSizeMultiplier={1}>
        21
      </Txt>
    </View>
  );
}

registerNotePlay({ id: "challenge21", flag: "challenge21", match: (event) => hasChallenge21(event.tags), Badge: Challenge21Badge });
