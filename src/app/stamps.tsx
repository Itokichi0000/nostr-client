// 自分のスタンプ：好きな画像・自分で描いた絵をスタンプにして、リアクション・投稿・DM で使う（NIP-30 のカスタム絵文字。
// 自分の絵文字リスト kind 10030 に入るので、ほかの対応クライアントでも使える）。
// 描いて作る：落書きのキャンバスを、正方形・透明な紙で開く（components/draw。256px の透明な PNG になる。docs/doodle.md）
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { DrawPad } from "@/components/draw/DrawPad";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia, type PickedMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { addCustomEmoji, removeCustomEmoji, useMyLists, useOwnEmojiCodes } from "@/nostr/lists";
import { t } from "@/i18n";

const STAMP_TARGET = { kind: "stamp" } as const;

/** 画像のファイル名から、スタンプの名前の候補を作る */
const suggest = (n: number) => `stamp_${n}`;

function AddForm() {
  const server = usePrefs((s) => s.mediaServer);
  const count = useMyLists((s) => s.emojis.length);
  const [picked, setPicked] = useState<PickedMedia | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  // 描いて作る（透明な紙の落書き）
  const [drawing, setDrawing] = useState(false);
  const me = useAccount((s) => s.pubkey);
  const add = async () => {
    if (!picked) {
      toast(t("先に画像を選ぶか、「描いて作る」で絵を描いてください"), "error");
      return;
    }
    const code = (name.trim() || suggest(count + 1)).replace(/^:|:$/g, "");
    setBusy(t("画像を置いています…"));
    try {
      const up = await uploadMedia(picked, server);
      setBusy(t("リストに入れています…"));
      await addCustomEmoji(code, up.url);
      feedback.sent();
      toast(t(":{code}: を足しました", { code }));
      setPicked(null);
      setName("");
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <View className="gap-[10px] rounded-[20px] bg-soft p-[12px]">
      <View className="flex-row items-center gap-[12px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={picked ? t("スタンプの画像を選び直す") : t("スタンプの画像を選ぶ")}
          onPress={async () => {
            try {
              const img = (await pickMedia()).find((m) => m.mime.startsWith("image/"));
              if (img) setPicked(img);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            }
          }}
          className="h-[72px] w-[72px] items-center justify-center overflow-hidden rounded-[16px] border-accent/50 bg-panel"
          style={{ borderWidth: picked ? 0 : 1.5, borderStyle: "dashed" }}
        >
          {picked ? (
            <Image source={{ uri: picked.uri }} style={{ width: 72, height: 72 }} contentFit="contain" />
          ) : (
            // 最初に押すところなので、言葉も出す（枠の大きさが決まっているので、文字を大きくする設定でも大きくしない）
            <View className="items-center gap-[2px]">
              <Icon name="image-plus" size={24} tone="accent" />
              <Txt tone="accent" className="text-[10.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1}>
                {t("画像を選ぶ")}
              </Txt>
            </View>
          )}
        </Pressable>
        <View className="flex-1 gap-[4px]">
          <TextField value={name} onChangeText={(v) => setName(v.replace(/[^a-zA-Z0-9_]/g, ""))} placeholder={t("名前（英数字と _。例：{example}）", { example: suggest(count + 1) })} accessibilityLabel={t("スタンプの名前")} autoCapitalize="none" maxLength={30}
            // 英数字だけなので、iPhone では英字のキーボードにする（日本語のキーボードだと、打ったかなが消えて何も入らなかった）
            keyboardType="ascii-capable"
          />
          <Txt tone="sub" className="text-[11.5px] leading-[16px]">
            {t(":名前: と書くと、投稿や DM の中でも使えます。正方形・背景が透明な画像がきれいです")}
          </Txt>
        </View>
      </View>
      <View className="flex-row gap-[8px]">
        <View className="flex-1">
          <Button icon="pencil" label={t("描いて作る")} disabled={!!busy} onPress={() => setDrawing(true)} />
        </View>
        <View className="flex-1">
          {/* 画像を選ぶまでは淡く（押せば、わけを知らせる） */}
          <Button
            variant="primary"
            icon="plus"
            label={busy ?? t("スタンプを足す")}
            disabled={!!busy}
            style={!picked && !busy ? { opacity: 0.5 } : undefined}
            accessibilityHint={!picked ? t("先に画像を選ぶか、描いて作ります") : undefined}
            onPress={() => void add()}
          />
        </View>
      </View>
      {/* 描いた絵（透明な PNG）は、選んだ画像と同じ道筋で置く */}
      <DrawPad
        visible={drawing}
        target={STAMP_TARGET}
        owner={me}
        onClose={() => setDrawing(false)}
        onDone={(m) => {
          setDrawing(false);
          setPicked(m);
        }}
      />
    </View>
  );
}

export default function StampsScreen() {
  const canSign = useCanSign();
  const emojis = useMyLists((s) => s.emojis);
  const own = useOwnEmojiCodes();
  const remove = (code: string) =>
    Alert.alert(t(":{code}: を外しますか？", { code }), t("これまでの投稿やリアクションの絵は、そのまま残ります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("外す"),
        style: "destructive",
        onPress: async () => {
          try {
            await removeCustomEmoji(code);
            toast(t(":{code}: を外しました", { code }));
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          }
        },
      },
    ]);
  return (
    <ScreenFrame>
      <Window title={t("自分のスタンプ")} onClose={goBack}>
        <FlatList
          data={emojis}
          keyExtractor={(e) => e.shortcode}
          // 名前を打っているときも、1 回で「スタンプを足す」を押せるように
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="on-drag"
          numColumns={4}
          columnWrapperStyle={{ gap: 8 }}
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[12px] pb-[6px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                {t("好きな画像や、自分で描いた絵をスタンプにして、リアクション・投稿・DM で使えます。絵文字の一覧の「自分のスタンプ」に並びます")}
              </Txt>
              {/* 読み取り専用でも足す入り口は隠さない（押したら、わけとログインのしかたを出す） */}
              {canSign ? <AddForm /> : <Button icon="plus" label={t("スタンプを足す")} onPress={explainReadonly} />}
              {/* ほかの人の絵文字パックをさがして使う・自分のパックを作る（NIP-30 kind 30030） */}
              <Button icon="layers" label={t("絵文字パックをさがす・作る")} onPress={() => router.push("/emoji-packs")} />
              <Txt className="text-[13px] font-bold">{t("いまのスタンプ（{n}）", { n: emojis.length })}</Txt>
            </View>
          }
          renderItem={({ item }) => (
            <View className="flex-1 items-center gap-[4px] rounded-[16px] border border-line bg-panel py-[10px]" style={{ maxWidth: "24%" }}>
              <Image source={{ uri: item.url }} style={{ width: 48, height: 48 }} contentFit="contain" accessibilityLabel={`:${item.shortcode}:`} />
              <Txt tone="sub" className="text-[10.5px]" numberOfLines={1}>
                :{item.shortcode}:
              </Txt>
              {own.has(item.shortcode) && canSign ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t(":{code}: を外す", { code: item.shortcode })}
                  hitSlop={8}
                  onPress={() => remove(item.shortcode)}
                  className="h-[32px] w-[32px] items-center justify-center"
                >
                  <Icon name="trash" size={15} tone="sub" />
                </Pressable>
              ) : null}
            </View>
          )}
          ListEmptyComponent={
            <Txt tone="sub" className="text-[12.5px] leading-[19px]">
              {canSign ? t("まだありません。上の枠で画像を選ぶか、「描いて作る」で 1 つ目を作れます") : t("まだありません")}
            </Txt>
          }
        />
      </Window>
    </ScreenFrame>
  );
}
