// プロフィールの「⋯」→「リストに追加…」：自分の人のリスト（NIP-51 kind 30000）に、その人を入れる・外す。
// 押すたびに 1 つのリストを書き換える（入っているリストには ✓）。「新しいリストを作る…」は、その人を入れて作る画面へ
import { router } from "expo-router";

import { feedback } from "@/lib/feedback";
import { myPeopleLists, setListMember, usePeopleListsStore } from "@/nostr/peopleLists";
import { openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { t } from "@/i18n";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function openAddToListMenu(pubkey: string, name: string) {
  const ready = usePeopleListsStore.getState().ready;
  const items: SheetItem[] = myPeopleLists().map((l) => {
    const inList = l.pubkeys.includes(pubkey);
    return {
      label: t("{title}（{n} 人）", { title: l.title, n: l.pubkeys.length }),
      icon: inList ? "check" : "plus",
      tone: inList ? "accent" : undefined,
      hint: inList ? t("入っています。押すと外します") : undefined,
      onPress: () => {
        feedback.pop(!inList);
        setListMember(l.d, pubkey, !inList)
          .then(() => toast(inList ? t("「{title}」から外しました", { title: l.title }) : t("「{title}」に足しました", { title: l.title })))
          .catch((e: unknown) => {
            feedback.error();
            toast(errText(e), "error");
          });
      },
    };
  });
  items.push({
    label: t("新しいリストを作る…"),
    icon: "user-plus",
    hint: t("{name} を入れて、新しい人のリストを作ります", { name }),
    onPress: () => router.push({ pathname: "/lists", params: { add: pubkey } }),
  });
  openSheet({ title: ready || items.length > 1 ? t("{name} をリストに追加", { name }) : t("{name} をリストに追加（リストを読み込み中）", { name }), items });
}
