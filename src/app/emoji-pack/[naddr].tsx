// 絵文字パック（NIP-30 kind 30030）を開く：中の絵文字が並び、「使う」で自分の一覧（kind 10030）に a タグで入る。
// 1 つだけほしいときは、絵文字を押して自分のスタンプに足す。自分のパックなら、名前を変える・絵文字を足す・消す・パックを消す
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { openAddEmojiSheet } from "@/components/emoji/addEmojiSheet";
import { Author, UsePackButton } from "@/components/emoji/PackParts";
import { Icon } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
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
import {
  addEmojiToMyList,
  addEmojiToPack,
  coordFromParam,
  deletePack,
  packNaddr,
  removeEmojiFromPack,
  renamePack,
  setPackImage,
  SHORTCODE,
  useMyPackRefs,
  usePack,
  type EmojiPack,
  type PackEmoji,
} from "@/nostr/emojiPacks";
import { t } from "@/i18n";

const run = (fn: () => Promise<unknown>, done: string) =>
  fn()
    .then(() => toast(done))
    .catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });

/** 自分のパックに絵文字を足す（画像を選ぶ → 置き場所に上げる → 名前を付けて足す） */
function AddEmojiForm({ pack }: { pack: EmojiPack }) {
  const server = usePrefs((s) => s.mediaServer);
  const [picked, setPicked] = useState<PickedMedia | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const add = async () => {
    if (!picked) return toast(t("画像を選んでください"), "error");
    const code = name.trim() || `emoji_${pack.emojis.length + 1}`;
    if (!SHORTCODE.test(code)) return toast(t("名前は英数字と _ と - だけにしてください"), "error");
    setBusy(t("画像を置いています…"));
    try {
      const up = await uploadMedia(picked, server);
      setBusy(t("パックに入れています…"));
      await addEmojiToPack(pack.d, code, up.url);
      feedback.sent();
      toast(t(":{code}: をパックに足しました", { code }));
      setPicked(null);
      setName("");
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <View className="gap-[10px] rounded-[20px] bg-soft p-[12px]">
      <Txt className="text-[13px] font-bold">{t("絵文字を足す")}</Txt>
      <View className="flex-row items-center gap-[12px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={picked ? t("絵文字の画像を選び直す") : t("絵文字の画像を選ぶ")}
          onPress={async () => {
            try {
              const img = (await pickMedia()).find((m) => m.mime.startsWith("image/"));
              if (img) setPicked(img);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            }
          }}
          className="h-[64px] w-[64px] items-center justify-center overflow-hidden rounded-[14px] border-accent/50 bg-panel"
          style={{ borderWidth: picked ? 0 : 1.5, borderStyle: "dashed" }}
        >
          {picked ? <Image source={{ uri: picked.uri }} style={{ width: 64, height: 64 }} contentFit="contain" /> : <Icon name="image-plus" size={22} tone="accent" />}
        </Pressable>
        <View className="flex-1 gap-[4px]">
          <TextField
            value={name}
            onChangeText={(v) => setName(v.replace(/[^A-Za-z0-9_-]/g, ""))}
            placeholder={t("名前（英数字と _ -。例：{example}）", { example: `emoji_${pack.emojis.length + 1}` })}
            accessibilityLabel={t("絵文字の名前")}
            autoCapitalize="none"
            maxLength={40}
            keyboardType="ascii-capable"
          />
          <Txt tone="sub" className="text-[11.5px] leading-[16px]">
            {t("正方形・背景が透明な画像がきれいです")}
          </Txt>
        </View>
      </View>
      <Button variant="primary" icon="plus" label={busy ?? t("パックに足す")} disabled={!!busy} onPress={() => void add()} />
    </View>
  );
}

function RenameForm({ pack, onDone }: { pack: EmojiPack; onDone: () => void }) {
  const [title, setTitle] = useState(pack.title);
  const [about, setAbout] = useState(pack.about);
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
      <TextField value={title} onChangeText={setTitle} placeholder={t("パックの名前")} accessibilityLabel={t("パックの新しい名前")} maxLength={60} />
      <TextField value={about} onChangeText={setAbout} placeholder={t("どんなパックか")} accessibilityLabel={t("パックの新しい説明")} maxLength={300} />
      <View className="flex-row gap-[8px]">
        <Button label={t("やめる")} onPress={onDone} disabled={busy} />
        <Button
          variant="primary"
          icon="check"
          label={busy ? t("保存しています…") : t("保存")}
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            await run(() => renamePack(pack.d, title, about), t("名前を変えました"));
            setBusy(false);
            onDone();
          }}
        />
      </View>
    </View>
  );
}

