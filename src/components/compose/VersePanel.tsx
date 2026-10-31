// 投稿画面の、川柳・俳句・大喜利・縦書きの欄。音の数（5・7・5）・季語・短冊の見本を出す
import { useMemo } from "react";
import { View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { Tanzaku, VerticalBody } from "@/components/note/Vertical";
import { Txt } from "@/components/Txt";
import { parseContent, toBlocks } from "@/lib/content";
import { SEASONS } from "@/lib/kigo";
import { checkVerse } from "@/lib/verse";
import { useTheme } from "@/theme/ThemeProvider";

/** そろったときの緑（絵の色。アクセントの色を変えても変わらない） */
const OK_GREEN = "#17a34a";
const TARGET = [5, 7, 5];

/** 川柳・俳句：句ごとの音の数と、季語 */
export function VersePanel({ text }: { text: string }) {
  const { colors } = useTheme();
  const check = useMemo(() => checkVerse(text), [text]);
  const blocks = useMemo(() => toBlocks(parseContent(text, [])), [text]);
  const season = check.kigo ? SEASONS[check.kigo.season] : null;
  const rows = [0, 1, 2].map((i) => check.parts[i]);
  return (
    <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]" accessibilityLabel="川柳・俳句の音の数">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="pencil" size={15} tone="accent" />
        <Txt round className="flex-1 text-[13px]">
          川柳・俳句（五・七・五）
        </Txt>
        {check.ok ? (
          <Txt className="text-[12.5px] font-bold" style={{ color: OK_GREEN }}>
            そろいました
          </Txt>
        ) : null}
      </View>
      <View className="flex-row gap-[10px]">
        <View className="flex-1 gap-[4px]">
          {rows.map((p, i) => {
            const ok = !!p && !p.unknown && p.mora === TARGET[i];
            return (
              <View key={i} className="flex-row items-center gap-[8px]" accessibilityLabel={`${i + 1} つめの句：${p ? `${p.mora} 音${p.unknown ? "（目安）" : ""}` : "まだ"}、${TARGET[i]} 音にする`}>
                <View
                  className="h-[26px] min-w-[54px] flex-row items-center justify-center rounded-full px-[8px]"
                  style={{ backgroundColor: ok ? OK_GREEN : undefined, borderWidth: ok ? 0 : 1.5, borderColor: ok ? undefined : colors.line }}
                >
                  <Txt className="text-[13px] font-bold" style={ok ? { color: "#fff" } : undefined} tone={ok ? undefined : "sub"} maxFontSizeMultiplier={1.2}>
                    {p ? p.mora : 0}
                    {p?.unknown ? "+?" : ""} / {TARGET[i]}
                  </Txt>
                </View>
                <Txt tone={p ? "fg" : "sub"} className="flex-1 text-[13px]" numberOfLines={1}>
                  {p ? p.text : i === 0 ? "上の句" : i === 1 ? "中の句" : "下の句"}
                </Txt>
              </View>
            );
          })}
          {check.parts.length > 3 ? (
            <Txt tone="hot" className="text-[11.5px]">
              句が {check.parts.length} つあります。3 つに分けてください
            </Txt>
          ) : null}
          {check.estimate ? (
            <Txt tone="sub" className="text-[11.5px] leading-[16px]">
              漢字はかなで数えられません（目安）。「漢字《かんじ》」と書くと、読みで数えます
            </Txt>
          ) : null}
          {season ? (
            <View className="flex-row items-center gap-[5px] self-start rounded-full px-[9px] py-[3px]" style={{ backgroundColor: season.color }} accessibilityLabel={`季語「${check.kigo!.word}」（${season.label}）。俳句として上げます`}>
              <Txt className="text-[11.5px] font-bold" style={{ color: "#fff" }}>
                季語：{check.kigo!.word}（{season.label}）
              </Txt>
            </View>
          ) : (
            <Txt tone="sub" className="text-[11.5px] leading-[16px]">
              改行か空白で 3 つに分けます。季語が入ると俳句、なければ川柳として上げます
            </Txt>
          )}
        </View>
        {text.trim() ? <Tanzaku blocks={blocks} text={text} /> : null}
      </View>
    </View>
  );
}

/** 縦書き：見本 */
export function VerticalPanel({ text }: { text: string }) {
  const blocks = useMemo(() => toBlocks(parseContent(text, [])), [text]);
  return (
    <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="article" size={15} tone="accent" />
        <Txt round className="flex-1 text-[13px]">
          縦書きで上げます
        </Txt>
      </View>
      {text.trim() ? <VerticalBody blocks={blocks} collapse /> : null}
      <Txt tone="sub" className="text-[11.5px] leading-[16px]">
        Noroshi では右から縦に並べて出します。ほかのアプリでは、ふつうの横書きに見えます
      </Txt>
    </View>
  );
}

/** 大喜利のお題：説明 */
export function OogiriPanel() {
  return (
    <View className="flex-row items-start gap-[8px] border-t border-line bg-soft px-[12px] py-[10px]">
      <Icon name="smile" size={15} tone="accent" />
      <Txt className="flex-1 text-[12.5px] leading-[18px]">
        本文が大喜利のお題になります。返信が回答になり、スレッドの「回答」で座布団の多い順に並びます
      </Txt>
    </View>
  );
}
