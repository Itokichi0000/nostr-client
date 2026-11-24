// ブックマーク（NIP-51 kind 10003）した投稿。パソコンは左のメニュー、スマホはメニューから開く。
// いいねした投稿は、プロフィールの「いいね」タブ（ほかの人のものも見られる）
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { NoteList } from "@/components/NoteList";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { toast } from "@/components/overlay/Toast";
import { deleteBookmarkFolder, useBookmarkFolders, type BookmarkFolder } from "@/nostr/bookmarkFolders";
import { useBookmarkIds, useListPrefs, usePrivateBookmarks } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { t } from "@/i18n";

/** 非公開のブックマーク（自分あてに暗号化した NIP-51 の項目）の数と、はじめから非公開にする設定への入り口 */
function PrivateNote() {
  const priv = usePrivateBookmarks();
  const always = useListPrefs((s) => s.bookmarkPrivate);
  if (!priv.locked && priv.ids.length === 0 && !always) return null;
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={t("ブックマークの設定を開く")}
      onPress={() => router.push({ pathname: "/settings", params: { section: "lists" } })}
      className="flex-row items-center gap-[8px] border-b border-line px-[16px] py-[9px]"
    >
      <Icon name="lock" size={14} tone="sub" />
      <Txt tone="sub" className="flex-1 text-[12.5px]" numberOfLines={2}>
        {priv.locked
          ? t("非公開のブックマークは、署名方式でログインすると出ます")
          : always
            ? t("非公開 {n} 件（自分にしか見えません）・はじめから非公開で入れます", { n: priv.ids.length })
            : t("非公開 {n} 件（自分にしか見えません）", { n: priv.ids.length })}
      </Txt>
      <Icon name="chevron-right" size={14} tone="sub" />
    </RowPress>
  );
}

/** フォルダの札の並び（遊び機能）。「すべて」と、自分のフォルダ。選んだフォルダは消せる */
function FolderTabs({ folders, current, onSelect, allCount }: { folders: BookmarkFolder[]; current: string | null; onSelect: (d: string | null) => void; allCount: number }) {
  const chip = (key: string, label: string, count: number, selected: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="tab"
      accessibilityLabel={t("{name}（{n} 件）", { name: label, n: count })}
      accessibilityState={{ selected }}
      aria-selected={selected}
      // 見た目は 32 のまま、押せる高さは上下の空き（8）まで広げる
      hitSlop={{ top: 6, bottom: 6, left: 3, right: 3 }}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className={`h-[32px] flex-row items-center gap-[5px] rounded-full px-[12px] ${selected ? "bg-accent" : "bg-chip"}`}
    >
      <Txt round tone={selected ? "panel" : "fg"} className="text-[13px]" numberOfLines={1}>
        {label}
      </Txt>
      <Txt tone={selected ? "panel" : "sub"} className="text-[11.5px]" maxFontSizeMultiplier={1.2}>
        {count}
      </Txt>
    </Pressable>
  );
  const selected = folders.find((f) => f.d === current);
  const remove = () => {
    if (!selected) return;
    Alert.alert(t("「{name}」を消しますか？", { name: selected.title }), t("削除の依頼を送ります。リレーによっては残ることがあります。中の投稿そのものは消えません。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: () => {
          onSelect(null);
          deleteBookmarkFolder(selected.d)
            .then(() => toast(t("フォルダを消しました")))
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    ]);
  };
  return (
    <View className="flex-row items-center border-b border-line">
      <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 1, flexShrink: 1 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }} accessibilityRole="tablist" accessibilityLabel={t("ブックマークのフォルダ")}>
        {chip("all", t("すべて"), allCount, current === null, () => onSelect(null))}
        {folders.map((f) => chip(f.d, f.title, f.ids.length, f.d === current, () => onSelect(f.d)))}
      </ScrollView>
      {selected ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("フォルダ「{name}」を消す", { name: selected.title })} hitSlop={8} onPress={remove} className="mr-[10px] h-[32px] w-[32px] items-center justify-center rounded-full bg-chip">
          <Icon name="trash" size={15} tone="hot" />
        </Pressable>
      ) : null}
    </View>
  );
}

export default function BookmarksScreen() {
  const saved = useBookmarkIds();
  // ブックマークのフォルダ（遊び機能がオンのとき）：「すべて」には、フォルダに入れた投稿も並べる
  const foldersOn = usePlay("bookmarkFolders");
  const { folders } = useBookmarkFolders();
  const [folder, setFolder] = useState<string | null>(null);
  const open = foldersOn ? folders.find((f) => f.d === folder) : undefined;
  // 「すべて」：ふだんのブックマークとフォルダの中身を合わせて、重なりを除いたもの（札の数もこれ）
  const all = useMemo(() => [...new Set([...saved, ...folders.flatMap((f) => f.ids)])], [saved, folders]);
  const bookmarks = useMemo(() => (open ? open.ids : foldersOn ? all : saved), [open, foldersOn, saved, all]);
  // 読み取り専用などで、非公開の分を開けないとき（「まだありません」と言い切らない）
  const locked = usePrivateBookmarks().locked;
  const sorted = useMemo(() => [...bookmarks].sort(), [bookmarks]);
  // 並べ直しや外したときは、一覧を残したまま取り直す
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, sorted.length > 0 ? "saved:bookmarks" : "saved:bookmarks:empty", undefined, {
    paged: false,
    limit: Math.max(sorted.length, 50),
    revision: hashList(sorted),
    // 一覧（NoteList）に出すときに確かめる
    verifyOnShow: true,
  });
  return (
    <ScreenFrame>
      <Window title={t("ブックマーク")} onClose={goBack}>
        <View className="flex-1">
          <PrivateNote />
          {foldersOn && folders.length > 0 ? <FolderTabs folders={folders} current={open ? open.d : null} onSelect={setFolder} allCount={all.length} /> : null}
          {bookmarks.length === 0 ? (
            // 空の画面は縦の真ん中より少し上に（上に張りつけて下を空けない）
            <View className="flex-1 justify-center" style={{ paddingBottom: 80 }}>
              {open ? (
                <EmptyState
                  title={t("このフォルダは空です")}
                  body={t("投稿の「⋯」→「そのほか…」→「フォルダに入れる…」で入れられます")}
                  action={{ label: t("すべてを見る"), icon: "bookmark", onPress: () => setFolder(null) }}
                />
              ) : (
                <EmptyState
                  title={locked ? t("公開のブックマークはありません") : t("ブックマークはまだありません")}
                  body={locked ? t("非公開のブックマークは、署名できるログインにすると出ます") : t("投稿の「⋯」から「ブックマーク」を選ぶと、ここに残ります")}
                  action={{ label: t("ホームで投稿を見る"), icon: "home", onPress: () => router.navigate("/") }}
                />
              )}
            </View>
          ) : (
            <NoteList feed={feed} emptyText={t("投稿が見つかりません")} />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