function EmojiCell({ e, onPress }: { e: PackEmoji; onPress: () => void }) {
  // 4 つずつ並べる（数が少ないときも、1 つが横に広がらないように）
  return (
    <View style={{ flex: 1, maxWidth: "24%" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`:${e.shortcode}:`}
        onPress={onPress}
        className="items-center gap-[4px] rounded-[16px] border border-line bg-panel py-[10px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        <Image source={e.url} style={{ width: 44, height: 44 }} contentFit="contain" transition={0} />
        <Txt tone="sub" className="px-[4px] text-[10.5px]" numberOfLines={1}>
          :{e.shortcode}:
        </Txt>
      </Pressable>
    </View>
  );
}

export default function EmojiPackScreen() {
  const { naddr } = useLocalSearchParams<{ naddr: string }>();
  const coord = useMemo(() => (typeof naddr === "string" ? coordFromParam(naddr) : null), [naddr]);
  const pack = usePack(coord);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const inUse = useMyPackRefs().includes(coord ?? "");
  const [renaming, setRenaming] = useState(false);
  const mine = !!pack && pack.pubkey === me && canSign;

  const pressEmoji = (e: PackEmoji) => {
    if (!pack) return;
    if (!mine) return openAddEmojiSheet([e]);
    openSheet({
      title: `:${e.shortcode}:`,
      items: [
        { label: t("パックの表紙にする"), icon: "image", onPress: () => void run(() => setPackImage(pack.d, e.url), t("表紙にしました")) },
        { label: t("自分のスタンプにも足す"), icon: "smile", onPress: () => void run(() => addEmojiToMyList(e), t(":{code}: を自分のスタンプに足しました", { code: e.shortcode })) },
        {
          label: t("このパックから消す"),
          icon: "trash",
          tone: "hot",
          onPress: () => void run(() => removeEmojiFromPack(pack.d, e.shortcode), t(":{code}: をパックから消しました", { code: e.shortcode })),
        },
      ],
    });
  };

  const remove = () =>
    pack &&
    Alert.alert(t("「{title}」を消しますか？", { title: pack.title }), t("削除の依頼を送ります。リレーによっては残ることがあります。これまでのリアクションの絵は、そのまま残ります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: () => {
          void deletePack(pack)
            .then(() => {
              toast(t("パックを消しました"));
              goBack();
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    ]);

  if (!coord)
    return (
      <ScreenFrame>
        <Window title={t("絵文字パック")} onClose={goBack}>
          <EmptyState title={t("このパックは開けません")} body={t("リンクの形が正しくありません")} />
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <Window title={pack?.title ?? t("絵文字パック")} onClose={goBack}>
        <FlatList
          data={pack?.emojis ?? []}
          keyExtractor={(e) => e.shortcode}
          numColumns={4}
          columnWrapperStyle={{ gap: 8 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ padding: 14, gap: 8 }}
          initialNumToRender={24}
          ListHeaderComponent={
            pack ? (
              <View className="gap-[12px] pb-[6px]">
                <View className="flex-row items-center gap-[12px]">
                  <View className="h-[64px] w-[64px] items-center justify-center overflow-hidden rounded-[18px] bg-soft">
                    {pack.image || pack.emojis[0] ? (
                      <Image source={pack.image ?? pack.emojis[0].url} style={{ width: 52, height: 52 }} contentFit="contain" transition={0} />
                    ) : (
                      <Icon name="smile" size={26} tone="accent" />
                    )}
                  </View>
                  <View className="flex-1 gap-[4px]">
                    <Txt round className="text-[18px]" numberOfLines={2}>
                      {pack.title}
                    </Txt>
                    <Pressable accessibilityRole="link" accessibilityLabel={t("作った人のプロフィール")} onPress={() => router.push(`/user/${pack.pubkey}`)}>
                      <Author pubkey={pack.pubkey} />
                    </Pressable>
                    <Txt tone="sub" className="text-[11.5px]">
                      {t("絵文字 {n} 個", { n: pack.emojis.length })}
                    </Txt>
                  </View>
                </View>
                {pack.about ? (
                  <Txt className="text-[13.5px] leading-[20px]">{pack.about}</Txt>
                ) : null}
                <View className="flex-row flex-wrap gap-[8px]">
                  <UsePackButton pack={pack} inUse={inUse} size="md" />
                  <Button
                    icon="link"
                    label={t("リンクをコピー")}
                    onPress={() => {
                      void Clipboard.setStringAsync(`nostr:${packNaddr(pack)}`).then(() => toast(t("パックのリンクをコピーしました。投稿に貼ると、ほかの人も開けます")));
                    }}
                  />
                </View>
                {mine ? (
                  <>
                    {renaming ? <RenameForm pack={pack} onDone={() => setRenaming(false)} /> : <Button icon="edit" label={t("名前と説明を変える")} onPress={() => setRenaming(true)} />}
                    <AddEmojiForm pack={pack} />
                  </>
                ) : null}
                <Txt tone="sub" className="text-[12px] leading-[18px]">
                  {mine ? t("絵文字を押すと、表紙にする・パックから消す などができます") : t("1 つだけほしいときは、絵文字を押すと自分のスタンプに足せます")}
                </Txt>
              </View>
            ) : null
          }
          renderItem={({ item }) => <EmojiCell e={item} onPress={() => pressEmoji(item)} />}
          ListEmptyComponent={
            pack === undefined ? (
              <SkeletonRows count={2} />
            ) : pack === null ? (
              <EmptyState title={t("パックが見つかりません")} body={t("消されたか、つながっているリレーにありません")} />
            ) : (
              <EmptyState title={t("まだ絵文字がありません")} body={mine ? t("上の「絵文字を足す」から入れられます") : undefined} />
            )
          }
          ListFooterComponent={
            mine ? (
              <View className="pt-[18px]">
                <Button icon="trash" label={t("このパックを消す")} onPress={remove} />
              </View>
            ) : null
          }
        />
      </Window>
    </ScreenFrame>
  );
}
