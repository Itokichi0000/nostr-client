// プロフィールの編集の「見え方」：保存する前の内容で、プロフィールの上の部分をそのまま描く（自己紹介のリンク・絵文字・改行も）
import { useMemo } from "react";
import { ScrollView, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { NoteContent } from "@/components/note/NoteContent";
import { BadgeArt } from "@/components/ProfileBadges";
import { ProfileSky } from "@/components/ProfileView";
import { Txt } from "@/components/Txt";
import { displayName, shortLink, shortNpub } from "@/lib/format";
import { isHttpUrl } from "@/lib/openUrl";
import { birthdayText, isBirthdayToday, type Birthday } from "@/lib/profileExtras";
import type { Received } from "@/nostr/badges";
import { useNip05 } from "@/nostr/nip05";
import { AVATAR, EditableAvatar } from "./EditHeader";

function Chip({ icon, text, accent }: { icon: IconName; text: string; accent?: boolean }) {
  return (
    <View className="max-w-full flex-row items-center gap-[5px] rounded-full bg-chip px-[10px] py-[5px]">
      <Icon name={icon} size={13} tone={accent ? "accent" : "sub"} />
      <Txt tone={accent ? "accent" : "sub"} className="shrink text-[12px] font-bold" numberOfLines={1}>
        {text}
      </Txt>
    </View>
  );
}

export function ProfilePreview({
  pubkey,
  values,
  birthday,
  bot,
  badges,
}: {
  pubkey: string;
  values: Record<string, string>;
  birthday: Birthday | null;
  bot: boolean;
  badges: Received[];
}) {
  const v = (k: string) => (values[k] ?? "").trim();
  const nip05 = v("nip05");
  const verified = useNip05(pubkey, nip05 || undefined);
  const about = v("about");
  const aboutEvent = useMemo(() => ({ content: about, tags: [] }), [about]);
  const name = v("display_name") || v("name") || displayName(undefined, pubkey);
  const website = v("website");
  return (
    <View accessibilityLabel="プロフィールでの見え方">
      <ProfileSky banner={isHttpUrl(v("banner")) ? v("banner") : undefined} weekly={6} onPress={() => {}} />
      <View className="px-[16px] pb-[16px]">
        <View style={{ marginTop: -AVATAR / 2 }} className="flex-row">
          <EditableAvatar pubkey={pubkey} url={v("picture")} />
        </View>
        <View className="mt-[8px] gap-[3px]">
          <View className="flex-row flex-wrap items-center gap-x-[8px] gap-y-[4px]">
            <Txt round className="shrink text-[22px] leading-[29px]" numberOfLines={2}>
              {name}
            </Txt>
            {bot ? (
              <View className="flex-row items-center gap-[3px] rounded-[8px] bg-chip px-[7px] py-[2px]">
                <Icon name="server" size={11} tone="sub" />
                <Txt tone="sub" className="text-[11px] font-bold">
                  ボット
                </Txt>
              </View>
            ) : null}
          </View>
          {nip05 ? (
            <View className="flex-row items-center gap-[4px]">
              {verified ? <Icon name="check" size={14} tone="accent" weight={2.6} /> : null}
              <Txt tone={verified ? "accent" : "sub"} className="shrink text-[13px] font-bold" numberOfLines={1}>
                {nip05.replace(/^_@/, "")}
              </Txt>
            </View>
          ) : null}
        </View>
        {about ? (
          <View className="mt-[10px]">
            <NoteContent event={aboutEvent} />
          </View>
        ) : (
          <Txt tone="sub" className="mt-[10px] text-[13px]">
            （自己紹介はまだありません）
          </Txt>
        )}
        {badges.length > 0 ? (
          <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 10 }} contentContainerStyle={{ gap: 8 }}>
            {badges.map((r) => (
              <View key={r.badge.coord} className="items-center gap-[3px]" style={{ width: 58 }}>
                <BadgeArt badge={r.badge} size={44} />
                <Txt tone="sub" className="text-center text-[10.5px]" numberOfLines={1} style={{ width: 58 }}>
                  {r.badge.name}
                </Txt>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <View className="mt-[10px] flex-row flex-wrap gap-[6px]">
          {website ? <Chip icon="globe" text={shortLink(website, 28)} accent /> : null}
          {v("lud16") ? <Chip icon="zap" text={v("lud16")} /> : null}
          {birthday ? <Chip icon="calendar" text={isBirthdayToday(birthday) ? "今日が誕生日 🎉" : birthdayText(birthday)} accent={isBirthdayToday(birthday)} /> : null}
          <Chip icon="copy" text={shortNpub(pubkey)} />
        </View>
      </View>
    </View>
  );
}
