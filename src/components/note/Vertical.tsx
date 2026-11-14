// 縦書き：React Native には縦書きがないので、1 文字ずつ縦に並べた列を、右から左へ並べる。
//   - 川柳・俳句（noroshi-verse）は短冊（縦長の和紙の枠）に、句ごとに 1 列
//   - 縦書きの投稿（noroshi-vertical）は、うすい地の枠に、決まった字数で折り返す
// 句読点は右上へ寄せ、長音・波線・かっこは 90 度回して縦の向きにする。ルビは親文字の右に小さく
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useMemo, useState, type ReactNode } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";

import type { Block, InlineSegment } from "@/lib/content";
import { displayName } from "@/lib/format";
import { findKigo, SEASONS } from "@/lib/kigo";
import { openUrl } from "@/lib/openUrl";
import { parseRuby } from "@/lib/ruby";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { Txt } from "../Txt";
import { t } from "@/i18n";

type Glyph = { t: "c"; ch: string; link?: () => void } | { t: "ruby"; base: string[]; ruby: string } | { t: "emoji"; url: string; code: string } | { t: "mention"; pubkey: string };
type Line = Glyph[];

const isSpace = (g: Glyph) => g.t === "c" && /^[\s　]$/u.test(g.ch);
const glyphLen = (g: Glyph) => (g.t === "ruby" ? g.base.length : g.t === "mention" ? 4 : 1);

function textGlyphs(text: string, link?: () => void): Glyph[] {
  const out: Glyph[] = [];
  for (const p of parseRuby(text)) {
    if (typeof p === "string") for (const ch of p) out.push({ t: "c", ch, link });
    else out.push({ t: "ruby", base: [...p.base], ruby: p.ruby });
  }
  return out;
}

/** 本文の文のかたまりを、行（改行で分けたもの）の並びにする */
export function toLines(blocks: Block[], mode: "verse" | "vertical"): Line[] {
  const lines: Line[] = [[]];
  const push = (g: Glyph) => lines[lines.length - 1].push(g);
  blocks.forEach((b, i) => {
    if (b.type !== "text") return;
    if (i > 0 && lines[lines.length - 1].length > 0) lines.push([]);
    for (const seg of b.segments) addSegment(seg, lines, push);
  });
  let out = lines.map((l) => trimLine(l));
  // 句は空の行をはさまない。1 行だけなら空白で句に分ける（「ふるいけや かわずとびこむ みずのおと」）
  if (mode === "verse") {
    out = out.filter((l) => l.length > 0);
    if (out.length === 1) {
      const split: Line[] = [[]];
      for (const g of out[0]) {
        if (isSpace(g)) {
          if (split[split.length - 1].length > 0) split.push([]);
        } else split[split.length - 1].push(g);
      }
      out = split.filter((l) => l.length > 0);
    }
  } else {
    // 前後の空の行は落とし、続く空の行は 1 つにする（段落の切れ目は 1 列あける）
    while (out.length > 0 && out[0].length === 0) out.shift();
    while (out.length > 0 && out[out.length - 1].length === 0) out.pop();
    out = out.filter((l, i) => l.length > 0 || out[i - 1]?.length !== 0);
  }
  return out;
}

function trimLine(l: Line): Line {
  let a = 0;
  let b = l.length;
  while (a < b && isSpace(l[a])) a++;
  while (b > a && isSpace(l[b - 1])) b--;
  return l.slice(a, b);
}

function addSegment(seg: InlineSegment, lines: Line[], push: (g: Glyph) => void) {
  switch (seg.type) {
    case "text": {
      const parts = seg.text.split("\n");
      parts.forEach((part, i) => {
        if (i > 0) lines.push([]);
        for (const g of textGlyphs(part)) push(g);
      });
      return;
    }
    case "hashtag":
      for (const g of textGlyphs(`#${seg.tag}`, () => router.push(`/tag/${encodeURIComponent(seg.tag)}`))) push(g);
      return;
    case "link":
      // リンクは長いので、押せる印 1 つにする
      push({ t: "c", ch: "🔗", link: () => openUrl(seg.url) });
      return;
    case "mention":
      push({ t: "mention", pubkey: seg.pubkey });
      return;
    case "emoji":
      push({ t: "emoji", url: seg.url, code: seg.shortcode });
      return;
  }
}

