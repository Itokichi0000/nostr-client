// 大喜利の部品：お題の札（一覧）、座布団の枚数と「座布団一枚！」のボタン（回答の行）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { ZABUTON_CODE, ZABUTON_CONTENT } from "@/lib/zabuton";
import { useAccount, useCanSign } from "@/nostr/account";
import { reactTo } from "@/nostr/actions";
import { ensureStampUrl, stampByShortcode } from "@/nostr/stamps";
import { useNoteStats } from "@/nostr/stats";
import { Icon } from "../icons/Icon";
import { Txt } from "../Txt";
import { explainReadonly, runAction } from "./noteMenu";
import { t } from "@/i18n";

/** 座布団の絵（紫の四角いざぶとんと、四すみの房）。絵の色なのでテーマの色は使わない */
export function ZabutonGlyph({ size = 18, dim = false }: { size?: number; dim?: boolean }) {
  return (
    <Svg width={size} height={size * 0.62} viewBox="0 0 32 20" opacity={dim ? 0.35 : 1}>
      <Path d="M3 7 Q16 2 29 7 L29 14 Q16 19 3 14 Z" fill="#7a4aa8" />
      <Path d="M3 7 Q16 2 29 7 Q16 12 3 7 Z" fill="#9b6cc8" />
      <Rect x="14.5" y="6" width="3" height="3" rx="1.5" fill="#f2d16b" />
      <Rect x="1" y="5.5" width="3" height="3" rx="1.5" fill="#f2d16b" />
      <Rect x="28" y="5.5" width="3" height="3" rx="1.5" fill="#f2d16b" />
    </Svg>
  );
}

/** 座布団の山（枚数ぶん積む。5 枚より多いときは 5 枚まで描いて数を出す） */
export function ZabutonStack({ n }: { n: number }) {
  const shown = Math.min(n, 5);
  return (
    <View style={{ width: 24, height: 14 + Math.max(0, shown - 1) * 4, justifyContent: "flex-end" }} pointerEvents="none">
      {shown === 0 ? (
        <ZabutonGlyph size={24} dim />
      ) : (
        Array.from({ length: shown }, (_, i) => (
          <View key={i} style={{ position: "absolute", bottom: i * 4 }}>
            <ZabutonGlyph size={24} />
          </View>
        ))
      )}
    </View>
  );
}

/** お題の投稿の札：「大喜利のお題 · 回答 N」 */
export const OogiriBadge = memo(function OogiriBadge({ id }: { id: string }) {
  const { replies } = useNoteStats(id);
  return (
    <View className="flex-row items-center gap-[5px] self-start rounded-full bg-soft px-[10px] py-[3px]" accessibilityLabel={t("大喜利のお題。回答 {n} 件", { n: replies })}>
      <Icon name="smile" size={13} tone="accent" />
      <Txt tone="accent" className="text-[11.5px] font-bold">
        {t("大喜利のお題")}{replies > 0 ? t(" · 回答 {n}", { n: formatNumber(replies) }) : t(" · 返信で答える")}
      </Txt>
    </View>
  );
});

/** 回答の行の下：座布団の枚数と、贈るボタン（座布団のスタンプがあるときだけ。自分の回答には出さない） */
export function ZabutonBar({ answer, count, mine, rank }: { answer: NDKEvent; count: number; mine: boolean; rank: number }) {
  const canSign = useCanSign();
  const me = useAccount((s) => s.pubkey);
  const stamp = stampByShortcode(ZABUTON_CODE);
  const own = me === answer.pubkey;
  const give = () => {
    if (!canSign) return explainReadonly();
    if (!stamp) return;
    feedback.pop(true);
    runAction(async () => reactTo(answer, ZABUTON_CONTENT, { shortcode: ZABUTON_CODE, url: await ensureStampUrl(stamp) }), t("座布団を 1 枚贈りました"));
  };
  return (
    <View className="flex-row items-center gap-[8px] pb-[10px] pl-[16px] pr-[16px]">
      <View className="min-w-[30px] items-center rounded-full bg-chip px-[8px] py-[2px]">
        <Txt tone={rank <= 3 && count > 0 ? "accent" : "sub"} className="text-[11.5px] font-bold" maxFontSizeMultiplier={1.2}>
          {t("{n} 位", { n: rank })}
        </Txt>
      </View>
      <ZabutonStack n={count} />
      <Txt className="text-[13px] font-bold" accessibilityLabel={t("座布団 {n} 枚", { n: count })}>
        {t("座布団 {n} 枚", { n: formatNumber(count) })}
      </Txt>
      <View className="flex-1" />
      {stamp && !own ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={mine ? t("座布団を贈りました") : t("座布団を 1 枚贈る")}
          accessibilityState={{ disabled: mine }}
          disabled={mine}
          hitSlop={6}
          onPress={give}
          className={`flex-row items-center gap-[5px] rounded-full px-[12px] py-[6px] ${mine ? "bg-chip" : "bg-accent"}`}
          style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
        >
          <ZabutonGlyph size={16} />
          <Txt tone={mine ? "sub" : "panel"} className="text-[12px] font-bold">
            {mine ? t("贈りました") : t("座布団一枚！")}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}
