// ホームの上に出すフィードを足す・外す・並べ替える。「フォロー」はいつも先頭に出る
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import {
  aboutFeed,
  arrangeChips,
  BASE_FEEDS,
  effectiveHomeFeeds,
  feedLabel,
  parseTagInput,
  tagChips,
  TAG_FEED_PREFIX,
  useAvailableFeeds,
  type FeedChip,
} from "@/components/home/feedChips";
import { Icon } from "@/components/icons/Icon";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { DEFAULT_HOME_FEEDS, usePrefs } from "@/lib/prefs";
import { useFollowedTags, useJoinedCommunities } from "@/nostr/lists";
import { useDvmChips } from "@/nostr/dvmFeeds";
import { router } from "expo-router";

function Row({ chip, children }: { chip: FeedChip; children: React.ReactNode }) {
  const about = aboutFeed(chip.id);
  return (
    <View className="flex-row items-center gap-[10px] rounded-[16px] border border-line bg-panel px-[12px] py-[9px]">
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {feedLabel(chip)}
        </Txt>
        {about ? (
          <Txt tone="sub" className="text-[12px] leading-[17px]" numberOfLines={2}>
            {about}
          </Txt>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** ハッシュタグを打って、ホームのタブに足す */
function AddTagFeed({ ids, onAdd }: { ids: string[]; onAdd: (tag: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const r = parseTagInput(text, ids);
    if ("error" in r) {
      setError(r.error);
      return;
    }
    setError(null);
    setText("");
    onAdd(r.tag);
  };
  return (
    <View className="gap-[6px] rounded-[16px] border border-line bg-panel px-[12px] py-[10px]">
      <Txt className="text-[15px] font-bold">{t("ハッシュタグのタブ")}</Txt>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        {t("タグを入れると、そのタグの付いた投稿のタブがホームに増えます")}
      </Txt>
      <View className="flex-row items-center gap-[8px]">
        <View className="flex-1">
          <TextField
            value={text}
            onChangeText={(v) => {
              setText(v);
              if (error) setError(null);
            }}
            placeholder="#nostr"
            returnKeyType="done"
            maxLength={60}
            onSubmitEditing={submit}
            accessibilityLabel={t("足すハッシュタグ")}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("ハッシュタグのタブを足す")}
          onPress={submit}
          hitSlop={6}
          className="h-[36px] flex-row items-center gap-[4px] rounded-full bg-accent px-[14px]"
        >
          <Icon name="plus" size={14} tone="panel" weight={2.4} />
          <Txt tone="panel" className="text-[12.5px] font-bold">
            {t("足す")}
          </Txt>
        </Pressable>
      </View>
      {error ? (
        <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

export default function HomeFeedsScreen() {
  const seen = useAvailableFeeds((s) => s.chips);
  // ホームをまだ開いていなくても、いつものフィードと、フォローしたタグ・参加したコミュニティは並べる
  const tags = useFollowedTags().length > 0;
  const communities = useJoinedCommunities().length > 0;
  const own: FeedChip[] = [
    ...(tags ? [{ id: "tags", label: "タグ" }] : []), // i18n-ignore（feedLabel で訳す）
    ...(communities ? [{ id: "communities", label: "コミュニティ" }] : []), // i18n-ignore
  ];
  // 英語の画面で、はじめの並びのままなら「日本語」の代わりに「English」を出す（ホームと同じ）
  const shownIds = effectiveHomeFeeds(usePrefs((s) => s.homeFeeds));
  // ホームに足したおすすめのフィード（DVM）
  const dvmChips = useDvmChips();
  // 足したハッシュタグのタブは、外したら「足せるフィード」には戻さない（また打って足す）
  const available = [...BASE_FEEDS, ...own, ...tagChips(shownIds), ...dvmChips, ...seen.filter((c) => !c.id.startsWith(TAG_FEED_PREFIX))].filter(
    (c, i, all) => all.findIndex((x) => x.id === c.id) === i,
  );
  const setHomeFeeds = usePrefs((s) => s.setHomeFeeds);
  const shown = arrangeChips(available, shownIds);
  const ids = shown.filter((c) => c.id !== "follow").map((c) => c.id);
  const addable = available.filter((c) => c.id !== "follow" && !ids.includes(c.id));

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    feedback.tap();
    setHomeFeeds(next);
  };
  const remove = (id: string) => {
    feedback.tap();
    setHomeFeeds(ids.filter((x) => x !== id));
  };
  const add = (id: string) => {
    feedback.tap();
    setHomeFeeds([...ids, id]);
  };
  const addTag = (tag: string) => add(`${TAG_FEED_PREFIX}${tag}`);

  return (
    <ScreenFrame>
      <Window title={t("ホームのフィード")} onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
          <Txt tone="sub" className="pb-[2px] text-[12.5px] leading-[19px]">
            {t("ホームの上に出すフィードを選びます。使うものだけを足すと、切り替えがすっきりします")}
          </Txt>
          <Txt round className="pt-[4px] text-[14px]">
            {t("ホームに出している")}
          </Txt>
          {shown.map((c) => {
            const i = ids.indexOf(c.id);
            if (c.id === "follow")
              return (
                <Row key={c.id} chip={c}>
                  <Txt tone="sub" className="text-[11.5px]">
                    {t("いつも先頭")}
                  </Txt>
                </Row>
              );
            return (
              <Row key={c.id} chip={c}>
                <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を上へ", { name: feedLabel(c) })} disabled={i === 0} onPress={() => move(i, -1)} hitSlop={6} className="p-[6px]" style={{ opacity: i === 0 ? 0.3 : 1 }}>
                  <Icon name="arrow-up" size={17} tone="sub" />
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を下へ", { name: feedLabel(c) })} disabled={i === ids.length - 1} onPress={() => move(i, 1)} hitSlop={6} className="p-[6px]" style={{ opacity: i === ids.length - 1 ? 0.3 : 1 }}>
                  <View style={{ transform: [{ rotate: "180deg" }] }}>
                    <Icon name="arrow-up" size={17} tone="sub" />
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("{name} をホームから外す", { name: feedLabel(c) })}
                  onPress={() => remove(c.id)}
                  hitSlop={6}
                  className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip"
                >
                  <Icon name="close" size={15} tone="sub" />
                </Pressable>
              </Row>
            );
          })}
          {addable.length > 0 ? (
            <>
              <Txt round className="pt-[10px] text-[14px]">
                {t("足せるフィード")}
              </Txt>
              {addable.map((c) => (
                <Row key={c.id} chip={c}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("{name} をホームに足す", { name: feedLabel(c) })}
                    onPress={() => add(c.id)}
                    hitSlop={6}
                    className="h-[30px] flex-row items-center gap-[4px] rounded-full bg-accent px-[12px]"
                  >
                    <Icon name="plus" size={14} tone="panel" weight={2.4} />
                    <Txt tone="panel" className="text-[12.5px] font-bold">
                      {t("足す")}
                    </Txt>
                  </Pressable>
                </Row>
              ))}
            </>
          ) : null}
          <AddTagFeed ids={ids} onAdd={addTag} />
          <Txt tone="sub" className="pt-[6px] text-[12px] leading-[18px]">
            {t("ハッシュタグをフォローする・コミュニティに入る・人物リストを作ると、ここに足せるフィードが増えます")}
          </Txt>
          {/* おすすめのフィード（NIP-90 の DVM）をさがして足す */}
          <Button label={t("おすすめのフィードをさがす（DVM）")} icon="compass" onPress={() => router.push("/dvm-feeds")} />
          <Button label={t("はじめの形に戻す")} icon="repost" onPress={() => setHomeFeeds(DEFAULT_HOME_FEEDS)} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
