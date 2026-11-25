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
import { RowPress } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { Block, Card, Footnote, RowLine } from "@/components/settings/parts";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { animateNextLayout } from "@/lib/layoutMotion";
import { goBack } from "@/lib/nav";
import { DEFAULT_HOME_FEEDS, usePrefs } from "@/lib/prefs";
import { useFollowedTags, useJoinedCommunities } from "@/nostr/lists";
import { useDvmChips } from "@/nostr/dvmFeeds";
import { router } from "expo-router";

/** カードの中の 1 行：左に名前と説明、右に操作（設定の行と同じ形） */
function Row({ chip, children }: { chip: FeedChip; children: React.ReactNode }) {
  const about = aboutFeed(chip.id);
  return (
    <View className="min-h-[52px] flex-row items-center gap-[6px] px-[16px] py-[10px]">
      <RowLine />
      <View className="flex-1 gap-[1px] pr-[4px]" style={{ minWidth: 0 }}>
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

/** 行の右の丸いボタン（上へ・下へ・外す。同じ大きさにそろえる） */
const ROUND = "h-[34px] w-[34px] items-center justify-center rounded-full bg-chip";

/** 「＋ 足す」の札 */
function AddButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} className="h-[34px] flex-row items-center gap-[4px] rounded-full bg-accent px-[12px]">
      <Icon name="plus" size={14} tone="panel" weight={2.4} />
      <Txt tone="panel" className="text-[12.5px] font-bold">
        {t("足す")}
      </Txt>
    </Pressable>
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
    <Card title={t("ハッシュタグのタブ")} footer={t("タグを入れると、そのタグの付いた投稿のタブがホームに増えます")}>
      <Block>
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
      </Block>
    </Card>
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

  // ほかの言葉（中文・Español など）は数が多いので、はじめはたたむ
  const langs = addable.filter((c) => c.id.startsWith("lang:"));
  const others = addable.filter((c) => !c.id.startsWith("lang:"));
  const [langsOpen, setLangsOpen] = useState(false);
  // いまの並びが、はじめの形と同じか（同じなら「はじめの形に戻す」は押せない）
  const defaults = effectiveHomeFeeds(DEFAULT_HOME_FEEDS).filter((id) => id !== "follow");
  const untouched = ids.length === defaults.length && ids.every((id, i) => id === defaults[i]);

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    feedback.tap();
    animateNextLayout();
    setHomeFeeds(next);
  };
  // 外す・戻すは「元に戻す」つきの知らせを出す（足したハッシュタグのタブは、外すと足せるフィードに戻らないため）
  const undo = (prev: string[]) => ({
    label: t("元に戻す"),
    onPress: () => {
      animateNextLayout();
      setHomeFeeds(prev);
    },
  });
  const remove = (chip: FeedChip) => {
    // 「元に戻す」は外したタブだけを元の場所へ戻す（そのあとに足した・外したものは消さない）。
    // 戻す先は、そのときの保存してある並び（英語の画面の読みかえを書き込まない）
    const after = ids[ids.indexOf(chip.id) - 1] ?? "follow";
    feedback.tap();
    animateNextLayout();
    setHomeFeeds(ids.filter((x) => x !== chip.id));
    toast(t("{name} をホームから外しました", { name: feedLabel(chip) }), "ok", {
      action: {
        label: t("元に戻す"),
        onPress: () => {
          const cur = usePrefs.getState().homeFeeds;
          if (cur.includes(chip.id)) return;
          const at = cur.indexOf(after);
          const next = [...cur];
          next.splice(at < 0 ? next.length : at + 1, 0, chip.id);
          animateNextLayout();
          setHomeFeeds(next);
        },
      },
    });
  };
  const add = (id: string, name: string) => {
    feedback.tap();
    animateNextLayout();
    setHomeFeeds([...ids, id]);
    toast(t("{name} をホームに足しました", { name }));
  };
  const addTag = (tag: string) => add(`${TAG_FEED_PREFIX}${tag}`, `#${tag}`);
  const reset = () => {
    // 保存してある並びをそのまま覚えておく（足したタグのタブも、元に戻せるように）
    const prev = usePrefs.getState().homeFeeds;
    feedback.tap();
    animateNextLayout();
    setHomeFeeds(DEFAULT_HOME_FEEDS);
    toast(t("フィードと並び順を、はじめの形に戻しました"), "ok", { action: undo(prev), ms: 6000 });
  };

  return (
    <ScreenFrame tone="page">
      <Window title={t("ホームのフィード")} onClose={goBack}>
        <ScrollView className="bg-page" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingTop: 12, paddingBottom: 32 }}>
          <View className="px-[28px] pb-[16px]">
            <Footnote>{t("ホームの上に出すフィードを選びます。使うものだけを足すと、切り替えがすっきりします。変更はすぐ保存されます")}</Footnote>
          </View>
          <Card title={t("ホームに出している")}>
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
              const top = i === 0;
              const bottom = i === ids.length - 1;
              return (
                <Row key={c.id} chip={c}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を上へ", { name: feedLabel(c) })} accessibilityState={{ disabled: top }} disabled={top} onPress={() => move(i, -1)} hitSlop={4} className={ROUND} style={{ opacity: top ? 0.35 : 1 }}>
                    <Icon name="arrow-up" size={16} tone="fg" />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を下へ", { name: feedLabel(c) })} accessibilityState={{ disabled: bottom }} disabled={bottom} onPress={() => move(i, 1)} hitSlop={4} className={ROUND} style={{ opacity: bottom ? 0.35 : 1 }}>
                    <View style={{ transform: [{ rotate: "180deg" }] }}>
                      <Icon name="arrow-up" size={16} tone="fg" />
                    </View>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={t("{name} をホームから外す", { name: feedLabel(c) })} onPress={() => remove(c)} hitSlop={4} className={ROUND}>
                    <Icon name="close" size={15} tone="sub" />
                  </Pressable>
                </Row>
              );
            })}
          </Card>
          {others.length > 0 ? (
            <Card title={t("足せるフィード")}>
              {others.map((c) => (
                <Row key={c.id} chip={c}>
                  <AddButton label={t("{name} をホームに足す", { name: feedLabel(c) })} onPress={() => add(c.id, feedLabel(c))} />
                </Row>
              ))}
            </Card>
          ) : null}
          <AddTagFeed ids={ids} onAdd={addTag} />
          {/* おすすめのフィード（NIP-90 の DVM）をさがして足す */}
          <View className="mx-[16px] mb-[22px]">
            <Button label={t("おすすめのフィードをさがす（DVM）")} icon="compass" onPress={() => router.push("/dvm-feeds")} style={{ alignSelf: "stretch" }} />
          </View>
          {langs.length > 0 ? (
            <Card>
              <RowPress
                accessibilityRole="button"
                accessibilityLabel={t("ほかの言葉のフィード（{n}）", { n: langs.length })}
                accessibilityState={{ expanded: langsOpen }}
                aria-expanded={langsOpen}
                onPress={() => {
                  feedback.tap();
                  animateNextLayout();
                  setLangsOpen((v) => !v);
                }}
                className="min-h-[52px] flex-row items-center gap-[8px] px-[16px] py-[10px]"
              >
                <View className="flex-1" style={{ minWidth: 0 }}>
                  <Txt className="text-[15px] font-bold" numberOfLines={1}>
                    {t("ほかの言葉のフィード（{n}）", { n: langs.length })}
                  </Txt>
                </View>
                <View style={{ transform: [{ rotate: langsOpen ? "180deg" : "0deg" }] }}>
                  <Icon name="chevron-down" size={18} tone="sub" />
                </View>
              </RowPress>
              {langsOpen
                ? langs.map((c) => (
                    <Row key={c.id} chip={c}>
                      <AddButton label={t("{name} をホームに足す", { name: feedLabel(c) })} onPress={() => add(c.id, feedLabel(c))} />
                    </Row>
                  ))
                : null}
            </Card>
          ) : null}
          <View className="gap-[14px] px-[16px]">
            <View className="px-[12px]">
              <Footnote>{t("ハッシュタグをフォローする・コミュニティに入る・人物リストを作ると、ここに足せるフィードが増えます")}</Footnote>
            </View>
            <Button label={t("はじめの形に戻す")} size="sm" disabled={untouched} onPress={reset} style={{ alignSelf: "center" }} />
          </View>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
