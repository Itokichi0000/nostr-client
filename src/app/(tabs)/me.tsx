import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { SignerBanner } from "@/components/account/SignerBanner";
import { useAccountSwitcher } from "@/components/account/switcher";
import { explainReadonly } from "@/components/note/noteMenu";
import { ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { useAccount, useAccounts, useSignerMode } from "@/nostr/account";

export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const signer = useSignerMode();
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  if (!me) return null;
  // 署名が要るボタンも隠さない（隠すと、なぜ使えないのかわからない）。読むだけのときは、押したらわけを出す
  const go = (path: Parameters<typeof router.push>[0]) => (signer === "readonly" ? explainReadonly : () => router.push(path));

  return (
    <View className="flex-1">
      <Window title="マイページ">
        <SignerBanner />
        <ProfileView
          pubkey={me}
          actions={
            <>
              <Button icon="gear" label="設定" variant="accent" onPress={() => router.push("/settings")} />
              <Button icon="edit" label="編集" onPress={go("/profile-edit")} />
              <Button icon="bookmark" label="ブックマーク" onPress={go("/bookmarks")} />
              <Button icon="users" label="星座" onPress={() => router.push("/constellation")} />
              <Button icon="users" label="コミュニティ" onPress={() => router.push("/communities")} />
              <Button icon="hash" label="グループ" onPress={() => router.push("/groups")} />
              <Button icon="user-plus" label="フォローパック" onPress={() => router.push("/packs")} />
              <Button icon="compass" label="見つける" onPress={() => router.push("/discover")} />
              <Button icon="layers" label="コレクション" onPress={() => router.push("/collections")} />
              <Button icon="map" label="旅のモード" onPress={() => router.push("/travel")} />
              <Button icon="passport" label="パスポート" onPress={() => router.push("/passport")} />
              <Button icon="calendar" label="イベント" onPress={() => router.push("/events")} />
              <Button icon="live" label="ライブ" onPress={() => router.push("/live")} />
              <Button icon="draft" label="下書き" onPress={go("/drafts")} />
              <Button icon="smile" label="スタンプ" onPress={go("/stamps")} />
              <Button icon="clock" label="予約送信" onPress={go("/scheduled")} />
              <Button icon="target" label="Zap ゴール" onPress={go("/goal-new")} />
              <Button
                icon="switch"
                label={accounts.length > 1 ? `${accounts.length} アカウント` : "アカウント"}
                onPress={openAccounts}
              />
            </>
          }
        />
      </Window>
    </View>
  );
}
