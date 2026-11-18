// 俳句モード（遊び機能 haiku）の表示：["noroshi-verse","5-7-5"] の付いた投稿を、短冊（縦書き）で出す。
// React Native には縦書きがないので、1 文字ずつ縦に並べた列を、右から左へ並べる（句ごとに 1 列）。
// 向きを変える・寄せる（transform）のは、文字の Text でなく、まわりの View（Web の Text は inline で transform が効かない）。
// 短冊に向かない本文（長い行・リンク・写真の URL など。lib/play/haiku.ts の tanzakuLines）は、ふつうの本文のまま出す
import { memo, useMemo, type ReactNode } from "react";
import { Text, View } from "react-native";

import { t } from "@/i18n";
import { hasVerseTag, tanzakuColumns, tanzakuLines } from "@/lib/play/haiku";
import { CUSTOM_TAGS } from "@/nostr/customEvents";
import { FONT_MINCHO } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { registerNotePlay, type NotePlayProps } from "./registry";

/** 縦にすると向きを変える文字 */
const ROTATE = new Set([..."ー－-‐―—〜～~=＝…‥「」『』（）()【】〔〕［］[]｛｝{}〈〉《》<>＜＞→←"]); // i18n-ignore（縦書きのための文字の表）
/** 右上へ寄せる句読点 */
const SHIFT = new Set([..."、。，．,."]); // i18n-ignore（縦書きのための文字の表）
/** 少しだけ右上へ寄せる小さなかな */
const SMALL = new Set([..."ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ"]); // i18n-ignore（縦書きのための文字の表）

type Metrics = { f: number; cell: number; col: number; glyph: number; color: string };

function Cell({ ch, m }: { ch: string; m: Metrics }) {
  const transform = ROTATE.has(ch)
    ? [{ rotate: "90deg" }]
    : SHIFT.has(ch)
      ? [{ translateX: m.f * 0.55 }, { translateY: -m.f * 0.55 }]
      : SMALL.has(ch)
        ? [{ translateX: m.f * 0.12 }, { translateY: -m.f * 0.1 }]
        : undefined;
  return (
    <View style={{ width: m.glyph, height: m.cell, alignItems: "center", justifyContent: "center", transform }}>
      <Text maxFontSizeMultiplier={1} style={{ fontSize: m.f, lineHeight: m.cell, textAlign: "center", color: m.color, fontFamily: FONT_MINCHO }}>
        {ch}
      </Text>
    </View>
  );
}

/** 短冊：句ごとに 1 列、右から左へ。紙の色は絵の色（明るいときは生成り、暗いときは墨色の紙） */
const Tanzaku = memo(function Tanzaku({ lines, big }: { lines: string[]; big?: boolean }) {
  const { light } = useTheme();
  const columns = useMemo(() => tanzakuColumns(lines), [lines]);
  const paper = light ? "#fbf5e4" : "#2a2433";
  const ink = light ? "#2b2620" : "#efe6d2";
  const edge = light ? "#e3d5b2" : "#4a4058";
  const f = big ? 22 : 20;
  const m: Metrics = { f, cell: Math.round(f * 1.22), col: Math.round(f * 1.85), glyph: Math.round(f * 1.15), color: ink };
  return (
    <View
      testID="note-tanzaku"
      accessible
      accessibilityRole="text"
      accessibilityLabel={t("短冊：{text}", { text: lines.join("\n") })}
      style={{
        alignSelf: "flex-start",
        minWidth: 110,
        minHeight: 190,
        maxWidth: "100%",
        paddingTop: 30,
        paddingBottom: 18,
        paddingHorizontal: 14,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: edge,
        backgroundColor: paper,
        alignItems: "center",
      }}
    >
      {/* ひもを通す穴 */}
      <View style={{ position: "absolute", top: 9, alignSelf: "center", width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: edge }} />
      <View style={{ flexDirection: "row-reverse", flexWrap: "wrap", alignItems: "flex-start", rowGap: m.cell }}>
        {columns.map((col, i) => (
          <View key={i} testID="note-tanzaku-column" style={{ width: m.col, alignItems: "center" }}>
            {col.map((ch, j) => (
              <Cell key={j} ch={ch} m={m} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
});

function HaikuWrap({ event, focus, children }: NotePlayProps & { children: ReactNode }) {
  const lines = useMemo(() => tanzakuLines(event.content), [event.content]);
  if (!lines) return <>{children}</>;
  return <Tanzaku lines={lines} big={focus} />;
}

registerNotePlay({
  id: "haiku",
  flag: "haiku",
  match: (event) => (event.kind === 1 || event.kind === 1111) && hasVerseTag(event.tags, CUSTOM_TAGS.verse),
  Wrap: HaikuWrap,
});