/** 列の頭に来てはいけない文字（句読点・閉じかっこ・小さなかな・長音）。前の列のおしりに付ける */
const NO_HEAD = new Set([..."、。，．,.」』）)】〕］〉》！？!?ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ"]); // i18n-ignore（縦書きのための文字の表）

/** 行を、1 列の字数で折り返した列の並びにする */
export function toColumns(lines: Line[], perColumn: number): Line[] {
  const cols: Line[] = [];
  for (const line of lines) {
    if (line.length === 0) {
      cols.push([]);
      continue;
    }
    let cur: Line = [];
    let len = 0;
    for (const g of line) {
      const n = glyphLen(g);
      const head = g.t === "c" && NO_HEAD.has(g.ch);
      if (len + n > perColumn && cur.length > 0 && !head) {
        cols.push(cur);
        cur = [];
        len = 0;
      }
      cur.push(g);
      len += n;
    }
    cols.push(cur);
  }
  return cols;
}

/** 縦にすると向きを変える文字 */
const ROTATE = new Set([..."ー－-‐―—〜～~=＝_＿…‥「」『』（）()【】〔〕［］[]｛｝{}〈〉《》<>＜＞→←"]); // i18n-ignore（縦書きのための文字の表）
/** 右上へ寄せる句読点 */
const SHIFT = new Set([..."、。，．,."]); // i18n-ignore（縦書きのための文字の表）
/** 少しだけ右上へ寄せる小さなかな */
const SMALL = new Set([..."ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ"]); // i18n-ignore（縦書きのための文字の表）

type Metrics = { f: number; cell: number; col: number; glyph: number; color: string; link: string; font?: string };

function Cell({ ch, m, onPress }: { ch: string; m: Metrics; onPress?: () => void }) {
  const transform = ROTATE.has(ch)
    ? [{ rotate: "90deg" }]
    : SHIFT.has(ch)
      ? [{ translateX: m.f * 0.55 }, { translateY: -m.f * 0.55 }]
      : SMALL.has(ch)
        ? [{ translateX: m.f * 0.12 }, { translateY: -m.f * 0.1 }]
        : undefined;
  // 回す・寄せるのは、まわりの四角（Web 版の Text は inline なので transform が効かない）
  return (
    <View style={{ width: m.glyph, height: m.cell, alignItems: "center", justifyContent: "center", transform }}>
      <Text
        maxFontSizeMultiplier={1}
        onPress={onPress}
        style={{ fontSize: m.f, lineHeight: m.cell, textAlign: "center", color: onPress ? m.link : m.color, fontFamily: m.font }}
      >
        {ch}
      </Text>
    </View>
  );
}

function RubyCells({ base, ruby, m }: { base: string[]; ruby: string; m: Metrics }) {
  const small = Math.max(8, Math.round(m.f * 0.48));
  return (
    // i18n-ignore（ルビの読み上げ（かっこは記号））
    <View style={{ width: m.glyph }} accessibilityLabel={`${base.join("")}（${ruby}）`}>
      {base.map((ch, i) => (
        <Cell key={i} ch={ch} m={m} />
      ))}
      {/* ルビは親文字の右に、親文字の高さに収まるよう並べる */}
      <View style={{ position: "absolute", left: m.glyph, top: 0, height: base.length * m.cell, justifyContent: "space-around", alignItems: "center" }}>
        {[...ruby].slice(0, base.length * 3).map((ch, i) => (
          <Text key={i} maxFontSizeMultiplier={1} style={{ fontSize: small, lineHeight: small + 1, color: m.color, fontFamily: m.font, width: small + 2, textAlign: "center" }}>
            {ch}
          </Text>
        ))}
      </View>
    </View>
  );
}

