// 絵文字図鑑（遊び機能 emojiDex）：見かけたカスタム絵文字（NIP-30）を集めた一覧。押すと自分のスタンプ（kind 10030）に足せる。
// 集めるのは lib/play/emojiDexStore.ts（署名を確かめた投稿・リアクションのついでに、端末にだけ覚える）
import { Image } from "expo-image";
import { useEffect, useMemo } from "react";
import { FlatList, Pressable, useWindowDimensions, View } from "react-native";

import { PlayOff } from "@/components/collect/PlayOff";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { toast } from "@/components/overlay/Toast";
import { explainReadonly } from "@/components/note/noteMenu";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { formatNumber } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { DEX_MAX, type DexEntry } from "@/lib/play/collectMath";
import { loadEmojiDex, useEmojiDex } from "@/lib/play/emojiDexStore";
import { usePlay } from "@/lib/play/flags";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useCanSign } from "@/nostr/account";
import { addEmojiToMyList } from "@/nostr/emojiPacks";

async function addToMine(e: DexEntry) {
  feedback.pop();
  try {
    const r = await addEmojiToMyList({ shortcode: e.code, url: e.url });
    toast(r.already ? t(":{code}: はもう入っています", { code: r.shortcode }) : r.shortcode === e.code ? t(":{code}: を自分のスタンプに足しました", { code: r.shortcode }) : t(":{code}: という名前で足しました（同じ名前があったため）", { code: r.shortcode }));
  } catch (err) {
    feedback.error();
    toast(err instanceof Error ? err.message : String(err), "error");
  }
}

export default function EmojiDexScreen() {
  const on = usePlay("emojiDex");
  useEffect(() => {
    if (on) loadEmojiDex();
  }, [on]);
  const entries = useEmojiDex((s) => s.entries);
  const canSign = useCanSign();
  const { width } = useWindowDimensions();
  const cols = Math.max(3, Math.min(8, Math.floor((Math.min(width, 720) - 28) / 92)));
  // 新しく集めたものを上に
  const sorted = useMemo(() => [...entries].reverse(), [entries]);
  const pick = (e: DexEntry) => {
    if (!canSign) return explainReadonly();
    Alert.alert(t(":{code}: を自分のスタンプに足しますか？", { code: e.code }), t("自分の絵文字の一覧（公開のリスト）に足します"), [
      { text: t("やめる"), style: "cancel" },
      { text: t("足す"), onPress: () => void addToMine(e) },
    ]);
  };
  return (
    <ScreenFrame>
      <Window title={t("絵文字図鑑")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("絵文字図鑑")} />
        ) : (
          <FlatList
            key={cols}
            data={sorted}
            numColumns={cols}
            keyExtractor={(e) => e.url}
            maxToRenderPerBatch={RECYCLE_POOL * 2}
            contentContainerStyle={{ padding: 14, gap: 8, maxWidth: 720, width: "100%", alignSelf: "center", flexGrow: 1 }}
            columnWrapperStyle={{ gap: 8 }}
            ListHeaderComponent={
              <View className="gap-[4px] pb-[6px]">
                <Txt round testID="emoji-dex-count" className="text-[22px] font-bold">
                  {t("{n} 個 集めました", { n: formatNumber(entries.length) })}
                </Txt>
                <Txt tone="sub" className="text-[12.5px] leading-[18px]">
                  {t("タイムラインやリアクションで見かけたカスタム絵文字を、この端末に集めています（{max} 個まで）。押すと自分のスタンプに足せます", { max: DEX_MAX })}
                </Txt>
              </View>
            }
            ListEmptyComponent={<EmptyState title={t("まだ 1 つも集めていません")} body={t("カスタム絵文字の付いた投稿やリアクションを見ると、ここに集まります")} />}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(":{code}: を自分のスタンプに足す", { code: item.code })}
                onPress={() => pick(item)}
                className="flex-1 items-center gap-[4px] rounded-[16px] border border-line bg-panel px-[4px] py-[10px]"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, maxWidth: 110 })}
              >
                <Image source={item.url} style={{ width: 40, height: 40 }} contentFit="contain" transition={0} accessibilityIgnoresInvertColors />
                <Txt tone="sub" className="text-[10.5px]" numberOfLines={1}>
                  :{item.code}:
                </Txt>
              </Pressable>
            )}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}
