// DM の吹き出しの下に出すカード：送られてきた投稿（X の「ダイレクトメッセージで送る」のように、中身ごと出す）・記事・プロフィール・リンクのプレビュー
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { AddressCard, LinkPreviewCard, QuoteCard } from "@/components/note/NoteContent";
import { useHandle } from "@/components/note/NoteRow";
import { BodyText, Txt } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { t } from "@/i18n";

/** 投稿・記事の参照（吹き出しの文から抜き出したもの） */
export type DmEmbed = { type: "note"; id: string; ref: string } | { type: "address"; naddr: string };

/** 送られてきたプロフィール（nostr:npub・nprofile だけのメッセージ） */
export function DmProfileCard({ pubkey, onLongPress }: { pubkey: string; onLongPress?: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const handle = useHandle(profile as Record<string, unknown> | undefined, pubkey);
  const about = typeof profile?.about === "string" ? profile.about.trim() : "";
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{name} のプロフィールを開く", { name })}
      onPress={() => router.push(`/user/${pubkey}`)}
      onLongPress={onLongPress}
      delayLongPress={350}
      className="gap-[8px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
    >
      <View className="flex-row items-center gap-[10px]">
        <Avatar pubkey={pubkey} size={44} />
        <View className="flex-1 gap-[1px]">
          <Txt className="text-[15px] font-bold" numberOfLines={1}>
            {name}
          </Txt>
          {handle ? (
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {handle}
            </Txt>
          ) : null}
        </View>
      </View>
      {about ? (
        <BodyText size="sm" numberOfLines={3}>
          {about}
        </BodyText>
      ) : null}
      <Txt tone="accent" className="text-[12.5px] font-bold">
        {t("プロフィールを見る ›")}
      </Txt>
    </Pressable>
  );
}

/** 吹き出しの下のカードをまとめて出す（幅は吹き出しと同じくらいに抑える） */
export function DmEmbeds({
  embeds,
  profile,
  link,
  onLongPress,
}: {
  embeds: DmEmbed[];
  profile?: string | null;
  link?: string | null;
  onLongPress?: () => void;
}) {
  if (embeds.length === 0 && !profile && !link) return null;
  return (
    <View className="gap-[6px]" style={{ width: 280, maxWidth: "100%" }}>
      {profile ? <DmProfileCard pubkey={profile} onLongPress={onLongPress} /> : null}
      {embeds.map((e) =>
        e.type === "note" ? (
          <QuoteCard key={e.id} id={e.id} refId={e.ref} depth={0} onLongPress={onLongPress} />
        ) : (
          <AddressCard key={e.naddr} naddr={e.naddr} onLongPress={onLongPress} />
        ),
      )}
      {link ? <LinkPreviewCard url={link} /> : null}
    </View>
  );
}
