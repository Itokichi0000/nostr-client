// 設定 → 投稿の見た目 の、組み合わせ・色のテーマの小さな絵（見本の札）。
// 本物の投稿を何十も描くと重いので、View の四角と線だけで、デザインの「らしさ」（枠・名前の置き方・ボタンの形・色）を描く
import type { ReactNode } from "react";
import { View, type ViewStyle } from "react-native";

import { comicInk, COMIC_YELLOW, neonOf, scopedTheme, SHU } from "@/theme/designThemes";
import { FONT_MONO } from "@/theme/fonts";
import { ACTION_COLORS, personColor, type ActionStyleId, type PostLook } from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";
import { mixColor, withAlpha, type Palette, type PaletteDef, type Theme } from "@/theme/themes";
import { Txt } from "../Txt";

/** 見本の人（色が分かれるように、決まった公開鍵） */
const PERSON = "26".repeat(32);
const KINDS = ["reply", "repost", "react", "zap"] as const;

const bar = (width: number | `${number}%`, height: number, color: string, radius = height / 2, extra?: ViewStyle): ViewStyle => ({
  width,
  height,
  borderRadius: radius,
  backgroundColor: color,
  ...extra,
});

/** 組み合わせの小さな絵（幅は親に合わせる。高さ 96） */
export function LookThumb({ look }: { look: PostLook }) {
  const base = useTheme();
  const scoped = scopedTheme(look.frame, base);
  const t = scoped ?? base;
  return (
    <View
      pointerEvents="none"
      accessible={false}
      style={{ height: 96, borderRadius: 12, overflow: "hidden", backgroundColor: look.frame === "line" ? base.colors.panel : base.colors.page, justifyContent: "center", paddingHorizontal: 9 }}
    >
      <MiniFrame look={look} base={base} t={t}>
        <MiniHead look={look} t={t} />
        <MiniBody look={look} t={t} />
        <MiniActions look={look.action} t={t} />
      </MiniFrame>
    </View>
  );
}

