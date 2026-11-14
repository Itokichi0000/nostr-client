// 絵文字パックの部品：一覧のカード・「使う」ボタン・作った人
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useCanSign } from "@/nostr/account";
import { packNaddr, setPackInUse, type EmojiPack } from "@/nostr/emojiPacks";
import { t } from "@/i18n";

export const packPath = (p: { pubkey: string; d: string }) => `/emoji-pack/${packNaddr(p)}`;

export function Author({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[5px]">
      <Avatar pubkey={pubkey} size={16} />
      <Txt tone="sub" className="shrink text-[11.5px]" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
    </View>
  );
}

/** 「使う」ボタン（押した瞬間に手ごたえ。一覧の書き換えは裏で） */
export function UsePackButton({ pack, inUse, size = "sm" }: { pack: EmojiPack; inUse: boolean; size?: "sm" | "md" }) {
  const canSign = useCanSign();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size={size}
      icon={inUse ? "check" : "plus"}
      variant={inUse ? "outline" : "primary"}
      label={busy ? "…" : inUse ? t("使っている") : t("使う")}
      accessibilityLabel={inUse ? t("「{title}」を使うのをやめる", { title: pack.title }) : t("「{title}」を使う", { title: pack.title })}
      disabled={busy}
      onPress={() => {
        if (!canSign) return explainReadonly();
        feedback.pop(!inUse);
        setBusy(true);
        setPackInUse(pack.coord, !inUse)
          .then(() => toast(inUse ? t("「{title}」を使うのをやめました", { title: pack.title }) : t("「{title}」を絵文字の一覧に足しました", { title: pack.title })))
          .catch((e: unknown) => {
            feedback.error();
            toast(e instanceof Error ? e.message : String(e), "error");
          })
          .finally(() => setBusy(false));
      }}
    />
  );
}

export function PackCard({ pack, users, inUse }: { pack: EmojiPack; users: number; inUse: boolean }) {
  const preview = pack.emojis.slice(0, 8);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={inUse ? t("絵文字パック「{title}」。{n} 個、使っている", { title: pack.title, n: pack.emojis.length }) : t("絵文字パック「{title}」。{n} 個", { title: pack.title, n: pack.emojis.length })}
      onPress={() => router.push(packPath(pack))}
      className="gap-[8px] rounded-[18px] border border-line bg-panel px-[12px] py-[11px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <View className="flex-row items-center gap-[10px]">
        <View className="h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-[12px] bg-soft">
          {pack.image || preview[0] ? (
            <Image source={pack.image ?? preview[0].url} style={{ width: 36, height: 36 }} contentFit="contain" transition={0} />
          ) : (
            <Icon name="smile" size={20} tone="accent" />
          )}
        </View>
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {pack.title}
          </Txt>
          <Author pubkey={pack.pubkey} />
        </View>
        <UsePackButton pack={pack} inUse={inUse} />
      </View>
      {preview.length > 0 ? (
        <View className="flex-row flex-wrap gap-[6px]">
          {preview.map((e) => (
            <Image key={e.shortcode} source={e.url} style={{ width: 30, height: 30 }} contentFit="contain" transition={0} accessibilityLabel={`:${e.shortcode}:`} />
          ))}
        </View>
      ) : null}
      <Txt tone="sub" className="text-[11.5px]">
        {t("{n} 個", { n: pack.emojis.length })}{users > 0 ? t(" · フォローの {n} 人が使っています", { n: users }) : ""}
        {pack.about ? ` · ${pack.about.slice(0, 50)}` : ""}
      </Txt>
    </Pressable>
  );
}

