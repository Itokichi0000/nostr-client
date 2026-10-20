import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams } from "expo-router";
import { ScrollView, Share, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { handleOf } from "@/components/note/NoteRow";
import { toast } from "@/components/overlay/Toast";
import { PathBar } from "@/components/PathBar";
import { QrCode } from "@/components/QrCode";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { displayName, npubOf } from "@/lib/format";
import { goBack } from "@/lib/nav";

/** プロフィールの QR コード（nostr:npub…）。ほかのクライアントのカメラで読み取ってフォローしてもらう */
export default function QrScreen() {
  const { pubkey = "" } = useLocalSearchParams<{ pubkey: string }>();
  const profile = useProfileValue(pubkey);
  const npub = npubOf(pubkey);
  const name = displayName(profile, pubkey);

  return (
    <ScreenFrame>
      <PathBar path={["users", name, "qr"]} back="戻る" />
      <Window title="QR コード" status="■ QR" onClose={goBack}>
        <ScrollView contentContainerStyle={{ alignItems: "center", gap: 14, padding: 16 }}>
          <View className="flex-row items-center gap-[10px] self-stretch">
            <Avatar pubkey={pubkey} size={44} />
            <View className="flex-1">
              <Txt tone="accent" className="text-[16px]" numberOfLines={1}>
                {name}
              </Txt>
              <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
                {handleOf(profile, pubkey)}
              </Txt>
            </View>
          </View>
          <View className="border-[3px] border-accent p-[6px]">
            <QrCode value={`nostr:${npub}`} size={260} />
          </View>
          <Txt selectable tone="sub" className="text-center text-[11px] leading-[18px]">
            {npub}
          </Txt>
          <View className="flex-row gap-[8px]">
            <Button
              icon="copy"
              label="npub をコピー"
              onPress={() => Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"))}
            />
            <Button
              icon="share"
              label="共有…"
              onPress={() => Share.share({ message: `nostr:${npub}` }).catch(() => {})}
            />
          </View>
          <Txt tone="sub" className="text-center text-[11px] leading-[18px]">
            ほかの Nostr アプリのカメラ（QR 読み取り）で読むと、このプロフィールが開きます
          </Txt>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