/** 枠 */
function MiniFrame({ look, base, t, children }: { look: PostLook; base: Theme; t: Theme; children: ReactNode }) {
  const c = t.colors;
  const p = personColor(PERSON);
  const pad: ViewStyle = { paddingHorizontal: 8, paddingVertical: 7, gap: 5 };
  switch (look.frame) {
    case "line":
      return <View style={[pad, { borderBottomWidth: 1, borderStyle: "dashed", borderColor: c.line }]}>{children}</View>;
    case "mochi":
      return (
        <View style={[pad, { borderRadius: 13, backgroundColor: c.panel, borderWidth: 1.5, borderColor: mixColor(c.panel, p, 0.3), borderBottomWidth: 4, borderBottomColor: mixColor(c.panel, p, 0.62) }]}>
          {children}
        </View>
      );
    case "color":
      return <View style={[pad, { borderRadius: 10, backgroundColor: c.panel, borderWidth: 1, borderColor: withAlpha(p, 0.35), borderLeftWidth: 4, borderLeftColor: p }]}>{children}</View>;
    case "tint":
      return <View style={[pad, { borderRadius: 10, backgroundColor: mixColor(c.panel, p, 0.12), borderWidth: 1, borderColor: withAlpha(p, 0.4) }]}>{children}</View>;
    case "tape":
      return (
        <View>
          <View style={[pad, { borderRadius: 10, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line }]}>{children}</View>
          <View style={{ position: "absolute", top: -4, left: 16, width: 30, height: 9, backgroundColor: withAlpha(p, 0.6), transform: [{ rotate: "-6deg" }] }} />
        </View>
      );
    case "card":
      return <View style={[pad, { borderRadius: 10, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line }]}>{children}</View>;
    case "window":
      return (
        <View style={{ marginRight: 3, marginBottom: 3 }}>
          <View style={{ position: "absolute", left: 4, top: 4, right: -3, bottom: -3, backgroundColor: c.deep }} />
          <View style={{ borderWidth: 2, borderColor: c.accent, backgroundColor: c.panel }}>
            <View style={{ height: 10, flexDirection: "row", alignItems: "center", paddingHorizontal: 4, gap: 3, backgroundColor: c.soft, borderBottomWidth: 2, borderBottomColor: c.accent }}>
              <View style={bar(4, 4, c.deep)} />
              <View style={{ flex: 1, alignItems: "center" }}>
                <View style={bar(26, 3, c.fg, 1)} />
              </View>
              <View style={bar(10, 2, c.sub, 1)} />
            </View>
            <View style={pad}>{children}</View>
          </View>
        </View>
      );
    case "terminal":
      return (
        <View style={{ borderRadius: 7, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, overflow: "hidden" }}>
          <View style={{ height: 9, flexDirection: "row", alignItems: "center", gap: 2.5, paddingHorizontal: 5, backgroundColor: c.chip }}>
            {["#ff5f57", "#febc2e", "#28c840"].map((d) => (
              <View key={d} style={bar(4, 4, d)} />
            ))}
          </View>
          <View style={pad}>{children}</View>
        </View>
      );
    case "news":
      return (
        <View style={{ backgroundColor: c.panel, borderTopWidth: 2.5, borderTopColor: c.fg, borderBottomWidth: 1, borderBottomColor: c.fg }}>
          <View style={{ height: 1, marginTop: 1.5, backgroundColor: c.fg }} />
          <View style={pad}>{children}</View>
        </View>
      );
    case "washi":
      return (
        <View style={[pad, { borderRadius: 4, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, overflow: "hidden" }]}>
          <View style={{ position: "absolute", left: 0, top: 8, bottom: 8, width: 3, backgroundColor: withAlpha(c.fg, 0.8), borderRadius: 2 }} />
          {children}
        </View>
      );
    case "neon":
      return (
        <View style={{ borderRadius: 10, borderWidth: 1.5, borderColor: c.hot, padding: 1.5, backgroundColor: c.page }}>
          <View style={[pad, { borderRadius: 8, borderWidth: 1, borderColor: c.accent, backgroundColor: c.panel }]}>{children}</View>
        </View>
      );
    case "rpg":
      return (
        <View style={{ marginTop: 4, borderRadius: 6, borderWidth: 2, borderColor: "#f4f6ff", backgroundColor: c.panel }}>
          <View style={[pad, { margin: 1.5, borderRadius: 4, borderWidth: 1, borderColor: "#8494ee" }]}>{children}</View>
        </View>
      );
    case "comic": {
      const ink = comicInk(base.light);
      return (
        <View style={{ marginRight: 3, marginBottom: 3 }}>
          <View style={{ position: "absolute", left: 3, top: 3, right: -3, bottom: -3, borderRadius: 9, backgroundColor: base.light ? ink : c.accent }} />
          <View style={[pad, { borderRadius: 9, borderWidth: 2, borderColor: ink, backgroundColor: c.panel }]}>{children}</View>
        </View>
      );
    }
  }
}

