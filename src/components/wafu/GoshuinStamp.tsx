// 御朱印のハンコ（御朱印帳 app/goshuin.tsx）。形・傾き・彫り方は公開鍵から決まる（同じ人はいつも同じハンコ）。
// 字はその人の名前の頭の 1 字。白文（朱の地に白い字）と朱文（朱の枠と字）の 2 通り
import { View } from "react-native";
import Svg, { Circle, Rect } from "react-native-svg";

import { Txt } from "../Txt";
import { t } from "@/i18n";

export const SHU = "#c8322c";

/** 公開鍵から決まるハンコの形 */
export function stampLook(pubkey: string) {
  const n = (i: number) => parseInt(pubkey.slice(i, i + 2), 16) || 0;
  return {
    round: n(0) % 2 === 0,
    /** 白文（朱の地に白い字）か */
    hakubun: n(2) % 3 === 0,
    /** 内側の線を二重にする */
    double: n(4) % 2 === 0,
    tilt: ((n(6) / 255) - 0.5) * 12,
  };
}

/** 名前の頭の 1 字（英字は大文字に） */
export function stampChar(name: string): string {
  const c = [...name.trim()].find((x) => /[0-9A-Za-z\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(x)) ?? "印"; // i18n-ignore（判子の中に描く字）
  return c.toUpperCase();
}

export function GoshuinStamp({ pubkey, name, size = 84 }: { pubkey: string; name: string; size?: number }) {
  const look = stampLook(pubkey);
  const char = stampChar(name);
  const s = size;
  const stroke = Math.max(2, s * 0.05);
  return (
    <View accessibilityLabel={t("{name} の御朱印", { name })} style={{ width: s, height: s, transform: [{ rotate: `${look.tilt}deg` }], opacity: 0.92 }}>
      <Svg width={s} height={s} viewBox="0 0 100 100">
        {look.round ? (
          <>
            <Circle cx={50} cy={50} r={46} fill={look.hakubun ? SHU : "none"} stroke={SHU} strokeWidth={stroke * 1.4} />
            {look.double ? <Circle cx={50} cy={50} r={38} fill="none" stroke={look.hakubun ? "#fbf7ee" : SHU} strokeWidth={stroke * 0.6} /> : null}
          </>
        ) : (
          <>
            <Rect x={5} y={5} width={90} height={90} rx={6} fill={look.hakubun ? SHU : "none"} stroke={SHU} strokeWidth={stroke * 1.4} />
            {look.double ? <Rect x={14} y={14} width={72} height={72} rx={3} fill="none" stroke={look.hakubun ? "#fbf7ee" : SHU} strokeWidth={stroke * 0.6} /> : null}
          </>
        )}
      </Svg>
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: s, height: s, alignItems: "center", justifyContent: "center" }}>
        <Txt round maxFontSizeMultiplier={1} style={{ color: look.hakubun ? "#fbf7ee" : SHU, fontSize: s * 0.44, lineHeight: s * 0.52 }}>
          {char}
        </Txt>
      </View>
    </View>
  );
}

/** 縦書き（1 字ずつ縦に並べる） */
export function VText({ text, size = 13, color = "#2b2118" }: { text: string; size?: number; color?: string }) {
  return (
    <View style={{ alignItems: "center" }}>
      {[...text].map((c, i) => (
        <Txt key={i} maxFontSizeMultiplier={1.1} style={{ color, fontSize: size, lineHeight: size * 1.18 }}>
          {c === " " ? "　" : c}
        </Txt>
      ))}
    </View>
  );
}