function MentionCells({ pubkey, m }: { pubkey: string; m: Metrics }) {
  const profile = useProfileValue(pubkey);
  const name = [...`@${displayName(profile, pubkey)}`];
  const shown = name.length > 8 ? [...name.slice(0, 7), "…"] : name;
  return (
    <View>
      {shown.map((ch, i) => (
        <Cell key={i} ch={ch} m={m} onPress={() => router.push(`/user/${pubkey}`)} />
      ))}
    </View>
  );
}

function Column({ glyphs, m }: { glyphs: Line; m: Metrics }) {
  return (
    <View style={{ width: m.col, alignItems: "center" }}>
      {glyphs.map((g, i) =>
        g.t === "c" ? (
          <Cell key={i} ch={g.ch} m={m} onPress={g.link} />
        ) : g.t === "ruby" ? (
          <RubyCells key={i} base={g.base} ruby={g.ruby} m={m} />
        ) : g.t === "emoji" ? (
          <View key={i} style={{ width: m.glyph, height: m.cell, alignItems: "center", justifyContent: "center" }}>
            <Image source={{ uri: g.url }} style={{ width: m.f, height: m.f }} resizeMode="contain" accessibilityLabel={`:${g.code}:`} />
          </View>
        ) : (
          <MentionCells key={i} pubkey={g.pubkey} m={m} />
        ),
      )}
    </View>
  );
}

/** 読み上げ用の文（ルビは「漢字（かんじ）」） */
function plainOf(lines: Line[]): string {
  return lines
    .map((l) =>
      l
        .map((g) => (g.t === "c" ? g.ch : g.t === "ruby" ? `${g.base.join("")}（${g.ruby}）` : g.t === "emoji" ? `:${g.code}:` : "@")) // i18n-ignore（縦書きのための文字の表）
        .join(""),
    )
    .join("\n");
}

/** 列を右から左へ並べる（入りきらなければ、下の段へ折り返す） */
function Columns({ columns, m }: { columns: Line[]; m: Metrics }) {
  return (
    <View style={{ flexDirection: "row-reverse", flexWrap: "wrap", alignItems: "flex-start", rowGap: m.cell }}>
      {columns.map((c, i) => (
        <Column key={i} glyphs={c} m={m} />
      ))}
    </View>
  );
}

const SIZE_F = { sm: 14, md: 16, big: 17, lg: 18 } as const;
type Size = keyof typeof SIZE_F;

const metrics = (f: number, color: string, link: string, font?: string): Metrics => ({
  f,
  cell: Math.round(f * 1.22),
  col: Math.round(f * 1.85),
  glyph: Math.round(f * 1.15),
  color,
  link,
  font,
});

/** 短冊の書体（明朝。なければ端末の明朝体・serif） */
const MINCHO = Platform.select({ ios: "HiraMinProN-W6", android: "serif", default: "'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP','Noto Serif CJK JP',serif" });

