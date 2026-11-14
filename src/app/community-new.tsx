// コミュニティ（NIP-72）を作る。作った人はモデレーターになり、自分の参加一覧（kind 10004）にも入れる
import { nip19 } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { createCommunity } from "@/nostr/community";
import { setCommunityJoined } from "@/nostr/lists";
import { t } from "@/i18n";

export default function NewCommunityScreen() {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      const coord = await createCommunity({ name, description, image, moderators: [] });
      await setCommunityJoined(coord, true).catch(() => {});
      const [, pubkey, ...d] = coord.split(":");
      toast(t("コミュニティを作りました"));
      router.replace(`/community/${nip19.naddrEncode({ kind: 34550, pubkey, identifier: d.join(":") })}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <Window title={t("コミュニティを作る")} onClose={goBack}>
        {/* iPhone：打っている欄と下のボタンがキーボードに隠れないよう、その分だけ下をあけて欄まで動かす */}
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
            <Icon name="users" size={14} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              {t("話題ごとの集まりを作ります（NIP-72）。あなたがモデレーターになり、届いた投稿を承認できます。公開されるので、誰でも見つけて参加できます")}
            </Txt>
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("名前")}
            </Txt>
            <TextField value={name} onChangeText={setName} placeholder={t("例：ビットコインの勉強会")} accessibilityLabel={t("コミュニティの名前")} />
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("説明")}
            </Txt>
            <TextField
              value={description}
              onChangeText={setDescription}
              placeholder={t("どんな話をする場所か")}
              accessibilityLabel={t("コミュニティの説明")}
              multiline
            />
          </View>
          <View className="gap-[6px]">
            <Txt tone="sub" className="text-[12px] font-bold">
              {t("画像の URL（なくてもよい）")}
            </Txt>
            <TextField value={image} onChangeText={setImage} placeholder="https://…" accessibilityLabel={t("コミュニティの画像の URL")} autoCapitalize="none" />
          </View>
          <Button label={t("作る")} icon="plus" variant="primary" size="lg" disabled={busy || !name.trim()} onPress={() => void create()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