/** アイコンと名前 */
function MiniHead({ look, t }: { look: PostLook; t: Theme }) {
  const c = t.colors;
  const p = personColor(PERSON);
  const avatar = (size: number, extra?: ViewStyle) => <View style={[bar(size, size, mixColor(c.chip, p, 0.55)), extra]} />;
  switch (look.layout) {
    case "window":
      return (
        <Row>
          {avatar(13, { borderRadius: 0, borderWidth: 1.5, borderColor: c.accent })}
          <View style={bar(30, 4, c.accent, 1)} />
          <View style={{ flex: 1 }} />
          <View style={bar(10, 3, c.sub, 1)} />
        </Row>
      );
    case "terminal":
      return (
        <Row>
          <Txt maxFontSizeMultiplier={1} style={{ fontFamily: FONT_MONO, fontSize: 9, lineHeight: 11, fontWeight: "700", color: c.accent }}>
            $
          </Txt>
          <View style={bar(30, 4, neonOf("reply", t.light), 1)} />
          <View style={{ flex: 1 }} />
          <View style={bar(10, 3, c.sub, 1)} />
        </Row>
      );
    case "news":
      return (
        <Row>
          {avatar(13, { borderRadius: 1 })}
          <View style={{ gap: 2 }}>
            <View style={bar(48, 5.5, c.fg, 0.5)} />
            <View style={bar(22, 2.5, c.sub, 0.5)} />
          </View>
        </Row>
      );
    case "washi":
      return (
        <Row>
          {avatar(13, { borderWidth: 1, borderColor: c.fg })}
          <View style={{ gap: 1.5 }}>
            <View style={bar(32, 4, c.fg, 0.5)} />
            <View style={bar(20, 2, withAlpha(c.fg, 0.8), 1)} />
          </View>
          <View style={{ flex: 1 }} />
          <View style={[bar(11, 11, t.light ? SHU.light : SHU.dark, 2), { transform: [{ rotate: "-8deg" }] }]} />
        </Row>
      );
    case "neon": {
      const n = neonOf("react", t.light);
      return (
        <Row>
          {avatar(13, { borderWidth: 1.5, borderColor: n })}
          <View style={bar(30, 4, n)} />
        </Row>
      );
    }
    case "rpg":
      return (
        <View style={{ marginTop: -14, flexDirection: "row" }}>
          <View style={{ paddingHorizontal: 5, paddingVertical: 3, borderRadius: 3, borderWidth: 1.5, borderColor: "#f4f6ff", backgroundColor: c.panel }}>
            <View style={bar(24, 3.5, c.fg, 1)} />
          </View>
        </View>
      );
    case "comic":
      return (
        <Row>
          {avatar(13, { borderWidth: 1.5, borderColor: comicInk(t.light) })}
          <View style={{ paddingHorizontal: 4, paddingVertical: 2, borderRadius: 2, borderWidth: 1.5, borderColor: comicInk(t.light), backgroundColor: COMIC_YELLOW, transform: [{ rotate: "-3deg" }] }}>
            <View style={bar(22, 3.5, "#1d1a24", 1)} />
          </View>
        </Row>
      );
    case "letter":
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 3, borderRadius: 5, borderWidth: 1, borderStyle: "dashed", borderColor: withAlpha(p, 0.6), backgroundColor: withAlpha(p, 0.15) }}>
          {avatar(10)}
          <View style={bar(28, 4, c.fg, 1)} />
          <View style={{ flex: 1 }} />
          <View style={{ width: 11, height: 8, borderRadius: 5, borderWidth: 1, borderColor: p }} />
        </View>
      );
    case "marker":
      return (
        <Row>
          {avatar(13)}
          <View>
            <View style={[bar(32, 4, withAlpha(p, 0.55), 2), { position: "absolute", top: 2 }]} />
            <View style={bar(30, 4, c.fg, 1)} />
          </View>
        </Row>
      );
    case "mochi":
      return (
        <Row>
          {avatar(14, { borderWidth: 1.5, borderColor: p })}
          <View style={bar(30, 4.5, c.fg)} />
        </Row>
      );
    case "compact":
      return (
        <Row>
          {avatar(9)}
          <View style={bar(26, 3.5, c.fg, 1)} />
        </Row>
      );
    default:
      return (
        <Row>
          {avatar(12)}
          <View style={bar(30, 4, c.fg, 1)} />
        </Row>
      );
  }
}

