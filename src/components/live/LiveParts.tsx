// みんなで遊ぶ（まとまり live8）の画面で使う小さな部品：オフのときの案内・人の名前の行・公開の注意
import { playSettingsParams } from "@/lib/play/features";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";

/** 機能がオフのときの画面（リンクで開かれたとき）。中身は読み込まない */
export function LiveOff({ title }: { title: string }) {
  return (
    <EmptyState
      title={t("{name}はオフになっています", { name: title })}
      body={t("設定 →「遊び機能」でオンにすると、ここで使えます")}
      action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams(title) }) }}
    />
  );
}

/** アイコンと名前（押すとプロフィール） */
export function PersonLine({ pubkey, note, size = 22 }: { pubkey: string; note?: string; size?: number }) {
  const name = displayName(useProfileValue(pubkey), pubkey);
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${pubkey}`)} className="flex-row items-center gap-[6px]" hitSlop={4}>
      <Avatar pubkey={pubkey} size={size} />
      <Txt className="text-[13px] font-bold" numberOfLines={1} style={{ flexShrink: 1 }}>
        {name}
      </Txt>
      {note ? (
        <Txt tone="sub" className="text-[11.5px]">
          {note}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** 公開の一時イベントの注意（焚き火部屋・乾杯） */
export function PublicNotice({ text }: { text: string }) {
  return (
    <View className="flex-row items-start gap-[8px] rounded-[14px] border border-line bg-chip px-[12px] py-[10px]">
      <Icon name="globe" size={15} tone="hot" />
      <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
        {text}
      </Txt>
    </View>
  );
}
