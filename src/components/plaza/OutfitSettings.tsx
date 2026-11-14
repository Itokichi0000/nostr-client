// 設定 →「広場」：広場での自分の服を選ぶ（ふだん・法被・浴衣・甚平・ねこ・たぬき）。
// 自分の画面の中だけのもので、ほかの人には伝わらない（ほかの人の服は、その人の公開鍵から決まる）
import { useMemo } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { Group, Note } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { useTheme } from "@/theme/ThemeProvider";
import { footLayers, lookOf, SPRITE_H, SPRITE_W, spriteLayers } from "./pixelArt";
import { PLAZA_OUTFITS, type PlazaOutfit } from "./plazaSeason";
import { t } from "@/i18n";

const DOT = 3;

/** 服を着た自分の小さな絵（広場と同じドット絵） */
function OutfitSprite({ pubkey, outfit }: { pubkey: string; outfit: PlazaOutfit }) {
  const look = useMemo(() => lookOf(pubkey, outfit), [pubkey, outfit]);
  const body = useMemo(() => spriteLayers(look), [look]);
  const foot = useMemo(() => footLayers(look), [look]);
  return (
    <View style={{ alignItems: "center" }}>
      <Svg width={SPRITE_W * DOT} height={(SPRITE_H - 1) * DOT} viewBox={`0 0 ${SPRITE_W} ${SPRITE_H - 1}`}>
        {body.map((l) => (
          <Path key={l.color} d={l.d} fill={l.color} />
        ))}
      </Svg>
      <View style={{ flexDirection: "row", gap: 6, marginTop: -3 }}>
        {[0, 1].map((k) => (
          <Svg key={k} width={3 * DOT} height={3 * DOT} viewBox="0 0 3 3">
            {foot.map((l) => (
              <Path key={l.color} d={l.d} fill={l.color} />
            ))}
          </Svg>
        ))}
      </View>
    </View>
  );
}

export function PlazaSettingsGroup() {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const outfit = usePrefs((s) => s.plazaOutfit);
  const setOutfit = usePrefs((s) => s.setPlazaOutfit);
  // ログインしていないときは、見本の顔で
  const pubkey = me ?? "0".repeat(64);
  return (
    <Group title={t("広場")} icon="users">
      <Txt className="text-[14px] font-bold">{t("広場の服")}</Txt>
      <View className="flex-row flex-wrap gap-[8px]">
        {PLAZA_OUTFITS.map((o) => {
          const on = o.id === outfit;
          return (
            <Pressable
              key={o.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, checked: on }}
              aria-checked={on}
              accessibilityLabel={t("広場の服：{name}", { name: t(o.label) })}
              onPress={() => {
                if (!on) feedback.tap();
                setOutfit(o.id);
              }}
              className={`w-[92px] items-center gap-[4px] rounded-[14px] py-[8px] ${on ? "bg-soft" : "bg-chip"}`}
              style={{ borderWidth: 2, borderColor: on ? colors.accent : "transparent" }}
            >
              <OutfitSprite pubkey={pubkey} outfit={o.id} />
              <Txt tone={on ? "fg" : "sub"} className="text-center text-[11px] font-bold" numberOfLines={2}>
                {t(o.label)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <Note>{t("広場での自分の服です。自分の画面の中だけで、ほかの人には伝わりません。ほかの人の服は、その人ごとに決まっています（夏祭りのあいだは浴衣・甚平の人が多くなります）。")}</Note>
    </Group>
  );
}
