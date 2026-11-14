// 年賀状（DM）。本文はほかのアプリでも読める文にして、Noroshi では ["noroshi-card","nengajo","<干支>","<年>"] があれば
// 和の枠と干支の絵のカードで出す（extras.ts の card）。12 月〜1 月 15 日だけ、DM の入力欄の左に道具を出す
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import Svg, { Circle, G, Path } from "react-native-svg";

import { ETO_INFO, nengajoSeason, type Eto } from "@/lib/eto";
import { kanjiYear } from "@/lib/japanDate";
import { Txt } from "../Txt";
import { t } from "@/i18n";

// i18n-ignore（送る本文。ほかのアプリでも読めるよう日本語のまま）
export const NENGAJO_HEADLINES = ["謹賀新年", "賀正", "迎春", "あけおめ"] as const;

// 送る本文の例（日本語のまま。打って変えられる）
export const NENGAJO_MESSAGES = [
  // i18n-ignore
  "あけましておめでとうございます。今年もよろしくお願いします",
  // i18n-ignore
  "謹んで新春のお喜びを申し上げます。本年もどうぞよろしくお願いいたします",
  // i18n-ignore
  "昨年はたいへんお世話になりました。今年もたくさんのろしを上げましょう",
  // i18n-ignore
  "新しい年も、たくさん Zap しあえますように ⚡",
] as const;

/** 送る本文（ほかのアプリでは、この文がそのまま見える） */
export function nengajoText(headline: string, message: string, eto: Eto, year: number, extra = ""): string {
  const info = ETO_INFO[eto];
  // i18n-ignore（送る本文）
  return [`🎍 ${headline} ${year}`, "", message, extra.trim(), "", `${info.emoji} ${year}年は${eto}年（${info.yomi}どし）`]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
}

/**
 * 「🎍 見出し 2027」の見出し。正規表現の /\s*\d{4}\s*$/ は、途中に長い空白のある行で時間が 2 乗で増える
 * （届いた DM の 1 行目に 4 万個の空白で 1.5 秒）ので、trim と末尾の 4 桁の確かめで切る
 */
function headlineOf(first: string): string {
  let h = first.slice("🎍".length).trim();
  if (/\d{4}$/.test(h)) h = h.slice(0, -4).trimEnd();
  return h;
}

/** 本文から、見出しと文を取り出す（ほかの形で書かれていても、文はそのまま出す） */
function readNengajo(content: string, eto: Eto): { headline: string; body: string } {
  const lines = content.split("\n");
  const first = lines[0] ?? "";
  const head = first.startsWith("🎍") ? headlineOf(first) : "";
  const rest = (head ? lines.slice(1) : lines).filter((l) => !l.startsWith(ETO_INFO[eto].emoji));
  return { headline: head || "謹賀新年", // i18n-ignore（年賀状の絵の見出し）
    body: rest.join("\n").trim() };
}

/** 梅の花（四すみの飾り） */
function Ume({ size = 18, color = "#d9342b" }: { size?: number; color?: string }) {
  const petals = [0, 72, 144, 216, 288];
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20">
      <G>
        {petals.map((a) => (
          <Circle key={a} cx={10 + Math.cos(((a - 90) * Math.PI) / 180) * 5} cy={10 + Math.sin(((a - 90) * Math.PI) / 180) * 5} r={4} fill={color} />
        ))}
        <Circle cx={10} cy={10} r={2.6} fill="#f6d36b" />
      </G>
    </Svg>
  );
}

/** 年賀状のカード（吹き出しの代わりに出す。送る画面の見本にも使う） */
export function NengajoCard({
  content,
  eto,
  year,
  onLongPress,
  dim,
}: {
  content: string;
  eto: Eto;
  year?: number;
  onLongPress?: () => void;
  dim?: boolean;
}) {
  const info = ETO_INFO[eto];
  const { headline, body } = readNengajo(content, eto);
  return (
    <Pressable
      accessibilityRole="text"
      accessibilityLabel={t("年賀状：{headline}。{body}。{eto}年", { headline, body, eto, animal: t(eto) })}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={{ width: 260, maxWidth: "100%", opacity: dim ? 0.6 : 1 }}
    >
      <View style={{ borderRadius: 8, borderWidth: 2.5, borderColor: "#c8322c", backgroundColor: "#fbf5e6", padding: 4 }}>
        <View style={{ borderRadius: 5, borderWidth: 1, borderColor: "#d9b26a", paddingHorizontal: 14, paddingVertical: 14, alignItems: "center", gap: 8 }}>
          <View style={{ position: "absolute", left: 4, top: 4 }}>
            <Ume />
          </View>
          <View style={{ position: "absolute", right: 4, bottom: 4 }}>
            <Ume />
          </View>
          <View style={{ position: "absolute", right: 6, top: 6 }}>
            <Ume size={12} color="#e86a8a" />
          </View>
          <Txt round className="text-[26px] leading-[32px]" style={{ color: "#c8322c", letterSpacing: 4 }} maxFontSizeMultiplier={1.1}>
            {headline}
          </Txt>
          {/* 干支：朱の丸の中に動物と字 */}
          <View style={{ width: 84, height: 84, alignItems: "center", justifyContent: "center" }}>
            <Svg width={84} height={84} viewBox="0 0 84 84" style={{ position: "absolute" }}>
              <Circle cx={42} cy={42} r={39} fill="#fff" stroke="#c8322c" strokeWidth={3} />
              <Circle cx={42} cy={42} r={33} fill="none" stroke="#c8322c" strokeWidth={1} strokeDasharray="2 3" />
              <Path d="M14 66 Q42 82 70 66" stroke="#d9b26a" strokeWidth={2} fill="none" strokeLinecap="round" />
            </Svg>
            <Txt className="text-[36px] leading-[42px]" maxFontSizeMultiplier={1}>
              {info.emoji}
            </Txt>
          </View>
          {body ? (
            <Txt className="text-center text-[13.5px] leading-[21px]" style={{ color: "#3a2c1c" }}>
              {body}
            </Txt>
          ) : null}
          <Txt className="text-[11.5px]" style={{ color: "#8a6d3b" }}>
            {year ? t("{year}年 元旦・", { year: kanjiYear(year), y: year }) : ""}
            {t("{eto}年（{yomi}どし）", { eto, yomi: info.yomi, animal: t(eto) })}
          </Txt>
        </View>
      </View>
    </Pressable>
  );
}

/** DM の入力欄の左の道具（年賀状の時期だけ出す） */
export function NengajoTool({ conv, canSign, onReadonly }: { conv: string; canSign: boolean; onReadonly: () => void }) {
  if (!nengajoSeason()) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("年賀状を送る")}
      hitSlop={4}
      onPress={canSign ? () => router.push({ pathname: "/dm/nengajo", params: { conv } }) : onReadonly}
      className="h-[38px] w-[34px] items-center justify-center"
      style={({ pressed }) => ({ opacity: !canSign ? 0.45 : pressed ? 0.55 : 1 })}
    >
      <Txt className="text-[21px] leading-[26px]" maxFontSizeMultiplier={1}>
        🎍
      </Txt>
    </Pressable>
  );
}
