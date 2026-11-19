import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { Avatar } from "@/components/Avatar";
import { Icon, type IconName } from "@/components/icons/Icon";
import { useHandle } from "@/components/note/NoteRow";
import { toast } from "@/components/overlay/Toast";
import { NfcCardActions } from "@/components/meet/NfcCardActions";
import { QrCode } from "@/components/QrCode";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName, npubOf } from "@/lib/format";
import { meetLink } from "@/lib/meetings";
import { goBack } from "@/lib/nav";
import { shareText } from "@/lib/share";
import { useSvgId } from "@/lib/svgId";
import { useAccount } from "@/nostr/account";
import { t } from "@/i18n";

/** 地の色の組（Instagram の QR と同じく、地を押すと次の色へ）。QR の点もこの色なので、白い地の上で読めるよう明るすぎる色は使わない */
const PALETTES: { id: string; label: string; colors: string[] }[] = [
  { id: "ember", label: "焚き火", colors: ["#ffb14a", "#ff7a2f", "#ff5268"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "dusk", label: "夕暮れ", colors: ["#7b5cff", "#d65bd6", "#ff7a9a"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "sky", label: "空", colors: ["#2f8cf0", "#1fa9c9", "#22b58a"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "leaf", label: "若葉", colors: ["#6aa800", "#2fa86f", "#139a7a"] }, // i18n-ignore（出すところで t() で訳す）
  { id: "night", label: "夜", colors: ["#3d2f6b", "#5a3f9e", "#ff8a3d"] }, // i18n-ignore（出すところで t() で訳す）
];

/** 画面いっぱいのグラデーション */
function Backdrop({ colors }: { colors: string[] }) {
  const gid = useSvgId("qrbg");
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            {colors.map((c, i) => (
              <Stop key={`${c}-${i}`} offset={i / (colors.length - 1)} stopColor={c} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gid})`} />
      </Svg>
    </View>
  );
}

function RoundAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} className="flex-1 items-center gap-[6px] rounded-[18px] bg-white/90 py-[12px]" style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
      <Icon name={icon} size={22} color="#2f2a3b" />
      <Txt className="text-[12px] font-bold" style={{ color: "#2f2a3b" }} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/**
 * プロフィールの QR コード（nostr:npub…）。Instagram の QR のように、色の地に白いカード、丸い点の QR を地と同じ色で描き、真ん中にアイコン。
 * 地を押すと色が変わる。ほかのクライアントのカメラで読み取ってフォローしてもらう。
 * 自分の QR では「名刺を交換」（satsosnostr://meet/…。スマホのカメラで読むと Noroshi が開き、フォローと会った日を残せる）に切り替えられる。
 * ?mode=meet で開くと、はじめから名刺の交換（名刺の交換から）。名刺の交換では、NFC のカード・シールに書き込む・相手のカードを読むもできる（components/meet/NfcCardActions.tsx）
 */
export default function QrScreen() {
  const { pubkey = "", mode } = useLocalSearchParams<{ pubkey: string; mode?: string }>();
  const me = useAccount((s) => s.pubkey);
  const mine = !!me && me === pubkey;
  const [exchange, setExchange] = useState(mode === "meet");
  const meet = mine && exchange;
  const profile = useProfileValue(pubkey);
  const handle = useHandle(profile, pubkey);
  const npub = npubOf(pubkey);
  const name = displayName(profile, pubkey);
  const insets = useSafeAreaInsets();
  const [at, setAt] = useState(0);
  const palette = PALETTES[at % PALETTES.length];
  const next = () => {
    feedback.tap();
    setAt((i) => (i + 1) % PALETTES.length);
  };
  const QR = 236;
  // 色の地の上なので、ステータスバーは白で描く（上に開いた画面では元に戻す）
  const focused = useIsFocused();

  return (
    <ScreenFrame>
      <View className="flex-1" style={{ backgroundColor: palette.colors[1] }}>
        {focused ? <StatusBar style="light" /> : null}
        <Backdrop colors={palette.colors} />
        {/* 地を押すと色が変わる（カード・ボタンは上に重ねてあるので、そこを押しても変わらない） */}
        <Pressable accessibilityRole="button" accessibilityLabel={t("色を変える（いまは {color}）", { color: t(palette.label) })} onPress={next} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        <View className="flex-row items-center justify-between px-[8px]" style={{ paddingTop: insets.top + 4 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("戻る")} hitSlop={10} onPress={goBack} className="h-[40px] w-[40px] items-center justify-center">
            <Icon name="close" size={24} color="#fff" />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={t("色：{color}（押すと変わる）", { color: t(palette.label) })} onPress={next} className="rounded-full px-[14px] py-[6px]" style={{ backgroundColor: "rgba(255,255,255,0.25)" }}>
            <Txt className="text-[13px] font-bold" style={{ color: "#fff" }}>
              {t(palette.label)}
            </Txt>
          </Pressable>
          <View className="w-[40px]" />
        </View>
        <View pointerEvents="box-none" style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 22, padding: 24, paddingBottom: insets.bottom + 24 }}>
          <View className="items-center rounded-[28px] bg-white px-[22px] pb-[20px] pt-[22px]" style={{ width: QR + 44 }}>
            <View>
              <QrCode value={meet ? meetLink(npub) : `nostr:${npub}`} size={QR} colors={palette.colors} hole />
              {/* 真ん中のアイコン（QR は誤り訂正を強くしてあるので、隠れても読める） */}
              <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
                <View className="rounded-full bg-white p-[4px]">
                  <Avatar pubkey={pubkey} size={Math.round(QR * 0.17)} />
                </View>
              </View>
            </View>
            <Txt round className="mt-[14px] text-center text-[20px]" style={{ color: palette.colors[1] }} numberOfLines={1}>
              {name}
            </Txt>
            {handle ? (
              <Txt className="text-center text-[12px]" style={{ color: "#8f899c" }} numberOfLines={1}>
                {handle}
              </Txt>
            ) : null}
            <Txt selectable className="mt-[4px] text-center text-[11px]" style={{ color: "#8f899c" }} numberOfLines={1} ellipsizeMode="middle">
              {npub}
            </Txt>
          </View>
          {mine ? (
            <View className="flex-row rounded-full p-[3px]" style={{ backgroundColor: "rgba(255,255,255,0.25)", width: QR + 44 }} accessibilityRole="tablist">
              {[
                { on: true, label: t("名刺を交換") },
                { on: false, label: t("ふつうの QR") },
              ].map((m) => {
                const selected = exchange === m.on;
                return (
                  <Pressable
                    key={m.label}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    aria-selected={selected}
                    accessibilityLabel={m.label}
                    onPress={() => {
                      feedback.tap();
                      setExchange(m.on);
                    }}
                    className="flex-1 items-center rounded-full py-[8px]"
                    style={{ backgroundColor: selected ? "#ffffff" : "transparent" }}
                  >
                    <Txt className="text-[13px] font-bold" style={{ color: selected ? palette.colors[1] : "#ffffff" }}>
                      {m.label}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {/* 名刺の交換は NFC のカード・シールでも（NFC のある iPhone・Android だけ。lib/nfc.ts） */}
          {meet ? <NfcCardActions npub={npub} width={QR + 44} /> : null}
          <View className="flex-row gap-[10px] self-stretch" style={{ maxWidth: QR + 44, alignSelf: "center", width: "100%" }}>
            <RoundAction icon="share" label={t("共有…")} onPress={() => shareText(`nostr:${npub}`)} />
            <RoundAction icon="copy" label={t("npub をコピー")} onPress={() => Clipboard.setStringAsync(npub).then(() => toast(t("npub をコピーしました")))} />
          </View>
          <Txt className="text-center text-[12px] leading-[18px]" style={{ color: "rgba(255,255,255,0.9)" }}>
            {meet
              ? t("会った人に、スマホのカメラで読んでもらう。Noroshi が開き、フォローと会った日を残せます。地を押すと色が変わります")
              : t("ほかの Nostr アプリのカメラ（QR 読み取り）で読むと、このプロフィールが開きます。地を押すと色が変わります")}
          </Txt>
        </View>
      </View>
    </ScreenFrame>
  );
}
