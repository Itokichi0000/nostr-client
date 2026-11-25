// けむりの記録：自分が上げたけむり（消えたものも）を、この端末で見返す。見た人・見せた人、もう一度上げる、記録から消す。
// 下には、けむりをミュートした人（解除できる）と、「見たことを知らせる」の切り替え
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { BackHandler, FlatList, Pressable, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { openPeopleSheet } from "@/components/story/PeopleSheet";
import { HighlightButton } from "@/components/story/HighlightButton";
import { StoryBody } from "@/components/story/StoryBody";
import { SwitchFace } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useOverlayOpen } from "@/lib/overlay";
import { usePrefs } from "@/lib/prefs";
import { useCanSign } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { removeFromArchive, repostStory, setStoryMuted, useStories, useStoryViewers, type Story } from "@/nostr/stories";
import { getLang, t } from "@/i18n";

const nowSec = () => Math.floor(Date.now() / 1000);

function dateLabel(at: number): string {
  const d = new Date(at * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function audienceLabel(s: Story): string {
  return s.audience === "chosen" ? t("選んだ人だけ（{n} 人）", { n: s.to?.length ?? 0 }) : s.close ? t("親しい友達だけ") : t("みんな");
}

function Tile({ story, width, onPress }: { story: Story; width: number; onPress: () => void }) {
  const viewers = useStoryViewers(story.id);
  const live = story.expires > nowSec();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{date} の Kemuri", { date: dateLabel(story.createdAt) }) + (story.text ? t("：{text}", { text: story.text }) : "") + (live ? t("（いま出ている）") : "")}
      onPress={onPress}
      className="overflow-hidden rounded-[14px] bg-black"
      // 高さは数で渡す（aspectRatio は Web の一覧の中で効かず、つぶれた）
      style={{ width, height: Math.round((width * 16) / 9) }}
    >
      <StoryBody story={story} compact />
      <View pointerEvents="none" className="absolute left-[6px] top-[6px] rounded-full px-[7px] py-[2px]" style={{ backgroundColor: "rgba(0,0,0,0.5)" }}>
        <Txt maxFontSizeMultiplier={1} className="text-[10.5px] font-bold" style={{ color: "#fff" }}>
          {dateLabel(story.createdAt)}
        </Txt>
      </View>
      {live ? (
        <View pointerEvents="none" className="absolute right-[6px] top-[6px] rounded-full bg-accent px-[7px] py-[2px]">
          <Txt maxFontSizeMultiplier={1} tone="panel" className="text-[10px] font-bold">
            {t("いま")}
          </Txt>
        </View>
      ) : null}
      <View pointerEvents="none" className="absolute bottom-[6px] left-[6px] right-[6px] flex-row items-center gap-[4px]">
        {story.close ? <Icon name={story.audience === "chosen" ? "user-plus" : "heart"} size={11} color="#fff" /> : null}
        <View className="flex-1" />
        <Icon name="eye" size={11} color="#fff" />
        <Txt maxFontSizeMultiplier={1} className="text-[10.5px] font-bold" style={{ color: "#fff" }}>
          {viewers.length}
        </Txt>
      </View>
    </Pressable>
  );
}

/**
 * 記録のけむりを大きく見る。この画面の上に重ねる（Modal にしない：iPhone は Modal を開いているあいだ、
 * 見た人の一覧（下から出るメニュー）を重ねて開けない。React Native は、メニューの Modal を画面のいちばん下から出そうとして失敗する）
 */
function Viewer({ story, onClose }: { story: Story | null; onClose: () => void }) {
  useOverlayOpen(!!story);
  // Android の戻るボタンで閉じる
  useEffect(() => {
    if (!story) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [story, onClose]);
  const insets = useSafeAreaInsets();
  const canSign = useCanSign();
  const viewers = useStoryViewers(story?.id);
  usePreloadProfiles(useMemo(() => [...viewers.map((v) => v.pubkey), ...(story?.to ?? [])].slice(0, 100), [viewers, story?.to]));
  const [busy, setBusy] = useState(false);
  const showPeople = (title: string, people: { pubkey: string; at?: number }[]) =>
    openPeopleSheet(title, people, t("まだだれも見ていません。見た人の Noroshi が知らせるので、ほかのアプリで見た人は出ません"), onClose);
  const repost = async () => {
    if (!story) return;
    setBusy(true);
    try {
      await repostStory(story);
      feedback.sent();
      toast(t("Kemuri をもう一度上げました"));
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    story &&
    Alert.alert(t("記録から消しますか？"), t("この端末の記録から消えます（上げた Kemuri はそのまま）"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: () => {
          removeFromArchive(story.id);
          onClose();
        },
      },
    ]);
  if (!story) return null;
  return (
    <View
      accessibilityViewIsModal
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 20, backgroundColor: "#000", paddingTop: insets.top + 6, paddingBottom: insets.bottom + 8 }}
    >
      {story ? (
        <>
          <View className="flex-row items-center gap-[10px] px-[14px] py-[8px]">
            <View className="flex-1">
              <Txt className="text-[14px] font-bold" style={{ color: "#fff" }}>
                {new Date(story.createdAt * 1000).toLocaleString(getLang() === "en" ? "en-US" : "ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </Txt>
              <Txt className="text-[11.5px]" style={{ color: "rgba(255,255,255,0.75)" }}>
                {audienceLabel(story)}
                {story.expires > nowSec() ? t(" · いま出ています") : t(" · 消えました")}
              </Txt>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={8} onPress={onClose} className="p-[6px]">
              <Icon name="close" size={22} color="#fff" />
            </Pressable>
          </View>
          <View className="flex-1">
            <StoryBody story={story} />
          </View>
          <View className="flex-row flex-wrap items-center gap-[8px] px-[12px] pt-[10px]">
            <Button label={t("見た人 {n}", { n: viewers.length })} icon="eye" size="sm" onPress={() => showPeople(t("見た人（{n} 人）", { n: viewers.length }), viewers)} />
            {story.to && story.to.length > 0 ? (
              <Button label={t("見せた人 {n}", { n: story.to.length })} icon="users" size="sm" onPress={() => showPeople(t("見せた人（{n} 人）", { n: story.to?.length ?? 0 }), (story.to ?? []).map((pubkey) => ({ pubkey })))} />
            ) : null}
            <View className="flex-1" />
            {/* ハイライト（名前つきのまとまり）に入れる */}
            <HighlightButton story={story} onLeave={onClose} />
            {canSign && !story.close ? <Button label={busy ? t("上げています…") : t("もう一度上げる")} icon="flame" size="sm" variant="primary" disabled={busy} onPress={() => void repost()} /> : null}
            <Button label={t("記録から消す")} icon="trash" size="sm" onPress={remove} />
          </View>
        </>
      ) : null}
    </View>
  );
}

function MutedRow({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[10px] py-[6px]">
      <Avatar pubkey={pubkey} size={34} />
      <Txt className="flex-1 text-[14px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Button label={getLang() === "en" ? t("ミュートを解除") : t("解除")} size="sm" onPress={() => setStoryMuted(pubkey, false)} accessibilityLabel={t("{name} の Kemuri のミュートを解除", { name: displayName(profile, pubkey) })} />
    </View>
  );
}

function Footer() {
  const muted = useStories((s) => s.muted);
  const views = usePrefs((s) => s.storyViews);
  const setViews = usePrefs((s) => s.setStoryViews);
  const list = Object.keys(muted);
  return (
    <View className="gap-[14px] px-[14px] pb-[28px] pt-[18px]">
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={t("Kemuri を見たことを知らせる")}
        accessibilityState={{ checked: views }}
        onPress={() => {
          feedback.tap();
          setViews(!views);
        }}
        className="flex-row items-center gap-[12px] rounded-[16px] bg-chip px-[14px] py-[12px]"
      >
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[14px] font-bold">{t("Kemuri を見たことを知らせる")}</Txt>
          <Txt tone="sub" className="text-[11.5px] leading-[16px]">
            {t("ほかの人の Kemuri を見ると、上げた人にだけ暗号化して知らせます（秘密鍵でログインしているときだけ）。オフにすると、あなたは「見た人」に出ません")}
          </Txt>
        </View>
        <SwitchFace on={views} />
      </Pressable>
      <View className="gap-[4px]">
        <Txt className="text-[13px] font-bold">{t("Kemuri をミュートした人")}</Txt>
        {list.length === 0 ? (
          <Txt tone="sub" className="text-[12px] leading-[18px]">
            {t("いません。Kemuri の列で人を長押しすると、その人の Kemuri をミュートできます")}
          </Txt>
        ) : (
          list.map((pk) => <MutedRow key={pk} pubkey={pk} />)
        )}
      </View>
      <Pressable accessibilityRole="link" accessibilityLabel={t("親しい友達を選ぶ")} onPress={() => router.push("/close-friends")} className="self-start py-[4px]">
        <Txt tone="accent" className="text-[12.5px] font-bold">
          {t("親しい友達を選ぶ →")}
        </Txt>
      </Pressable>
    </View>
  );
}

export default function StoryArchiveScreen() {
  const archive = useStories((s) => s.archive);
  const canSign = useCanSign();
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState<Story | null>(null);
  // 3 列（パソコンの広い画面でも、真ん中の列の幅に収める）
  const tile = Math.floor((Math.min(width, 600) - 14 * 2 - 8 * 2) / 3);
  return (
    <ScreenFrame>
      <Window
        title={t("Kemuri の記録")}
        onClose={goBack}
        right={
          canSign ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("新しい Kemuri を上げる")} hitSlop={8} onPress={() => router.push("/story-new")} className="h-[36px] w-[36px] items-center justify-center rounded-full">
              <Icon name="plus" size={22} tone="fg" />
            </Pressable>
          ) : undefined
        }
      >
        <FlatList
          data={archive}
          key={`cols-${tile}`}
          numColumns={3}
          keyExtractor={(s) => s.id}
          columnWrapperStyle={{ gap: 8, paddingHorizontal: 14 }}
          contentContainerStyle={{ gap: 8, paddingTop: 12, width: "100%", maxWidth: 600, alignSelf: "center" }}
          ListHeaderComponent={
            <Txt tone="sub" className="px-[14px] pb-[4px] text-[12.5px] leading-[19px]">
              {t("自分の Kemuri は、消えたあともこの端末に残ります（{n} 件）。ほかの人には見えません", { n: archive.length })}
            </Txt>
          }
          renderItem={({ item }) => <Tile story={item} width={tile} onPress={() => setOpen(item)} />}
          ListEmptyComponent={<EmptyState title={t("まだ Kemuri がありません")} body={t("ホームのいちばん上の「あなた」の ＋ から上げられます")} />}
          ListFooterComponent={<Footer />}
        />
      </Window>
      <Viewer story={open} onClose={() => setOpen(null)} />
    </ScreenFrame>
  );
}
