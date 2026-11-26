// プロフィールの名刺の下の、ハイライトの列：丸い表紙と名前を横に並べる（自分なら先頭に「＋ 新しく」）。
// 押すと、Kemuri を見る画面と同じ見た目で順に見る（app/highlight/[naddr].tsx）。自分のまとまりは長押しで「先頭に移す・編集する・消す」。
// 表紙はまとまりの色の輪（noroshi-color）と件数の札。人のまとまりで、3 日以内に書き換えられてこの端末でまだ開いていないものには「NEW」
// まとまりの読み込みは nostr/storyHighlights.ts（開いたときに 1 回・10 分おぼえる）
import { router } from "expo-router";
import { memo } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { MOTION, SquishView, useSquish } from "@/components/motion";
import { runAction } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { HighlightCover } from "@/components/story/HighlightCover";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { useMinuteNow } from "@/lib/clock";
import { feedback } from "@/lib/feedback";
import { cleanName } from "@/lib/format";
import { safeNaddr } from "@/lib/nip19Safe";
import { useAccount, useCanSign } from "@/nostr/account";
import { deleteHighlight, moveHighlightToFront, useHighlightSeen, useHighlightSets, type LoadedSet } from "@/nostr/storyHighlights";
import { fallbackHighlightColor, HIGHLIGHT_SET_KIND, isHighlightNew, MAX_HIGHLIGHT_SETS } from "@/nostr/storyHighlightTags";
import { useTheme } from "@/theme/ThemeProvider";

const SIZE = 66;
const ITEM_W = 78;

/** まとまりの名前（前の版の名前のないものは「ハイライト」） */
export const highlightTitle = (s: Pick<LoadedSet, "title">) => (s.title ? cleanName(s.title) : t("ハイライト"));

/** まとまりの色（決まっていなければ d から決めた色） */
export const highlightColorOf = (s: Pick<LoadedSet, "color" | "d">) => s.color ?? fallbackHighlightColor(s.d);

/** まとまりを見る画面へ */
export function openHighlight(owner: string, d: string, start?: string) {
  const naddr = safeNaddr(HIGHLIGHT_SET_KIND, owner, d);
  if (!naddr) return;
  router.push(start ? { pathname: "/highlight/[naddr]", params: { naddr, start } } : { pathname: "/highlight/[naddr]", params: { naddr } });
}

/** 自分のまとまりの「先頭に移す・編集する・消す」（first：もう先頭にあるときは「先頭に移す」を出さない） */
export function openHighlightMenu(set: LoadedSet, opts?: { first?: boolean }) {
  const title = highlightTitle(set);
  openSheet({
    title,
    items: [
      ...(opts?.first === false
        ? [{ label: t("先頭に移す"), icon: "arrow-up" as const, hint: t("プロフィールの並びのいちばん前に置きます"), onPress: () => runAction(() => moveHighlightToFront(set.d), t("先頭に移しました")) }]
        : []),
      { label: t("ハイライトを編集"), icon: "edit", hint: t("名前・表紙・中身を変えます"), onPress: () => router.push({ pathname: "/highlight-edit", params: { d: set.d } }) },
      {
        label: t("ハイライトを消す"),
        icon: "trash",
        tone: "hot",
        onPress: () =>
          Alert.alert(t("「{title}」を消しますか？", { title }), t("プロフィールの並びから消えます（上げ直した投稿は残ります）"), [
            { text: t("やめる"), style: "cancel" },
            { text: t("消す"), style: "destructive", onPress: () => runAction(() => deleteHighlight(set.d), t("ハイライトを消しました")) },
          ]),
      },
    ],
  });
}

const Item = memo(function Item({ set, owner, isMe, first, fresh }: { set: LoadedSet; owner: string; isMe: boolean; first: boolean; fresh: boolean }) {
  const squish = useSquish(MOTION.pressIcon);
  const title = highlightTitle(set);
  const label = t("ハイライト：{title}（{n} 件）", { title, n: set.ids.length });
  return (
    <Pressable
      testID="story-highlight"
      accessibilityRole="button"
      accessibilityLabel={fresh ? `${label} ${t("新しく更新されました")}` : label}
      onPress={() => {
        feedback.tap();
        openHighlight(owner, set.d);
      }}
      onLongPress={isMe ? () => openHighlightMenu(set, { first }) : undefined}
      delayLongPress={450}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      unstable_pressDelay={60}
      className="items-center gap-[5px]"
      style={{ width: ITEM_W }}
    >
      <SquishView style={squish.style}>
        <HighlightCover owner={owner} image={set.image} firstId={set.ids[0]} title={title} size={SIZE} color={highlightColorOf(set)} emoji={set.emoji} count={set.ids.length} fresh={fresh} />
      </SquishView>
      <Txt className="text-center text-[11.5px]" numberOfLines={1} style={{ width: ITEM_W - 6 }}>
        {title}
      </Txt>
    </Pressable>
  );
});

function NewItem() {
  const { colors } = useTheme();
  const squish = useSquish(MOTION.pressIcon);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("新しいハイライトを作る")}
      onPress={() => {
        feedback.tap();
        router.push({ pathname: "/highlight-edit", params: { new: "1" } });
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      unstable_pressDelay={60}
      className="items-center gap-[5px]"
      style={{ width: ITEM_W }}
    >
      <SquishView style={squish.style}>
        <View style={{ width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: 1.5, borderColor: colors.line, alignItems: "center", justifyContent: "center" }}>
          <Icon name="plus" size={26} tone="fg" weight={2.2} />
        </View>
      </SquishView>
      <Txt className="text-center text-[11.5px]" numberOfLines={1} style={{ width: ITEM_W - 6 }}>
        {t("新しく")}
      </Txt>
    </Pressable>
  );
}

/** 名刺の下のハイライトの列（なければ何も出さない。自分は「＋ 新しく」だけでも出す） */
export function ProfileHighlights({ pubkey, isMe }: { pubkey: string; isMe: boolean }) {
  const sets = useHighlightSets(pubkey);
  const canSign = useCanSign();
  const viewer = useAccount((s) => s.pubkey);
  // 「NEW」は人のまとまりだけ（自分のものは自分で書き換えたもの）
  const seen = useHighlightSeen(isMe ? null : viewer);
  const nowSec = useMinuteNow();
  const canMake = isMe && canSign && (sets?.length ?? 0) < MAX_HIGHLIGHT_SETS;
  if (!sets && !canMake) return null;
  if (sets && sets.length === 0 && !canMake) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      scrollsToTop={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 4, paddingHorizontal: 8, paddingTop: 12 }}
      accessibilityLabel={t("ハイライト")}
    >
      {canMake ? <NewItem /> : null}
      {(sets ?? []).map((s, i) => (
        <Item key={s.d} set={s} owner={pubkey} isMe={isMe} first={i === 0} fresh={!!seen && isHighlightNew(s.createdAt, seen[`${pubkey}:${s.d}`], nowSec)} />
      ))}
    </ScrollView>
  );
}
