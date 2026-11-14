// 人のリスト（NIP-51 kind 30000）の一覧：作る・開く。作ったリストは、ホームのフィードに足せる（リストを開いた画面で）。
// プロフィールの「⋯」→「リストに追加…」の「新しいリストを作る」からは、?add=<公開鍵> で来て、その人を入れて作る
import { useProfileValue } from "@nostr-dev-kit/react";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { FlatList, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { RowPress } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { stopIfSecret } from "@/lib/secretGuard";
import { useCanSign } from "@/nostr/account";
import { explainReadonly } from "@/components/note/noteMenu";
import { createPeopleList, MAX_LIST_TITLE, useMyPeopleLists, type PeopleList } from "@/nostr/peopleLists";
import { t } from "@/i18n";

function ListRow({ list }: { list: PeopleList }) {
  const onHome = usePrefs((s) => s.homeFeeds.includes(`list:${list.d}`));
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={t("{name}（{n} 人）を開く", { name: list.title, n: list.pubkeys.length })}
      onPress={() => router.push({ pathname: "/list/[d]", params: { d: list.d } })}
      className="flex-row items-center gap-[12px] border-b border-line px-[16px] py-[12px]"
    >
      <View className="h-[36px] w-[36px] items-center justify-center rounded-full bg-soft">
        <Icon name="users" size={18} tone="accent" />
      </View>
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[15px] font-bold" numberOfLines={1}>
          {list.title}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {t("{n} 人", { n: list.pubkeys.length }) + (onHome ? t("・ホームに出しています") : "")}
        </Txt>
      </View>
      <View>
        <Icon name="chevron-right" size={18} tone="sub" />
      </View>
    </RowPress>
  );
}

export default function PeopleListsScreen() {
  const params = useLocalSearchParams<{ add?: string }>();
  const adding = pubkeyFromInput(params.add ?? "") ?? undefined;
  const addingProfile = useProfileValue(adding);
  const canSign = useCanSign();
  const { lists, ready } = useMyPeopleLists();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!canSign) return explainReadonly();
    // リストの名前は公開される（秘密鍵が入っていたら作らない）
    if (stopIfSecret(title)) return;
    if (!title.trim()) {
      feedback.error();
      toast(t("リストの名前を入れてください"), "error");
      return;
    }
    setBusy(true);
    try {
      const d = await createPeopleList(title, adding);
      feedback.sent();
      setTitle("");
      toast(adding ? t("{name} を入れてリストを作りました", { name: displayName(addingProfile, adding) }) : t("リストを作りました"));
      router.replace({ pathname: "/list/[d]", params: { d } });
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("人のリスト")} onClose={goBack}>
        <FlatList
          data={lists}
          keyExtractor={(l) => l.d}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            <View className="gap-[10px] border-b border-line px-[14px] pb-[14px] pt-[14px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                {t("好きな人を集めたリストを作ると、その人たちの投稿だけをホームのフィードで読めます。リスト（NIP-51）は、ほかのクライアントとそろいます。")}
              </Txt>
              {adding ? (
                <Txt tone="accent" className="text-[12.5px] font-bold">
                  {t("{name} を入れて作ります", { name: displayName(addingProfile, adding) })}
                </Txt>
              ) : null}
              <View className="flex-row items-center gap-[8px]">
                <View className="flex-1">
                  <TextField
                    value={title}
                    // 字数で切る前に秘密鍵を見る（入力欄の maxLength で切られると、秘密鍵の形でなくなり見つけられない）
                    onChangeText={(t) => {
                      if (!stopIfSecret(t)) setTitle([...t].slice(0, MAX_LIST_TITLE).join(""));
                    }}
                    placeholder={t("新しいリストの名前（例：絵描きさん）")}
                    accessibilityLabel={t("新しいリストの名前")}
                    returnKeyType="done"
                    onSubmitEditing={() => void create()}
                  />
                </View>
                <Button icon="plus" label={busy ? t("作っています…") : t("作る")} variant="accent" disabled={busy} onPress={() => void create()} />
              </View>
            </View>
          }
          renderItem={({ item }) => <ListRow list={item} />}
          ListEmptyComponent={!ready ? <SkeletonRows count={3} /> : <EmptyState title={t("人のリストはまだありません")} body={t("上で名前を入れて作るか、人のプロフィールの「⋯」→「リストに追加…」から作れます")} />}
        />
      </Window>
    </ScreenFrame>
  );
}