/** 川柳・俳句の短冊。句ごとに 1 列、右から。季語があれば季節の色の印 */
export const Tanzaku = memo(function Tanzaku({ blocks, text, size = "md", footer }: { blocks: Block[]; text: string; size?: Size; footer?: ReactNode }) {
  const { light, colors } = useTheme();
  const lines = useMemo(() => toLines(blocks, "verse"), [blocks]);
  const kigo = useMemo(() => findKigo(text), [text]);
  // 句が長すぎる・多すぎる（川柳の形でない）ときは、折り返して 6 列まで
  const columns = useMemo(() => toColumns(lines, 14).slice(0, 6), [lines]);
  const season = kigo ? SEASONS[kigo.season] : null;
  // 和紙の色（絵の色）：明るいときは生成り、暗いときは墨色の紙
  const paper = light ? "#fbf5e4" : "#2a2433";
  const ink = light ? "#2b2620" : "#efe6d2";
  const edge = light ? "#e3d5b2" : "#4a4058";
  const cloud = withAlpha(season?.color ?? colors.accent, light ? 0.22 : 0.3);
  const m = metrics(size === "lg" ? 22 : 20, ink, season?.color ?? colors.accent, MINCHO);
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={season ? t("短冊：{text}。季語「{kigo}」（{season}）", { text: plainOf(lines), kigo: kigo!.word, season: t(season.label) }) : t("短冊：{text}", { text: plainOf(lines) })}
      style={{
        alignSelf: "flex-start",
        minWidth: 110,
        minHeight: 200,
        paddingTop: 30,
        paddingBottom: 18,
        paddingHorizontal: 14,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: edge,
        backgroundColor: paper,
        // 上と下に、うすい雲のぼかし（短冊の打曇り）
        experimental_backgroundImage: `linear-gradient(to bottom, ${cloud}, transparent 16%, transparent 86%, ${cloud})`,
        alignItems: "center",
      }}
    >
      {/* ひもを通す穴 */}
      <View style={{ position: "absolute", top: 9, alignSelf: "center", width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: edge }} />
      <Columns columns={columns} m={m} />
      {season ? (
        <View style={{ marginTop: 12, flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: season.color, alignItems: "center", justifyContent: "center" }}>
            <Text maxFontSizeMultiplier={1} style={{ color: "#fff", fontSize: 10, fontWeight: "700" }}>
              {season.label.slice(0, 1)}
            </Text>
          </View>
          <Text maxFontSizeMultiplier={1.2} style={{ color: season.color, fontSize: 11, fontWeight: "700" }}>
            {kigo!.word}
          </Text>
        </View>
      ) : null}
      {footer}
    </View>
  );
});

/** 1 列の字数（縦書きの投稿） */
const PER_COLUMN = 14;
/** 一覧で出す列の数の上限（それより長ければ「もっと見る」。幅に入らなければもっと少なく） */
const LIST_COLUMNS = 9;

/** 縦書きの投稿。一覧では列の数に上限を付けて「もっと見る」 */
export const VerticalBody = memo(function VerticalBody({ blocks, size = "md", collapse }: { blocks: Block[]; size?: Size; collapse?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => toLines(blocks, "vertical"), [blocks]);
  const columns = useMemo(() => toColumns(lines, PER_COLUMN), [lines]);
  const m = metrics(SIZE_F[size], colors.fg, colors.accent);
  // 一覧では、1 段に入る列の数まで（狭い iPhone で 2 段にならないように）
  const [width, setWidth] = useState(0);
  const fit = width > 0 ? Math.max(3, Math.min(LIST_COLUMNS, Math.floor((width - 20) / m.col))) : LIST_COLUMNS;
  const cut = collapse && !open && columns.length > fit;
  const shown = cut ? columns.slice(0, fit) : columns;
  return (
    <View className="gap-[6px]" onLayout={collapse ? (e) => setWidth(Math.round(e.nativeEvent.layout.width)) : undefined}>
      <View accessible accessibilityRole="text" accessibilityLabel={t("縦書き：{text}", { text: plainOf(lines) })} className="self-start rounded-[14px] bg-chip px-[10px] py-[12px]" style={{ maxWidth: "100%" }}>
        <Columns columns={shown} m={m} />
      </View>
      {cut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("続きを読む")}
          hitSlop={4}
          onPress={() => setOpen(true)}
          className="h-[32px] items-center justify-center rounded-[8px] bg-chip"
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <Txt className="text-[12.5px] font-bold">{t("もっと見る（あと {n} 列）", { n: columns.length - fit })}</Txt>
        </Pressable>
      ) : null}
    </View>
  );
});
