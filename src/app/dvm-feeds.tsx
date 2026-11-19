// おすすめのフィード（NIP-90 の DVM）を選ぶ：DVM の一覧（kind 31990 で k=5300 のもの）から、ためしに見る・ホームに足す。
// お金の要る DVM は「お金が要ります」と出して、足せないようにする
import { Image } from "expo-image";
import { router } from "expo-router";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { addDvmFeed, allowDvmPreview, dvmFeedId, removeDvmFeed, useDvmChoices, useDvmDirectory, type DvmInfo } from "@/nostr/dvmFeeds";
import { t } from "@/i18n";

function Tag({ text, tone = "sub" }: { text: string; tone?: "sub" | "hot" | "accent" }) {
  return (
    <View className={`rounded-full px-[7px] py-[1px] ${tone === "hot" ? "bg-hot/15" : "bg-chip"}`}>
      <Txt tone={tone} className="text-[10.5px] font-bold">
        {text}
      </Txt>
    </View>
  );
}

function DvmRow({ info, added }: { info: DvmInfo; added: boolean }) {
  const toggle = () => {
    if (info.paid) {
      feedback.error();
      Alert.alert(t("この DVM はお金が要ります"), t("Noroshi では、お金の要るおすすめのフィードは使えません（払いません）。ほかのフィードを選んでください"));
      return;
    }
    feedback.pop(!added);
    if (added) {
      removeDvmFeed(info.pubkey);
      toast(t("「{name}」をホームから外しました", { name: info.name }));
    } else {
      addDvmFeed(info);
      usePrefs.getState().setLastFeed(dvmFeedId(info.pubkey));
      toast(t("「{name}」をホームに足しました", { name: info.name }));
    }
  };
  // 自分で選んだフィードだけ、ためしに見る画面が開いてすぐ頼む（dvmFeeds.ts の allowDvmPreview）
  const preview = () => {
    allowDvmPreview(info.pubkey);
    router.push(`/dvm-feed/${info.pubkey}`);
  };
  return (
    <View className="gap-[8px] rounded-[18px] border border-line bg-panel px-[12px] py-[11px]" style={{ opacity: info.paid ? 0.7 : 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("{name} をためしに見る", { name: info.name })}
        disabled={info.paid}
        onPress={preview}
        className="flex-row items-center gap-[10px]"
      >
        <View className="h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
          {info.picture ? <Image source={info.picture} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="compass" size={20} tone="accent" />}
        </View>
        <View className="flex-1 gap-[3px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {info.name}
          </Txt>
          <View className="flex-row flex-wrap gap-[4px]">
            {info.paid ? <Tag text={t("お金が要ります")} tone="hot" /> : <Tag text={t("無料")} tone="accent" />}
            {info.personalized ? <Tag text={t("あなたに合わせて選ぶ")} /> : null}
          </View>
        </View>
      </Pressable>
      {info.about ? (
        <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={3}>
          {info.about}
        </Txt>
      ) : null}
      <View className="flex-row gap-[8px]">
        {info.paid ? null : <Button size="sm" icon="eye" label={t("ためしに見る")} onPress={preview} />}
        <Button
          size="sm"
          icon={added ? "check" : "plus"}
          variant={added ? "outline" : info.paid ? "outline" : "primary"}
          label={info.paid ? t("使えません") : added ? t("ホームにある（外す）") : t("ホームに足す")}
          accessibilityLabel={info.paid ? t("{name} はお金が要るので使えません", { name: info.name }) : added ? t("{name} をホームから外す", { name: info.name }) : t("{name} をホームに足す", { name: info.name })}
          onPress={toggle}
        />
      </View>
    </View>
  );
}

export default function DvmFeedsScreen() {
  const { list, loading } = useDvmDirectory();
  const added = new Set(useDvmChoices((s) => s.list).map((c) => c.pubkey));
  return (
    <ScreenFrame>
      <Window title={t("おすすめのフィード")} onClose={goBack}>
        <FlatList
          data={list}
          keyExtractor={(i) => i.pubkey}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <Txt tone="sub" className="pb-[4px] text-[12.5px] leading-[19px]">
              {t("DVM（投稿を選んでくれる自動の相手、NIP-90）が選んだ「みんなのおすすめ」を、ホームのフィードに足せます。見るときに、あなたの鍵で署名した頼みを送ります。お金の要るものは使えません")}
            </Txt>
          }
          renderItem={({ item }) => <DvmRow info={item} added={added.has(item.pubkey)} />}
          ListEmptyComponent={loading ? <SkeletonRows count={3} /> : <EmptyState title={t("おすすめのフィードが見つかりません")} body={t("つながっているリレーに、DVM の知らせがありません")} />}
        />
      </Window>
    </ScreenFrame>
  );
}
