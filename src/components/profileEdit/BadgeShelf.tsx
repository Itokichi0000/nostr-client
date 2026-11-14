// プロフィールの編集の「バッジ」：もらったバッジのうち、プロフィールに飾るものと並びを選ぶ（保存はプロフィールと一緒に）。
// 新しくもらったものには NEW。自分でバッジを作って贈るのは /badges
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { BadgeArt, openBadgeInfo } from "@/components/ProfileBadges";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { MAX_SHOWN_BADGES as MAX_SHOWN, type Received } from "@/nostr/badges";
import { t } from "@/i18n";

function Small({ icon, label, onPress, disabled, flip }: { icon: "arrow-up" | "close"; label: string; onPress: () => void; disabled?: boolean; flip?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={4}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
      style={{ opacity: disabled ? 0.35 : 1, transform: flip ? [{ rotate: "180deg" }] : undefined }}
    >
      <Icon name={icon} size={14} tone="sub" weight={2.6} />
    </Pressable>
  );
}

export function BadgeShelf({
  received,
  loading,
  shown,
  onChange,
  seenAt,
}: {
  received: Received[];
  loading: boolean;
  /** 飾っているバッジの座標（並びの順） */
  shown: string[];
  onChange: (next: string[]) => void;
  /** この時刻より新しくもらったものは NEW */
  seenAt: number;
}) {
  const byCoord = new Map(received.map((r) => [r.badge.coord, r]));
  const showing = shown.map((c) => byCoord.get(c)).filter((r): r is Received => !!r);
  const rest = received.filter((r) => !shown.includes(r.badge.coord));
  const move = (coord: string, d: -1 | 1) => {
    const i = shown.indexOf(coord);
    const j = i + d;
    if (i < 0 || j < 0 || j >= shown.length) return;
    const next = [...shown];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <View className="gap-[12px]">
      {loading ? (
        <Txt tone="sub" className="text-[12.5px]">
          {t("もらったバッジを読み込み中…")}
        </Txt>
      ) : received.length === 0 ? (
        <Txt tone="sub" className="text-[12.5px] leading-[19px]">
          {t("まだバッジをもらっていません。イベントやお店、友だちからバッジ（NIP-58）を贈られると、ここで飾れます")}
        </Txt>
      ) : (
        <>
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("飾っているもの（{n}）：プロフィールの自己紹介の下に、この順で並びます", { n: showing.length })}
          </Txt>
          {showing.length === 0 ? (
            <View className="items-center rounded-[14px] border-line py-[14px]" style={{ borderWidth: 1.5, borderStyle: "dashed" }}>
              <Txt tone="sub" className="text-[12.5px]">
                {t("下の「飾る」で選べます")}
              </Txt>
            </View>
          ) : (
            showing.map((r, i) => (
              <View key={r.badge.coord} className="flex-row items-center gap-[10px]">
                <Pressable accessibilityRole="button" accessibilityLabel={t("バッジ：{name}", { name: r.badge.name })} onPress={() => openBadgeInfo(r.badge)}>
                  <BadgeArt badge={r.badge} size={44} />
                </Pressable>
                <Txt className="flex-1 text-[14px] font-bold" numberOfLines={1}>
                  {r.badge.name}
                </Txt>
                <Small icon="arrow-up" label={t("{name} を上へ", { name: r.badge.name })} disabled={i === 0} onPress={() => move(r.badge.coord, -1)} />
                <Small icon="arrow-up" flip label={t("{name} を下へ", { name: r.badge.name })} disabled={i === showing.length - 1} onPress={() => move(r.badge.coord, 1)} />
                <Small icon="close" label={t("{name} を外す", { name: r.badge.name })} onPress={() => onChange(shown.filter((c) => c !== r.badge.coord))} />
              </View>
            ))
          )}
          {rest.length > 0 ? (
            <>
              <Txt tone="sub" className="pt-[4px] text-[12px]">
                {t("もらったバッジ（{n}）", { n: rest.length })}
              </Txt>
              <View className="flex-row flex-wrap gap-[10px]">
                {rest.map((r) => {
                  const isNew = (r.award.created_at ?? 0) > seenAt;
                  return (
                    <View key={r.badge.coord} className="items-center gap-[4px]" style={{ width: 76 }}>
                      <Pressable accessibilityRole="button" accessibilityLabel={t("バッジ：{name}", { name: r.badge.name }) + (isNew ? t("（新しい）") : "")} onPress={() => openBadgeInfo(r.badge)}>
                        <BadgeArt badge={r.badge} size={52} />
                        {isNew ? (
                          <View className="absolute right-[-6px] top-[-6px] rounded-full bg-hot px-[5px] py-[1px]">
                            <Txt tone="panel" className="text-[9.5px] font-bold">
                              NEW
                            </Txt>
                          </View>
                        ) : null}
                      </Pressable>
                      <Txt className="text-center text-[11px]" numberOfLines={1} style={{ width: 76 }}>
                        {r.badge.name}
                      </Txt>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("{name} を飾る", { name: r.badge.name })}
                        disabled={shown.length >= MAX_SHOWN}
                        onPress={() => {
                          feedback.tap();
                          onChange([...shown, r.badge.coord]);
                        }}
                        hitSlop={8}
                        className="flex-row items-center gap-[3px] rounded-full bg-soft px-[9px] py-[3px]"
                      >
                        <Icon name="plus" size={11} tone="accent" weight={2.8} />
                        <Txt tone="accent" className="text-[11.5px] font-bold">
                          {t("飾る")}
                        </Txt>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            </>
          ) : null}
        </>
      )}
      <Pressable accessibilityRole="link" accessibilityLabel={t("バッジを作って贈る")} onPress={() => router.push("/badges")} className="flex-row items-center gap-[6px] self-start py-[2px]">
        <Icon name="award" size={14} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          {t("バッジを作って贈る")} →
        </Txt>
      </Pressable>
    </View>
  );
}
