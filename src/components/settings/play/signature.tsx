// 遊び機能「署名」の細かい設定：署名を描く（透明な紙の落書き）→ 置き場所に置いて、URL をこの端末に覚える。描き直す・外す。
// 署名はアカウントごと。投稿に付けるのは components/compose/play/signature.ts
import { Image } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { DrawPad } from "@/components/draw/DrawPad";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { forgetSignature, saveSignature, useSignature } from "@/lib/signature";
import { uploadMedia, type PickedMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { Block, ButtonRow } from "../parts";
import { registerPlayDetail } from "./registry";

const SIGN_TARGET = { kind: "signature" } as const;

function SignatureDetail() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const server = usePrefs((s) => s.mediaServer);
  const sig = useSignature(me);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);

  const open = () => {
    // 置き場所に置くには署名が要る（Blossom の認可）
    if (!me || !canSign) return toast(t("読み取り専用では、署名の絵を置けません。署名できる方法でログインしてください"), "error");
    setDrawing(true);
  };
  const put = async (media: PickedMedia) => {
    setDrawing(false);
    if (!me) return;
    setBusy(true);
    try {
      // 描いた絵（透明な PNG）は、選んだ画像と同じ道筋で置く
      const up = await uploadMedia(media, server);
      saveSignature(me, { url: up.url, sha256: up.sha256, size: up.size, width: up.width ?? media.width, height: up.height ?? media.height });
      feedback.sent();
      toast(t("署名を置きました。次の投稿から付きます"));
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = () =>
    Alert.alert(t("署名を外しますか？"), t("これまでの投稿に付けた絵と、置いた画像は、そのまま残ります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("外す"),
        style: "destructive",
        onPress: () => {
          if (me) forgetSignature(me);
          toast(t("署名を外しました"));
        },
      },
    ]);

  return (
    <Block>
      {sig ? (
        // 透明な絵なので、白い紙の上に出す（投稿では、見る人のアプリの地の色の上に出る）
        <View className="self-start overflow-hidden rounded-[12px] border border-line" style={{ backgroundColor: "#ffffff" }} accessibilityLabel={t("いまの署名")}>
          <Image source={{ uri: sig.url }} style={{ width: 200, height: sig.width && sig.height ? Math.round((200 * sig.height) / sig.width) : 80 }} contentFit="contain" />
        </View>
      ) : null}
      <ButtonRow>
        <Button size="sm" icon="pencil" label={busy ? t("置いています…") : sig ? t("署名を描き直す") : t("署名を描く")} disabled={busy} onPress={open} />
        {sig ? <Button size="sm" icon="trash" label={t("署名を外す")} disabled={busy} onPress={remove} /> : null}
      </ButtonRow>
      <Txt tone="sub" className="text-[12.5px] leading-[18px]">
        {sig
          ? t("投稿の最後に、この絵の URL を付けます。ほかのクライアントでは、投稿のたびに画像が 1 枚付いて見えます。返信と、連投に分けられる長さの投稿には付けません")
          : t("署名を描くと、投稿の最後に小さな絵として付きます。ほかのクライアントでは、投稿のたびに画像が 1 枚付いて見えます")}
      </Txt>
      <DrawPad visible={drawing} target={SIGN_TARGET} owner={me} onClose={() => setDrawing(false)} onDone={(m) => void put(m)} />
    </Block>
  );
}

registerPlayDetail("signature", SignatureDetail);
