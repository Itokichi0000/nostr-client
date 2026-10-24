import { router } from "expo-router";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { useAccountSwitcher } from "@/components/account/switcher";
import { ProfileView } from "@/components/ProfileView";
import { Window } from "@/components/Window";
import { useAccount, useAccounts, useSignerMode } from "@/nostr/account";

export default function MeScreen() {
  const me = useAccount((s) => s.pubkey);
  const signer = useSignerMode();
  const accounts = useAccounts();
  const openAccounts = useAccountSwitcher();
  if (!me) return null;

  return (
    <View className="flex-1">
      <Window title="マイページ">
        <ProfileView
          pubkey={me}
          actions={
            <>
              <Button icon="gear" label="設定" variant="accent" onPress={() => router.push("/settings")} />
              {signer !== "readonly" ? (
                <>
                  <Button icon="edit" label="編集" onPress={() => router.push("/profile-edit")} />
                  <Button icon="bookmark" label="ブックマーク" onPress={() => router.push("/bookmarks")} />
                </>
              ) : null}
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
              {signer !== "readonly" ? (
                <>
                  <Button icon="draft" label="下書き" onPress={() => router.push("/drafts")} />
                  <Button icon="smile" label="スタンプ" onPress={() => router.push("/stamps")} />
                  <Button icon="clock" label="予約送信" onPress={() => router.push("/scheduled")} />
                  <Button icon="target" label="Zap ゴール" onPress={() => router.push("/goal-new")} />
                </>
              ) : null}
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
