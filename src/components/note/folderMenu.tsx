// 投稿の「⋯」→「そのほか」に足す 1 行：ブックマークのフォルダに入れる・外す（遊び機能がオンのとき）。
// フォルダは NIP-51 のブックマークのセット（kind 30003。nostr/bookmarkFolders.ts）。中身は公開のリスト
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useState } from "react";
import { View } from "react-native";

import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { stopIfSecret } from "@/lib/secretGuard";
import { createBookmarkFolder, MAX_FOLDER_TITLE, myBookmarkFolders, setInFolder } from "@/nostr/bookmarkFolders";
import { Button } from "../Button";
import { closeSheet, openSheet, type SheetItem } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";
import { TextField } from "../TextField";
import { Txt } from "../Txt";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 新しいフォルダの名前を打って、その投稿を入れて作る */
function NewFolder({ eventId }: { eventId: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const create = () => {
    const title = name.trim();
    if (!title || busy) return;
    // フォルダの名前は公開される。秘密鍵をまちがえて貼っていたら、作らずに知らせる
    if (stopIfSecret(title)) return;
    setBusy(true);
    createBookmarkFolder(title, eventId)
      .then(() => {
        feedback.pop(true);
        closeSheet();
        toast(t("「{name}」を作って入れました", { name: title }), "ok", { icon: "bookmark" });
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(errText(e), "error");
        setBusy(false);
      });
  };
  return (
    <View className="gap-[8px] px-[8px] pb-[8px]">
      <Txt tone="sub" className="px-[4px] text-[12px] leading-[18px]">
        {t("フォルダの名前と中身は、だれでも見られるリストとして公開されます。")}
      </Txt>
      <View className="flex-row items-center gap-[8px]">
        <TextField
          className="flex-1"
          value={name}
          onChangeText={setName}
          placeholder={t("新しいフォルダの名前")}
          accessibilityLabel={t("新しいフォルダの名前")}
          maxLength={MAX_FOLDER_TITLE}
          returnKeyType="done"
          onSubmitEditing={create}
        />
        <Button label={busy ? t("作っています…") : t("作って入れる")} variant="primary" disabled={!name.trim() || busy} onPress={create} />
      </View>
    </View>
  );
}

/** フォルダを選ぶメニュー（入っているフォルダは、押すと外す） */
export function openFolderMenu(event: NDKEvent) {
  const folders = myBookmarkFolders();
  openSheet({
    title: t("フォルダに入れる"),
    header: <NewFolder eventId={event.id} />,
    items: folders.map((f): SheetItem => {
      const inside = f.ids.includes(event.id);
      return {
        label: inside ? t("「{name}」から外す", { name: f.title }) : t("「{name}」に入れる", { name: f.title }),
        icon: inside ? "check" : "bookmark",
        hint: t("{n} 件", { n: f.ids.length }),
        onPress: () => {
          feedback.pop(!inside);
          setInFolder(f.d, event.id, !inside)
            .then(() => toast(inside ? t("「{name}」から外しました", { name: f.title }) : t("「{name}」に入れました", { name: f.title }), "ok", { icon: "bookmark" }))
            .catch((e: unknown) => {
              feedback.error();
              toast(errText(e), "error");
            });
        },
      };
    }),
  });
}

/** 投稿のメニューに足す 1 行 */
export function folderItem(event: NDKEvent): SheetItem {
  return { label: t("フォルダに入れる…"), icon: "layers", onPress: () => openFolderMenu(event) };
}
