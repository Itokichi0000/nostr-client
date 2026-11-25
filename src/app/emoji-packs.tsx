// 絵文字パック（NIP-30 の kind 30030）をさがす：新しいもの・フォローの人が使っているもの・自分で作ったもの・さがす。
// 「使う」を押すと、自分の絵文字の一覧（kind 10030）に a タグで入り、リアクション・DM の絵文字の一覧に並ぶ
import { useFollows } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { PackCard, packPath } from "@/components/emoji/PackParts";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { useAccount, useCanSign } from "@/nostr/account";
import { createPack, useBrowsePacks, useMyPackRefs, type BrowseMode } from "@/nostr/emojiPacks";
import { t } from "@/i18n";

const TABS: { id: BrowseMode; label: string }[] = [
  { id: "new", label: "新しい" }, // i18n-ignore（出すところで t() で訳す）
  { id: "follows", label: "フォローの人" }, // i18n-ignore（出すところで t() で訳す）
  { id: "mine", label: "自分の" }, // i18n-ignore（出すところで t() で訳す）
  { id: "search", label: "さがす" }, // i18n-ignore（出すところで t() で訳す）
];

function CreateForm({ onDone }: { onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
      <Txt className="text-[13px] font-bold">{t("新しい絵文字パック")}</Txt>
      <TextField value={title} onChangeText={setTitle} placeholder={t("パックの名前（例：ねこの絵文字）")} accessibilityLabel={t("パックの名前")} maxLength={60} />
      <TextField value={about} onChangeText={setAbout} placeholder={t("どんなパックか（なくてもよい）")} accessibilityLabel={t("パックの説明")} maxLength={300} />
      <View className="flex-row gap-[8px]">
        <Button label={t("やめる")} onPress={onDone} disabled={busy} />
        <Button
          variant="primary"
          icon="plus"
          label={busy ? t("作っています…") : t("作る")}
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            try {
              const pack = await createPack(title, about);
              feedback.sent();
              toast(t("「{title}」を作りました。絵文字を足しましょう", { title: pack.title }));
              onDone();
              router.push(packPath(pack));
            } catch (e) {
              feedback.error();
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </View>
  );
}

export default function EmojiPacksScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const followSet = useFollows();
  const follows = useMemo(() => [...followSet].sort(), [followSet]);
  const [tab, setTab] = useState<BrowseMode>("new");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const { items, loading } = useBrowsePacks(tab, query, follows);
  const inUse = new Set(useMyPackRefs());
  return (
    <ScreenFrame>
      <Window
        title={t("絵文字パック")}
        onClose={goBack}
        right={
          canSign ? (
            <Button
              label={t("作る")}
              accessibilityLabel={t("新しいパックを作る")}
              icon="plus"
              size="sm"
              variant="accent"
              onPress={() => {
                setTab("mine");
                setCreating(true);
              }}
            />
          ) : undefined
        }
      >
        <FlatList
          data={items}
          keyExtractor={(i) => i.pack.coord}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[10px] pb-[4px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                {t("みんなが作ったカスタム絵文字のまとまり（NIP-30）。「使う」を押すと、リアクション・DM の絵文字の一覧に並びます。Misskey・nostter などでも同じパックが使えます")}
              </Txt>
              <ScrollView keyboardShouldPersistTaps="handled" horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6 }}>
                {TABS.map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    label={t(item.label)}
                    variant={item.id === tab ? "selected" : "outline"}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: item.id === tab }}
                    onPress={() => {
                      feedback.tap();
                      setTab(item.id);
                    }}
                  />
                ))}
              </ScrollView>
              {tab === "search" ? (
                <TextField value={query} onChangeText={setQuery} placeholder={t("パックの名前・絵文字の名前（ねこ、blobcat など）")} accessibilityLabel={t("絵文字パックを検索")} autoCapitalize="none" returnKeyType="search" />
              ) : null}
              {tab === "mine" && canSign ? creating ? <CreateForm onDone={() => setCreating(false)} /> : <Button variant="accent" icon="plus" label={t("パックを作る")} onPress={() => setCreating(true)} /> : null}
            </View>
          }
          renderItem={({ item }) => <PackCard pack={item.pack} users={item.users} inUse={inUse.has(item.pack.coord)} />}
          ListEmptyComponent={
            loading ? (
              <SkeletonRows count={3} />
            ) : (
              <EmptyState
                title={tab === "search" && !query.trim() ? t("言葉を入れてさがします") : tab === "mine" ? t("まだ自分のパックはありません") : tab === "follows" ? t("フォローの人のパックが見つかりません") : t("パックが見つかりません")}
                body={tab === "mine" ? (me ? t("「パックを作る」から、好きな画像をまとめたパックを作れます") : undefined) : tab === "follows" ? t("フォローの人が絵文字パックを使うと、ここに並びます") : undefined}
              />
            )
          }
        />
      </Window>
    </ScreenFrame>
  );
}
