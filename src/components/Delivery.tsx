import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { signerAppName } from "@/lib/deviceWords";
import type { SignerMode } from "@/nostr/account";
import type { Delivery } from "@/nostr/actions";
import { useTheme } from "@/theme/ThemeProvider";
import { Icon } from "./icons/Icon";
import { Txt } from "./Txt";
import { t } from "@/i18n";

type State = "ok" | "sending" | "failed";

/** 1 つのリレーの丘。届いたら火が灯ってけむりが上がる */
function Hill({ url, state }: { url: string; state: State }) {
  const { colors } = useTheme();
  const host = url.replace(/^wss?:\/\//, "").replace(/\/$/, "");
  const hill = state === "ok" ? "#4e2a68" : state === "sending" ? "#8a6aa0" : colors.line;
  return (
    <View className="w-[25%] items-center gap-[3px]">
      <Svg width={64} height={54} viewBox="0 0 80 66">
        {state === "ok" ? (
          <>
            <Circle cx={43} cy={10} r={7} fill="#c9b8ef" opacity={0.45} />
            <Circle cx={37} cy={22} r={5} fill="#c9b8ef" opacity={0.7} />
          </>
        ) : null}
        <Path d="M0 66 Q40 18 80 66Z" fill={hill} />
        {state === "failed" ? (
          <Path d="M34 44l12 -8M34 36l12 8" stroke={colors.sub} strokeWidth={3} strokeLinecap="round" />
        ) : (
          <>
            <Path d="M40 28C47 36 47 42 40 45C33 42 33 36 40 28Z" fill="#ff8a3d" opacity={state === "ok" ? 1 : 0.5} />
            <Path d="M40 37C43 40 43 43 40 44C37 43 37 40 40 37Z" fill="#ffd166" />
          </>
        )}
      </Svg>
      <Txt className="text-[11px] font-bold" numberOfLines={1}>
        {host}
      </Txt>
      <Txt className="text-[10.5px]" style={{ color: state === "ok" ? "#3fb27f" : state === "sending" ? colors.accent : colors.sub }}>
        {state === "ok" ? t("✓ 届いた") : state === "sending" ? t("送っています") : t("届かなかった")}
      </Txt>
    </View>
  );
}

/** 投稿をリレーへ送るようす（のろしを上げる）。リレーごとに丘の火が灯る */
/** 署名を待っているあいだに出す、次にすること（ログイン方式ごと） */
function waitHint(mode: SignerMode): string {
  if (mode === "extension") return t("ブラウザ拡張の画面が出ていたら「許可」を押してください");
  if (mode === "remote") return t("署名アプリ（{app} など）で承認してください", { app: signerAppName });
  return "";
}

export function DeliveryView({ delivery, done, waitingFor }: { delivery: Delivery; done: boolean; waitingFor?: SignerMode }) {
  const total = delivery.targets.length;
  const ok = delivery.ok.length;
  const stateOf = (url: string): State =>
    delivery.ok.includes(url) ? "ok" : delivery.failed.includes(url) || done ? "failed" : "sending";
  return (
    <View className="gap-[10px] px-[16px] pb-[14px] pt-[14px]">
      <View className="flex-row items-center gap-[8px]">
        <Icon name="flame" size={18} tone="accent" />
        <Txt round className="flex-1 text-[15px]">
          {done ? (ok > 0 ? t("のろしが上がりました") : t("どのリレーにも届きませんでした")) : total === 0 ? t("署名しています…") : t("のろしを上げています…")}
        </Txt>
        {total > 0 ? (
          <Txt tone="sub" className="text-[12.5px]">
            {t("{ok} / {total} のリレーに届いた", { ok, total })}
          </Txt>
        ) : null}
      </View>
      {total === 0 && !done ? (
        // 署名を待っているあいだは、空のバーの代わりに、次にすることを出す
        waitingFor && waitHint(waitingFor) ? (
          <View className="flex-row items-center gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="key" size={15} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[18px]">{waitHint(waitingFor)}</Txt>
          </View>
        ) : null
      ) : (
        <View className="h-[6px] overflow-hidden rounded-full bg-chip">
          <View className="h-full rounded-full bg-accent" style={{ width: `${total ? (ok / total) * 100 : 0}%` }} />
        </View>
      )}
      <View className="flex-row flex-wrap">
        {delivery.targets.slice(0, 8).map((url) => (
          <Hill key={url} url={url} state={stateOf(url)} />
        ))}
      </View>
      {total > 8 ? (
        <Txt tone="sub" className="text-[11.5px]">
          {t("ほか {n} 個のリレー", { n: total - 8 })}
        </Txt>
      ) : null}
    </View>
  );
}
