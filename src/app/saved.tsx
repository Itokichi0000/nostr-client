// ブックマーク（NIP-51 kind 10003）した投稿。パソコンは左のメニュー、スマホはメニューから開く。
// いいねした投稿は、プロフィールの「いいね」タブ（ほかの人のものも見られる）
import { router } from "expo-router";
import { useMemo } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { hashList } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { useBookmarkIds, useListPrefs, usePrivateBookmarks } from "@/nostr/lists";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { t } from "@/i18n";

/** 非公開のブックマーク（自分あてに暗号化した NIP-51 の項目）の数と、はじめから非公開にする設定への入り口 */
function PrivateNote() {
  const priv = usePrivateBookmarks();
  const always = useListPrefs((s) => s.bookmarkPrivate);
  if (!priv.locked && priv.ids.length === 0 && !always) return null;
  return (
    <Pressable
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
    </Pressable>
  );
}

export default function BookmarksScreen() {
  const bookmarks = useBookmarkIds();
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
          {bookmarks.length === 0 ? (
            <EmptyState title={t("ブックマークはまだありません")} body={t("投稿の「⋯」から「ブックマーク」を選ぶと、ここに残ります")} />
          ) : (
            <NoteList feed={feed} emptyText={t("投稿が見つかりません")} />
          )}
        </View>
      </Window>
    </ScreenFrame>
  );
}