function Row({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>{children}</View>;
}

/** 本文の行（灰色の棒）。吹き出しの形の並べ方は、吹き出しの線で囲む */
function MiniBody({ look, t }: { look: PostLook; t: Theme }) {
  const c = t.colors;
  const line = withAlpha(c.fg, look.layout === "news" || look.layout === "washi" ? 0.32 : 0.22);
  const lines = (
    <View style={{ gap: 3 }}>
      <View style={bar("92%", 3, line)} />
      <View style={bar("64%", 3, line)} />
    </View>
  );
  if (look.layout === "bubble")
    return <View style={{ marginLeft: 17, padding: 4, borderRadius: 6, borderTopLeftRadius: 2, borderWidth: 1, borderColor: withAlpha(personColor(PERSON), 0.45) }}>{lines}</View>;
  if (look.layout === "comic") return <View style={{ marginLeft: 17, padding: 4, borderRadius: 7, borderWidth: 1.5, borderColor: comicInk(t.light) }}>{lines}</View>;
  if (look.layout === "terminal" || look.layout === "news" || look.layout === "letter") return <View>{lines}</View>;
  return <View style={{ marginLeft: look.layout === "compact" ? 13 : 17 }}>{lines}</View>;
}

/** ボタンの並び（返信・リポスト・リアクション・Zap。リアクションは済んだ形） */
function MiniActions({ look, t }: { look: ActionStyleId; t: Theme }) {
  const { colors: c, light } = t;
  const shape = (k: (typeof KINDS)[number]): ViewStyle => {
    const on = k === "react";
    const col = ACTION_COLORS[k];
    switch (look) {
      case "mochi":
        return bar(15, 9, on ? col : mixColor(c.panel, col, 0.18), 5, { borderBottomWidth: 2.5, borderBottomColor: on ? mixColor(col, "#000000", 0.22) : mixColor(c.panel, col, 0.4) });
      case "pastel":
        return bar(15, 8, on ? col : withAlpha(col, 0.18), 4);
      case "smiley":
        return bar(9, 9, on ? col : "transparent", 5, { borderWidth: 1.2, borderColor: on ? col : c.sub });
      case "sticker":
        return bar(11, 9, on ? ACTION_PASTELS_LIGHT[k] : c.panel, 2, { borderWidth: 1.2, borderColor: c.fg, transform: [{ rotate: k === "repost" || k === "zap" ? "4deg" : "-4deg" }] });
      case "puff":
        return bar(16, 9, on ? col : withAlpha(col, 0.2), 5, { borderTopLeftRadius: 7, borderTopRightRadius: 7 });
      case "candy":
        return bar(10, 10, on ? col : withAlpha(col, 0.35), 5);
      case "window":
        return bar(12, 9, on ? c.accent : "transparent", 0, { borderWidth: 1.5, borderColor: on ? c.accent : c.line });
      case "terminal":
        return bar(15, 8, on ? col : "transparent", 1.5, { borderLeftWidth: 1.5, borderRightWidth: 1.5, borderColor: on ? col : c.fg });
      case "news":
        return bar(16, 6, "transparent", 0, { borderLeftWidth: k === "reply" ? 0 : 1, borderColor: c.line, borderBottomWidth: on ? 1.5 : 0, borderBottomColor: c.hot });
      case "washi":
        return bar(10, 10, on ? (light ? SHU.light : SHU.dark) : "transparent", 5, { borderWidth: 1, borderColor: on ? (light ? SHU.light : SHU.dark) : withAlpha(c.fg, 0.6) });
      case "neon": {
        const n = neonOf(k, light);
        return bar(15, 8, on ? n : "transparent", 4, { borderWidth: 1.2, borderColor: n });
      }
      case "rpg":
        return bar(13, 3.5, on ? c.accent : c.fg, 1);
      case "comic":
        return bar(15, 9, on ? col : c.panel, 5, { borderWidth: 1.2, borderRightWidth: 2, borderBottomWidth: 2.2, borderColor: comicInk(light) });
      default:
        return bar(7, 7, on ? col : withAlpha(c.sub, 0.6), 4);
    }
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: look === "news" ? 0 : 6, marginLeft: 17, marginTop: 1 }}>
      {KINDS.map((k) => (
        <View key={k} style={{ flexDirection: "row", alignItems: "center" }}>
          {look === "rpg" && k === "react" ? (
            <Txt maxFontSizeMultiplier={1} style={{ fontSize: 6, lineHeight: 8, color: c.accent, marginRight: 1 }}>
              ▶
            </Txt>
          ) : null}
          <View style={shape(k)} />
        </View>
      ))}
    </View>
  );
}

/** ステッカーの淡い色（見本だけ） */
const ACTION_PASTELS_LIGHT = { reply: "#bcdcff", repost: "#b7ecd0", react: "#ffc4cf", zap: "#ffd9a8" } as const;

/** 色のテーマの小さな絵：地・カード・文字・アクセントの色 */
export function PaletteThumb({ palette, dark }: { palette: PaletteDef; dark: boolean }) {
  const c: Palette = (dark ? (palette.dark ?? palette.light) : (palette.light ?? palette.dark))!;
  return (
    <View pointerEvents="none" accessible={false} style={{ height: 58, borderRadius: 10, backgroundColor: c.page, padding: 7, justifyContent: "center" }}>
      <View style={{ borderRadius: 7, backgroundColor: c.panel, borderWidth: 1, borderColor: c.line, padding: 6, gap: 4 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={bar(10, 10, c.chip)} />
          <View style={bar(26, 4, c.fg, 1)} />
          <View style={{ flex: 1 }} />
          <View style={bar(9, 9, c.accent)} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={bar("55%", 3, withAlpha(c.fg, 0.3))} />
          <View style={bar(14, 6, c.soft, 3, { borderWidth: 1, borderColor: c.accent })} />
          <View style={bar(6, 6, c.hot)} />
        </View>
      </View>
    </View>
  );
}
