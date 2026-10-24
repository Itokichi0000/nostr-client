// けむり（ストーリー）を上げる：写真とひとこと。24 時間で消える。みんなに、または親しい友達だけに
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadEncrypted, uploadMedia, type PickedMedia } from "@/lib/upload";
import { useAccount } from "@/nostr/account";
import { sendPrivateStory } from "@/nostr/dm/store";
import { buildPrivateStory, postPublicStory, rememberOwnPrivateStory, useStories, type StoryMedia } from "@/nostr/stories";

type Audience = "public" | "close";

export default function StoryNewScreen() {
  const me = useAccount((s) => s.pubkey);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const closeFriends = useStories((s) => s.closeFriends);
  const [picked, setPicked] = useState<PickedMedia | null>(null);
  const [text, setText] = useState("");
  const [audience, setAudience] = useState<Audience>("public");
  const [busy, setBusy] = useState<string | null>(null);

  const pick = async () => {
    try {
      const list = await pickMedia();
      const img = list.find((m) => m.mime.startsWith("image/"));
      if (list.length > 0 && !img) toast("けむりには写真を選んでください", "error");
      if (img) setPicked(img);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const post = async () => {
    if (!me) return;
    if (!picked && !text.trim()) {
      toast("写真を選ぶか、ひとこと書いてください", "error");
      return;
    }
    if (audience === "close" && (!closeFriends || closeFriends.length === 0)) {
      toast("親しい友達がまだいません。先に選んでください", "error");
      return;
    }
    try {
      let media: StoryMedia | undefined;
      if (picked) {
        setBusy("写真を置いています…");
        if (audience === "close") {
          // 親しい友達だけのものは、写真も暗号化して置く（鍵は封筒の中でだけ渡る）
          const f = await uploadEncrypted(picked, mediaServer);
          media = { url: f.url, mime: f.mime, sha256: f.hash, width: picked.width, height: picked.height, key: f.key, nonce: f.nonce };
        } else {
          const up = await uploadMedia(picked, mediaServer);
          media = { url: up.url, mime: up.mime, sha256: up.sha256, width: up.width, height: up.height };
        }
      }
      if (audience === "public") {
        setBusy("けむりを上げています…");
        await postPublicStory(text, media);
      } else {
        const friends = closeFriends ?? [];
        setBusy(`${friends.length} 人に届けています…`);
        const rumor = buildPrivateStory(me, text, media);
        const failures = await sendPrivateStory(rumor, friends);
        rememberOwnPrivateStory(me, rumor);
        if (failures.size === friends.length) throw new Error([...failures.values()][0] ?? "届けられませんでした");
        if (failures.size > 0) toast(`${failures.size} 人には届きませんでした`, "error");
      }
      feedback.sent();
      toast("けむりを上げました。24 時間で消えます");
      goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const ratio = picked?.width && picked.height ? Math.min(Math.max(picked.width / picked.height, 0.56), 1.4) : 0.75;

  return (
    <ScreenFrame>
      <Window title="けむりを上げる" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }} keyboardShouldPersistTaps="handled">
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            写真とひとことを、24 時間だけ。ホームの上のけむりの列に出ます
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={picked ? "写真を選び直す" : "写真を選ぶ"}
            onPress={() => void pick()}
            className="items-center justify-center overflow-hidden rounded-[22px] bg-soft"
            style={{ aspectRatio: ratio, maxHeight: 420, borderWidth: picked ? 0 : 2, borderStyle: "dashed", borderColor: "rgba(255,122,47,0.5)" }}
          >
            {picked ? (
              <Image source={{ uri: picked.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
            ) : (
              <View className="items-center gap-[6px]">
                <Icon name="image-plus" size={30} tone="accent" />
                <Txt tone="accent" className="text-[13px] font-bold">
                  写真を選ぶ（なくてもよい）
                </Txt>
              </View>
            )}
          </Pressable>
          <TextField value={text} onChangeText={setText} placeholder="ひとこと" maxLength={300} multiline accessibilityLabel="けむりのひとこと" className="min-h-[70px]" />
          <View className="gap-[8px]">
            <Txt className="text-[13px] font-bold">見せる人</Txt>
            <View className="gap-[8px]">
              {(
                [
                  { id: "public", label: "フォローしてくれている人みんな", icon: "users" },
                  { id: "close", label: `親しい友達だけ（${closeFriends?.length ?? 0} 人）`, icon: "heart" },
                ] as const
              ).map((o) => (
                <Pressable
                  key={o.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: audience === o.id }}
                  accessibilityLabel={o.label}
                  onPress={() => setAudience(o.id)}
                  className={`flex-row items-center gap-[8px] rounded-[16px] px-[14px] py-[12px] ${audience === o.id ? "bg-soft" : "bg-chip"}`}
                  style={{ borderWidth: 1.5, borderColor: audience === o.id ? "rgba(255,122,47,0.6)" : "transparent" }}
                >
                  <Icon name={o.icon} size={16} tone={audience === o.id ? "accent" : "sub"} />
                  <Txt tone={audience === o.id ? "accent" : "fg"} className="flex-1 text-[13.5px] font-bold">
                    {o.label}
                  </Txt>
                  <Icon name={audience === o.id ? "check" : "plus"} size={15} tone={audience === o.id ? "accent" : "line"} />
                </Pressable>
              ))}
            </View>
            <Pressable accessibilityRole="link" accessibilityLabel="親しい友達を選ぶ" onPress={() => router.push("/close-friends")} className="self-start py-[4px]">
              <Txt tone="accent" className="text-[12.5px] font-bold">
                親しい友達を選ぶ →
              </Txt>
            </Pressable>
            {audience === "close" ? (
              <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                1 人ずつ封をして（NIP-59）届けるので、リレーにも、ほかの友達にも、だれに見せたかはわかりません。写真も暗号化して置きます。署名アプリでは人数分の確認が出ることがあります
              </Txt>
            ) : null}
          </View>
          <Button variant="primary" icon="flame" label={busy ?? "けむりを上げる"} disabled={!!busy} onPress={() => void post()} />
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
