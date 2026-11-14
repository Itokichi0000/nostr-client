// プロフィールの編集の「見え方」：保存する前の内容で、プロフィールの上の部分をそのまま描く（自己紹介のリンク・絵文字・改行も）
import { useMemo } from "react";
import { ScrollView, View } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { NoteContent } from "@/components/note/NoteContent";
import { BadgeArt } from "@/components/ProfileBadges";
import { ProfileLayout, type ProfileModel } from "@/components/profile/ProfileLayouts";
import { Txt } from "@/components/Txt";
import { displayName, shortLink, shortNpub } from "@/lib/format";
import { isHttpUrl } from "@/lib/openUrl";
import { birthdayText, isBirthdayToday, type Birthday } from "@/lib/profileExtras";
import type { Received } from "@/nostr/badges";
import { useNip05 } from "@/nostr/nip05";
import type { ProfileLayoutId } from "@/lib/profileLayout";
import { AccentScope } from "@/theme/ThemeProvider";
import type { AccentId } from "@/theme/themes";
import { EditableAvatar } from "./EditHeader";
import { t } from "@/i18n";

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
  layout,
  accent,
}: {
  pubkey: string;
  values: Record<string, string>;
  birthday: Birthday | null;
  bot: boolean;
  badges: Received[];
  /** 選んでいるプロフィールの形（本物と同じ部品で描く） */
  layout: ProfileLayoutId;
  /** 名刺の色 */
  accent: AccentId | null;
}) {
  const v = (k: string) => (values[k] ?? "").trim();
  const nip05 = v("nip05");
  const verified = useNip05(pubkey, nip05 || undefined);
  const about = v("about");
  const aboutEvent = useMemo(() => ({ content: about, tags: [] }), [about]);
  const name = v("display_name") || v("name") || displayName(undefined, pubkey);
  const website = v("website");
  const body = (align: "center" | "left") => (
    <>
      {about ? (
        <View className="mt-[10px] w-full">
          <NoteContent event={aboutEvent} />
        </View>
      ) : (
        <Txt tone="sub" className={`mt-[10px] text-[13px] ${align === "center" ? "text-center" : ""}`}>
          {t("（自己紹介はまだありません）")}
        </Txt>
      )}
      {badges.length > 0 ? (
        <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 10, alignSelf: "stretch" }} contentContainerStyle={{ gap: 8 }}>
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
      <View className={`mt-[10px] flex-row flex-wrap gap-[6px] ${align === "center" ? "justify-center" : ""}`}>
        {website ? <Chip icon="globe" text={shortLink(website, 28)} accent /> : null}
        {v("lud16") ? <Chip icon="zap" text={v("lud16")} /> : null}
        {birthday ? <Chip icon="calendar" text={isBirthdayToday(birthday) ? t("今日が誕生日 🎉") : birthdayText(birthday)} accent={isBirthdayToday(birthday)} /> : null}
        <Chip icon="copy" text={shortNpub(pubkey)} />
      </View>
    </>
  );
  const model: ProfileModel = {
    pubkey,
    name,
    bot,
    nip05: nip05 || undefined,
    verified,
    banner: isHttpUrl(v("banner")) ? v("banner") : undefined,
    weekly: 6,
    avatar: (size) => <EditableAvatar pubkey={pubkey} url={v("picture")} size={size} />,
    stats: [
      { key: "weekly", value: "6", label: t("今週の投稿"), a11y: t("今週の投稿") },
      { key: "following", value: "–", label: t("フォロー中"), a11y: t("フォロー中") },
      { key: "followers", value: <Icon name="users" size={20} tone="accent" />, label: t("フォロワー"), a11y: t("フォロワー") },
    ],
    body,
  };
  return (
    <View accessibilityLabel={t("プロフィールでの見え方")} pointerEvents="none">
      <AccentScope accent={accent}>
        <View className="bg-page pb-[14px]">
          <ProfileLayout layout={layout} model={model} />
        </View>
      </AccentScope>
    </View>
  );
}
