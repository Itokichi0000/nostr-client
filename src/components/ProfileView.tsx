import { NDKKind } from "@nostr-dev-kit/ndk";
import { useEvent, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";

import { displayName, formatNumber, npubOf, shortLink } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { ndk } from "@/nostr/ndk";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { Avatar } from "./Avatar";
import { DashedLine } from "./DashedLine";
import { Icon } from "./icons/Icon";
import { NoteContent } from "./note/NoteContent";
import { NoteList } from "./NoteList";
import { toast } from "./overlay/Toast";
import { Txt } from "./Txt";

/** NIP-05 の確認結果（同じ組み合わせは 1 回だけ確かめる） */
const nip05Results = new Map<string, boolean | null>();

function useNip05(pubkey: string, nip05: string | undefined): boolean | null | undefined {
  const key = `${pubkey}:${nip05}`;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!nip05 || nip05Results.has(key)) return;
    let alive = true;
    ndk
      .getUser({ pubkey })
      .validateNip05(nip05)
      .catch(() => null)
      .then((ok) => {
        nip05Results.set(key, ok);
        if (alive) setTick((t) => t + 1);
      });
    return () => {
      alive = false;
    };
  }, [key, nip05, pubkey]);
  return nip05 ? nip05Results.get(key) : undefined;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function InfoRow({ icon, text, onPress }: { icon: "globe" | "zap"; text: string; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? "link" : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="flex-row items-center gap-[6px]"
    >
      <Icon name={icon} size={16} tone="dim" />
      <Txt tone={onPress ? "encre" : "dim"} className="shrink text-[12px]" numberOfLines={1}>
        {text}
      </Txt>
    </Pressable>
  );
}

function ProfileHeader({ pubkey, actions, heading }: { pubkey: string; actions?: ReactNode; heading?: ReactNode }) {
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const banner = str(profile?.banner);
  const website = str(profile?.website);
  const lud16 = str(profile?.lud16);
  const nip05 = str(profile?.nip05);
  const verified = useNip05(pubkey, nip05);
  const about = str(profile?.about);
  const aboutEvent = useMemo(() => ({ content: about ?? "", tags: [] }), [about]);

  // その人のフォロー一覧（kind 3）：フォロー数と、自分をフォローしているか
  const contacts = useEvent({ kinds: [NDKKind.Contacts], authors: [pubkey] }, undefined, [pubkey]);
  const following = useMemo(
    () => contacts?.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]) ?? [],
    [contacts],
  );
  const followsMe = !!me && me !== pubkey && following.includes(me);

  const copyNpub = () => Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"));

  return (
    <View>
      {heading}
      {banner ? (
        <View className="h-[88px] border-b-2 border-line bg-grid">
          <Image source={banner} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={0} />
        </View>
      ) : null}
      <View className="gap-[10px] px-[12px] pb-[12px] pt-[10px]">
        <View className="flex-row items-end gap-[12px]" style={banner ? { marginTop: -36 } : undefined}>
          <Avatar pubkey={pubkey} size={64} border="encre" />
          <View className="flex-1 gap-[2px] pb-[2px]">
            <Txt tone="encre" className="text-[18px]" numberOfLines={1}>
              {name}
            </Txt>
            {nip05 ? (
              <View className="flex-row items-center gap-[4px]">
                {verified ? <Icon name="check" size={12} tone="encre" /> : null}
                <Txt
                  tone="dim"
                  className="shrink text-[12px]"
                  numberOfLines={1}
                  style={verified === false ? { textDecorationLine: "line-through" } : undefined}
                  accessibilityLabel={`NIP-05 ${nip05}${verified ? "、確認済み" : verified === false ? "、確認できません" : ""}`}
                >
                  {nip05.replace(/^_@/, "")}
                </Txt>
              </View>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="npub をコピー"
          onPress={copyNpub}
          className="flex-row items-center gap-[6px]"
        >
          <Txt tone="dim" className="flex-1 text-[11px]" numberOfLines={1} ellipsizeMode="middle">
            {npub}
          </Txt>
          <Icon name="copy" size={12} tone="dim" />
        </Pressable>
        {about ? <NoteContent event={aboutEvent} collapse /> : null}
        {website || lud16 ? (
          <View className="gap-[4px]">
            {website ? (
              <InfoRow
                icon="globe"
                text={shortLink(website)}
                onPress={() =>
                  Linking.openURL(/^https?:\/\//.test(website) ? website : `https://${website}`).catch(() => {})
                }
              />
            ) : null}
            {lud16 ? <InfoRow icon="zap" text={lud16} /> : null}
          </View>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-[10px]">
          {contacts ? (
            <Txt tone="dim" className="text-[12px]">
              フォロー <Txt className="text-[12px]">{formatNumber(following.length)}</Txt>
            </Txt>
          ) : null}
          {followsMe ? (
            <View className="border border-dim px-[5px]">
              <Txt tone="dim" className="text-[11px]">
                フォローされています
              </Txt>
            </View>
          ) : null}
        </View>
        {actions ? <View className="flex-row flex-wrap gap-[6px]">{actions}</View> : null}
      </View>
      <DashedLine />
    </View>
  );
}

/** プロフィールと、その人の投稿一覧 */
export function ProfileView({
  pubkey,
  actions,
  heading,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
}) {
  const feed = useNoteFeed({ kinds: [NDKKind.Text, NDKKind.Repost], authors: [pubkey] }, pubkey);

  return <NoteList feed={feed} header={<ProfileHeader pubkey={pubkey} actions={actions} heading={heading} />} />;
}
