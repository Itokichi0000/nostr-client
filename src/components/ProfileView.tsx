import { NDKKind, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { useNow } from "@/lib/clock";
import { parseContent } from "@/lib/content";
import { displayName, formatNumber, hashList, npubOf, shortLink, shortNpub } from "@/lib/format";
import { isHttpUrl, openUrl } from "@/lib/openUrl";
import { birthdayText, isBirthdayToday, isBot, parseBirthday } from "@/lib/profileExtras";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useSvgId } from "@/lib/svgId";
import { useAccount } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { useKnownFollowers } from "@/nostr/knownFollowers";
import { usePreloadProfiles } from "@/nostr/directory";
import { closePersonNote, MAX_NOTE, openPersonNote, savePersonNote, usePersonNote, usePersonNotes } from "@/lib/personNotes";
import { useLikedNoteIds } from "@/nostr/likes";
import { useStoryRings } from "@/nostr/stories";
import { fetchStatus, useStatus } from "@/nostr/status";
import { useFetchEvent } from "@/nostr/eventCache";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { useMuteState } from "@/nostr/mute";
import { AccentScope, useTheme } from "@/theme/ThemeProvider";
import { cardColorOf } from "@/lib/cardColor";
import { CardBack, FlipCard } from "./profile/CardBack";
import { Connection, Identities, NoroshiRecord, StampShelf, TopicTags } from "./profile/CardParts";
import { Avatar } from "./Avatar";
import { Diary } from "./Diary";
import { Loading } from "./Cursor";
import { FeedTabs } from "./home/FeedTabs";
import { Ringed, ringKind } from "./home/StoriesBar";
import { Icon, type IconName } from "./icons/Icon";
import { ImageViewer, type Img } from "./note/Gallery";
import { NoteContent, QuoteCard } from "./note/NoteContent";
import { skyAt } from "@/lib/sky";
import { useNip05 } from "@/nostr/nip05";
import { NoteList } from "./NoteList";
import { ProfileBadges } from "./ProfileBadges";
import { toast } from "./overlay/Toast";
import { BodyText, Txt } from "./Txt";
import { TextField } from "./TextField";
import { Button } from "./Button";
import { ListGuard } from "@/components/ListGuard";
import { IMAGE_FADE_MS } from "@/lib/imageFade";

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** プロフィールの上の、丸いアイコンだけのボタン（DM・Zap・共有・⋯ など。名前の横に並べる） */
export function ProfileIconButton({
  icon,
  label,
  onPress,
  tone = "chip",
  dim,
  hint,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  tone?: "chip" | "soft";
  /** 読み取り専用などで、押すとわけを出すもの（薄く見せる） */
  dim?: boolean;
  hint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      hitSlop={4}
      className={`h-[36px] w-[36px] items-center justify-center rounded-full border border-line ${tone === "soft" ? "bg-soft" : "bg-panel"}`}
      style={({ pressed }) => ({ opacity: dim ? 0.45 : pressed ? 0.6 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}
    >
      <Icon name={icon} size={17} tone={tone === "soft" ? "accent" : "fg"} />
    </Pressable>
  );
}

/** ウェブサイト・Lightning アドレス・npub などの小さな札 */
function Chip({ icon, text, onPress, label, accent }: { icon: IconName; text?: string; onPress?: () => void; label?: string; accent?: boolean }) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={label ?? text}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={4}
      className="max-w-full flex-row items-center gap-[5px] rounded-full bg-chip px-[10px] py-[5px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={13} tone={accent ? "accent" : "sub"} />
      {text ? (
        <Txt tone={accent ? "accent" : "sub"} className="shrink text-[12px] font-bold" numberOfLines={1}>
          {text}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** 数の並び（フォロー中・フォロワー・今週の投稿・足あと）の 1 マス */
function Stat({ value, label, onPress, a11y, badge }: { value: ReactNode; label: string; onPress?: () => void; a11y: string; badge?: number }) {
  return (
    <Pressable
      accessibilityRole={onPress ? "link" : undefined}
      accessibilityLabel={a11y}
      disabled={!onPress}
      onPress={onPress}
      className="flex-1 items-center gap-[1px] py-[9px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View className="flex-row items-center gap-[4px]">
        {typeof value === "string" ? (
          <Txt round className="text-[17px]">
            {value}
          </Txt>
        ) : (
          value
        )}
        {badge ? (
          <View className="min-w-[17px] items-center rounded-full bg-hot px-[5px] py-[1px]">
            <Txt tone="panel" className="text-[10px] font-bold">
              {badge > 99 ? "99+" : badge}
            </Txt>
          </View>
        ) : null}
      </View>
      <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

type Tab = "notes" | "replies" | "media" | "likes" | "diary";
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "notes", label: "投稿", icon: "pencil" },
  { id: "replies", label: "返信", icon: "reply" },
  { id: "media", label: "画像", icon: "image" },
  { id: "likes", label: "いいね", icon: "heart" },
  { id: "diary", label: "日記", icon: "calendar" },
];

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;
/** 「投稿」タブ：返信を除く（リポストは出す） */
const notReply = (e: NDKEvent) => isRepost(e) || !getReplyTag(e);
/** 「返信」タブ：返信だけ */
const onlyReply = (e: NDKEvent) => !isRepost(e) && !!getReplyTag(e);

/** その人の丘とけむり（のろし台）。バナー画像がなければ空と丘を描き、今週の投稿が多いほどけむりが高い */
export function ProfileSky({ banner, weekly, onPress }: { banner?: string; weekly: number; onPress: () => void }) {
  const H = 140;
  const { colors } = useTheme();
  const now = useNow();
  const sky = useMemo(() => skyAt(new Date(now * 1000)), [now]);
  const puffs = Math.min(8, Math.ceil(weekly / 3));
  const gid = useSvgId("psky");
  return (
    <Pressable
      accessibilityRole={banner ? "imagebutton" : undefined}
      accessibilityLabel={banner ? "バナー画像を拡大" : `今週 ${weekly} 件の投稿`}
      disabled={!banner}
      onPress={onPress}
      style={{ height: H }}
      className="overflow-hidden bg-chip"
    >
      {banner ? (
        <Image source={banner} style={{ width: "100%", height: "100%" }} contentFit="cover" transition={IMAGE_FADE_MS} />
      ) : (
        <Svg width="100%" height={H} viewBox="0 0 390 150" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              {sky.stops.map((c, i) => (
                <Stop key={c} offset={i / (sky.stops.length - 1)} stopColor={c} />
              ))}
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={390} height={150} fill={`url(#${gid})`} />
          {Array.from({ length: puffs }, (_, i) => (
            <Circle key={i} cx={262 + Math.sin(i * 1.3) * 6} cy={100 - i * 12} r={4 + i * 1.4} fill="#f6efff" opacity={0.85 - i * 0.08} />
          ))}
          <Path d="M0 128 Q120 96 262 108 Q330 114 390 98 V150 H0Z" fill={sky.mid} />
          <Path d="M262 98 C269 106 269 113 262 117 C255 113 255 106 262 98Z" fill="#ff8a3d" />
          <Path d="M262 107 C265 110 265 113 262 116 C259 113 259 110 262 107Z" fill="#ffd166" />
          <Path d="M0 142 Q160 130 390 144 V150 H0Z" fill={colors.panel} />
        </Svg>
      )}
    </Pressable>
  );
}

/** 自分だけのメモ（Mastodon の個人用メモ）。あるときだけ出し、押すと書き直す。書く欄は「⋯」→「メモを書く」でも開く */
function PersonNoteCard({ pubkey }: { pubkey: string }) {
  const note = usePersonNote(pubkey);
  const editing = usePersonNotes((s) => s.editing === pubkey);
  const [draft, setDraft] = useState("");
  const [wasEditing, setWasEditing] = useState(false);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) setDraft(note);
  }
  if (editing)
    return (
      <View className="gap-[8px] rounded-[14px] border border-accent/40 bg-soft px-[12px] py-[10px]">
        <View className="flex-row items-center gap-[6px]">
          <Icon name="edit" size={13} tone="accent" />
          <Txt tone="accent" className="flex-1 text-[12px] font-bold">
            自分だけのメモ（相手には見えません）
          </Txt>
          <Txt tone="sub" className="text-[11px]">
            {draft.length} / {MAX_NOTE}
          </Txt>
        </View>
        <TextField
          value={draft}
          onChangeText={(t) => setDraft(t.slice(0, MAX_NOTE))}
          placeholder="どこで知り合ったか・呼び方など"
          accessibilityLabel="自分だけのメモ"
          multiline
          autoFocus
        />
        <View className="flex-row justify-end gap-[8px]">
          <Button size="sm" label="やめる" onPress={closePersonNote} />
          <Button
            size="sm"
            variant="primary"
            icon="check"
            label="メモを残す"
            onPress={() => {
              savePersonNote(pubkey, draft);
              toast(draft.trim() ? "メモを残しました（この端末だけ）" : "メモを消しました");
            }}
          />
        </View>
      </View>
    );
  if (!note) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`自分だけのメモ：${note}。押すと書き直す`}
      onPress={() => openPersonNote(pubkey)}
      className="flex-row items-start gap-[8px] rounded-[14px] bg-soft px-[12px] py-[9px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="edit" size={13} tone="accent" />
      <View className="flex-1 gap-[2px]">
        <Txt tone="accent" className="text-[11px] font-bold">
          自分だけのメモ
        </Txt>
        <BodyText size="sm">{note}</BodyText>
      </View>
    </Pressable>
  );
}

/** 「〇〇、〇〇 ほか N 人がフォローしています」（自分のフォローの人のうち、この人をフォローしている人）。押すとフォロワーの一覧 */
function KnownFollowers({ pubkey }: { pubkey: string }) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const people = useKnownFollowers(pubkey, me, follows);
  const shown = people.slice(0, 3);
  usePreloadProfiles(shown);
  const profiles = useUserProfilesStore((s) => s.profiles);
  if (people.length === 0) return null;
  const names = people.slice(0, 2).map((p) => displayName(profiles.get(p), p));
  const rest = people.length - names.length;
  const text = `${names.join("、")}${rest > 0 ? ` ほか ${formatNumber(rest)} 人` : ""} がフォローしています`;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`あなたがフォローしている ${text}。フォロワーを見る`}
      onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } })}
      className="flex-row items-center gap-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View className="flex-row" style={{ width: 20 + (shown.length - 1) * 14 }}>
        {shown.map((p, i) => (
          <View key={p} className="absolute rounded-full border-2 border-panel" style={{ left: i * 14 }}>
            <Avatar pubkey={p} size={20} />
          </View>
        ))}
        <View style={{ height: 24 }} />
      </View>
      <Txt tone="sub" className="flex-1 text-[12.5px] leading-[17px]" numberOfLines={2}>
        {text}
      </Txt>
    </Pressable>
  );
}

function ProfileHeader({
  pubkey,
  actions,
  heading,
  tab,
  onTab,
  weekly,
  ids,
  events,
  cardBack,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  tab: Tab;
  onTab: (t: Tab) => void;
  weekly: number;
  ids: string[];
  /** その人の読み込んだ投稿（よく話すこと） */
  events: NDKEvent[];
  /** true になったら名刺を裏返す（マイページの「自分の名刺も見せる」） */
  cardBack?: boolean;
}) {
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  const banner = isHttpUrl(profile?.banner) ? profile.banner : undefined;
  const website = str(profile?.website);
  const lud16 = str(profile?.lud16);
  const nip05 = str(profile?.nip05);
  const verified = useNip05(pubkey, nip05);
  const about = str(profile?.about);
  const birthday = parseBirthday((profile as Record<string, unknown> | undefined)?.birthday);
  const bot = isBot((profile as Record<string, unknown> | undefined)?.bot);
  const aboutEvent = useMemo(() => ({ content: about ?? "", tags: [] }), [about]);
  const [bannerOpen, setBannerOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const picture = isHttpUrl(profile?.picture) ? profile.picture : undefined;
  const isMe = pubkey === me;
  const newFootprints = useNewFootprints(isMe ? me : null);

  // その人のフォロー一覧（kind 3）：フォロー数と、自分をフォローしているか
  const fetchedContacts = useFetchEvent({ kinds: [NDKKind.Contacts], authors: [pubkey] });
  // 自分のときはログイン中に購読し続けているものを使う（フォローしたらすぐ数が変わる）
  const myContacts = useNDKSessionEvent(NDKKind.Contacts);
  const contacts = isMe && myContacts ? myContacts : fetchedContacts;
  const following = useMemo(
    () => contacts?.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1]) ?? [],
    [contacts],
  );
  const followsMe = !!me && !isMe && following.includes(me);

  // けむり（ストーリー）があれば、アイコンのまわりに輪。押すとけむりを見る
  const follows = useFollows();
  const ringAuthors = useMemo(() => new Set([...follows, ...(me ? [me] : [])]), [follows, me]);
  // けむりをミュートした人でも、プロフィールではけむりの輪を出す（開きに来た人なので）
  const ring = useStoryRings(ringAuthors, true).find((r) => r.pubkey === pubkey);

  // 空の合図（NIP-38）。フォローしていない人は、開いたときに取りに行く
  const status = useStatus(pubkey);
  useEffect(() => fetchStatus(pubkey), [pubkey]);

  const copyNpub = () => Clipboard.setStringAsync(npub).then(() => toast("npub をコピーしました"));

  // 4 名刺の色（本人がプロフィールに書いたもの）
  const cardColor = cardColorOf(profile);
  // 10 名刺のうら。外から「裏返して」と言われたら（マイページの「自分の名刺も見せる」）裏返す
  const [back, setBack] = useState(!!cardBack);
  const [askedBack, setAskedBack] = useState(cardBack);
  if (cardBack !== askedBack) {
    setAskedBack(cardBack);
    if (cardBack) setBack(true);
  }

  return (
    <AccentScope accent={cardColor}>
      {heading}
      <ProfileSky banner={banner} weekly={weekly} onPress={() => setBannerOpen(true)} />
      <FlipCard
        back={back}
        backFace={<CardBack pubkey={pubkey} mine={isMe} onClose={() => setBack(false)} />}
        front={
          // 名刺のおもて：アイコン（バナーに半分かかる）・名前・呼び名・つながり・紹介を真ん中にそろえる
          <View className="items-center px-[16px]">
            <Pressable
              accessibilityRole={ring || picture ? "imagebutton" : undefined}
              accessibilityLabel={ring ? `${name} の Kemuri を見る` : picture ? "アイコン画像を拡大" : undefined}
              accessibilityHint={ring && picture ? "長押しでアイコン画像を拡大" : undefined}
              disabled={!ring && !picture}
              onPress={() => (ring ? router.push(`/story/${pubkey}`) : setAvatarOpen(true))}
              onLongPress={picture ? () => setAvatarOpen(true) : undefined}
              style={({ pressed }) => ({ marginTop: -54, transform: [{ scale: pressed ? 0.97 : 1 }] })}
            >
              <Ringed pubkey={pubkey} kind={ringKind(ring)} avatar={ring ? 92 : 100} ring={104} border="panel" />
            </Pressable>

            {/* 名前・呼び名 */}
            <View className="mt-[8px] w-full items-center gap-[4px]">
              <View className="max-w-full flex-row flex-wrap items-center justify-center gap-x-[8px] gap-y-[4px]">
                <Txt round className="shrink text-center text-[23px] leading-[30px]" numberOfLines={2}>
                  {name}
                </Txt>
                {bot ? (
                  <View className="flex-row items-center gap-[3px] rounded-[8px] bg-chip px-[7px] py-[2px]" accessibilityLabel="ボットのアカウント">
                    <Icon name="server" size={11} tone="sub" />
                    <Txt tone="sub" className="text-[11px] font-bold">
                      ボット
                    </Txt>
                  </View>
                ) : null}
              </View>
              {nip05 || followsMe ? (
                <View className="max-w-full flex-row flex-wrap items-center justify-center gap-[6px]">
                  {nip05 ? (
                    <View className="shrink flex-row items-center gap-[4px]">
                      {verified ? <Icon name="check" size={14} tone="accent" weight={2.6} /> : null}
                      <Txt
                        tone={verified ? "accent" : "sub"}
                        className="shrink text-[13px] font-bold"
                        numberOfLines={1}
                        style={verified === false ? { textDecorationLine: "line-through" } : undefined}
                        accessibilityLabel={`NIP-05 ${nip05}${verified ? "、確認済み" : verified === false ? "、確認できません" : ""}`}
                      >
                        {nip05.replace(/^_@/, "")}
                      </Txt>
                    </View>
                  ) : null}
                  {followsMe ? (
                    <View className="rounded-[8px] bg-chip px-[7px] py-[2px]">
                      <Txt tone="sub" className="text-[11px] font-bold">
                        フォローされています
                      </Txt>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* 2 ほかのサービスのアカウント（NIP-39） */}
            <View className="mt-[8px] w-full">
              <Identities pubkey={pubkey} />
            </View>

            {/* 空の合図は吹き出しで */}
            {status ? (
              <View className="mt-[10px] max-w-full flex-row items-center gap-[6px] rounded-[16px] border border-accent/30 bg-soft px-[12px] py-[7px]">
                <Icon name="flame" size={13} tone="accent" />
                <Txt tone="accent" className="shrink text-[13px] font-bold" numberOfLines={2}>
                  {status.text}
                </Txt>
              </View>
            ) : null}

            {about ? (
              <View className="mt-[10px] w-full">
                <NoteContent event={aboutEvent} collapse />
              </View>
            ) : null}

            {/* 3 よく話すこと */}
            <View className="mt-[10px] w-full">
              <TopicTags pubkey={pubkey} events={events} />
            </View>

            {/* ウェブサイト・Lightning・誕生日・npub・名刺のうら */}
            <View className="mt-[10px] flex-row flex-wrap justify-center gap-[6px]">
              {website ? (
                <Chip icon="globe" text={shortLink(website, 28)} accent onPress={() => openUrl(/^https?:\/\//.test(website) ? website : `https://${website}`)} />
              ) : null}
              {lud16 ? <Chip icon="zap" text={lud16} label={`Lightning アドレス ${lud16}`} /> : null}
              {birthday ? (
                <Chip
                  icon="calendar"
                  text={isBirthdayToday(birthday) ? `今日が誕生日 🎉` : birthdayText(birthday)}
                  label={`誕生日 ${birthdayText(birthday)}`}
                  accent={isBirthdayToday(birthday)}
                />
              ) : null}
              <Chip icon="copy" text={shortNpub(pubkey)} label="npub をコピー" onPress={copyNpub} />
              <Chip icon="qr" text="名刺のうら" label="名刺を裏返して QR コードを見る" onPress={() => setBack(true)} />
            </View>

            {/* 操作のボタン（フォロー・DM・Zap、自分なら編集・共有） */}
            {actions ? <View className="mt-[14px] flex-row flex-wrap items-center justify-center gap-[8px]">{actions}</View> : null}
          </View>
        }
      />

      <View className="gap-[12px] px-[16px] pb-[14px] pt-[14px]">
        <ProfileBadges pubkey={pubkey} />

        {/* 数の並び */}
        <View className="flex-row rounded-[18px] border border-line bg-panel">
          <Stat
            value={contacts ? formatNumber(following.length) : "-"}
            label="フォロー中"
            a11y={`フォロー中 ${contacts ? formatNumber(following.length) : "-"} 人を見る`}
            onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "following" } })}
          />
          <View className="my-[10px] w-[1px] bg-line" />
          <Stat
            value={<Icon name="users" size={19} tone="accent" />}
            label="フォロワー"
            a11y="フォロワーを見る"
            onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } })}
          />
          <View className="my-[10px] w-[1px] bg-line" />
          <Stat value={formatNumber(weekly)} label="今週の投稿" a11y={`今週 ${weekly} 件の投稿`} />
          {isMe ? (
            <>
              <View className="my-[10px] w-[1px] bg-line" />
              <Stat
                value={<Icon name="footprints" size={19} tone="accent" />}
                label="足あと"
                badge={newFootprints}
                a11y={newFootprints > 0 ? `足あと（新しく ${newFootprints} 人）を見る` : "足あとを見る"}
                onPress={() => router.push("/footprints")}
              />
            </>
          ) : null}
        </View>

        {isMe ? null : <PersonNoteCard pubkey={pubkey} />}
        {isMe ? null : <Connection pubkey={pubkey} following={contacts ? following : null} />}
        {isMe ? null : <KnownFollowers pubkey={pubkey} />}
        <NoroshiRecord pubkey={pubkey} onOpen={() => onTab("diary")} />
        <StampShelf ids={ids} />
        <PinnedNotes pubkey={pubkey} />
      </View>

      {/* 投稿・返信・画像・いいね・日記の切り替え */}
      <FeedTabs<Tab> tabs={TABS} current={tab} onSelect={onTab} homeFeeds={false} />

      {bannerOpen && banner ? (
        <ImageViewer images={[{ url: banner }]} start={0} onClose={() => setBannerOpen(false)} />
      ) : null}
      {avatarOpen && picture ? (
        <ImageViewer images={[{ url: picture }]} start={0} onClose={() => setAvatarOpen(false)} />
      ) : null}
    </AccentScope>
  );
}

/** 「いいね」タブ：その人がいいねした投稿（新しいいいねの順） */
function LikedNotes({ pubkey, header }: { pubkey: string; header: ReactElement }) {
  const liked = useLikedNoteIds(pubkey);
  const sorted = useMemo(() => [...(liked ?? [])].sort(), [liked]);
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, `likes:${pubkey}${sorted.length > 0 ? "" : ":empty"}`, undefined, {
    paged: false,
    limit: Math.max(sorted.length, 50),
    revision: hashList(sorted),
  });
  // 取れた投稿を、いいねした順に並べ直す
  const order = useMemo(() => new Map((liked ?? []).map((id, i) => [id, i])), [liked]);
  const ordered = useMemo(
    () => ({ ...feed, events: [...feed.events].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9)) }),
    [feed, order],
  );
  const loading = liked === null || (sorted.length > 0 && !feed.eose);
  return (
    <NoteList
      feed={liked !== null && sorted.length === 0 ? { ...feed, eose: true } : loading ? { ...ordered, eose: false } : ordered}
      header={header}
      emptyText="いいねした投稿はまだありません"
    />
  );
}

/** ピン留めした投稿（NIP-51 kind 10001）。新しく留めたものから 3 件まで */
function PinnedNotes({ pubkey }: { pubkey: string }) {
  const pins = useFetchEvent({ kinds: [NDKKind.PinList], authors: [pubkey] });
  const ids = useMemo(
    () =>
      (pins?.tags ?? [])
        .filter((t) => t[0] === "e" && t[1])
        .map((t) => t[1])
        .reverse()
        .slice(0, 3),
    [pins],
  );
  if (ids.length === 0) return null;
  return (
    <View className="gap-[6px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="pin" size={16} tone="accent" />
        <Txt tone="accent" className="text-[12.5px] font-bold">
          ピン留め
        </Txt>
      </View>
      {ids.map((id) => (
        <QuoteCard key={id} id={id} depth={0} />
      ))}
    </View>
  );
}

type MediaItem = Img & { noteId: string };

/** 「画像」タブ：その人の投稿に入っている画像を 3 列のマス目で */
function MediaGrid({ feed, header }: { feed: NoteFeed; header: ReactElement }) {
  const [viewer, setViewer] = useState<number | null>(null);
  const items = useMemo(() => {
    const out: MediaItem[] = [];
    for (const e of feed.events) {
      if (e.kind !== NDKKind.Text) continue;
      for (const seg of parseContent(e.content, e.tags)) {
        if (seg.type === "image") out.push({ url: seg.url, meta: seg.meta, noteId: e.id });
      }
    }
    return out;
  }, [feed.events]);

  return (
    <View className="flex-1">
      <ListGuard>
        <FlashList
          maxItemsInRecyclePool={RECYCLE_POOL}
          data={items}
          numColumns={3}
          keyExtractor={(m, i) => `${m.noteId}:${m.url}:${i}`}
          ListHeaderComponent={header}
          onEndReached={feed.loadMore}
          onEndReachedThreshold={0.8}
          renderItem={({ item, index }) => (
            <Pressable
              accessibilityRole="imagebutton"
              accessibilityLabel={`画像 ${index + 1}。タップで拡大、長押しで投稿を開く`}
              onPress={() => setViewer(index)}
              onLongPress={() => router.push(`/thread/${item.noteId}`)}
              // 1 マスは列の幅（FlashList が 3 等分する）の正方形。パソコンの広い画面でも列からはみ出さない
              style={{ width: "100%", aspectRatio: 1, padding: 1 }}
            >
              <View className="flex-1 bg-chip">
                <Image
                  source={item.url}
                  placeholder={item.meta?.blurhash ? { blurhash: item.meta.blurhash } : undefined}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                  transition={IMAGE_FADE_MS}
                  recyclingKey={item.url}
                />
              </View>
            </Pressable>
          )}
          ListEmptyComponent={
            <View className="p-[14px]">
              {feed.eose ? (
                <Txt tone="sub" className="text-[12px]">
                  画像の投稿はまだありません
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
          ListFooterComponent={
            items.length > 0 && feed.loadingMore ? (
              <View className="p-[12px]">
                <Loading label="さかのぼって読み込み中" className="self-center text-[11px]" />
              </View>
            ) : null
          }
        />
      </ListGuard>
      {viewer !== null ? <ImageViewer images={items} start={viewer} onClose={() => setViewer(null)} /> : null}
    </View>
  );
}

/** プロフィールと、その人の投稿（投稿・返信・画像・いいね・日記のタブ） */
/** ミュート中の人のプロフィールで、投稿をすべて隠す */
const hideAll = () => false;

export function ProfileView({
  pubkey,
  actions,
  heading,
  cardBack,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  /** true で名刺を裏返して出す */
  cardBack?: boolean;
}) {
  const feed = useNoteFeed({ kinds: [NDKKind.Text, NDKKind.Repost], authors: [pubkey] }, pubkey);
  const [tab, setTab] = useState<Tab>("notes");
  const { muted } = useMuteState(pubkey);
  const [reveal, setReveal] = useState(false);
  // 今週の投稿数（のろし台のけむりの高さ）と、よくもらうリアクションを数える投稿
  const now = useNow();
  const weekly = useMemo(
    () => feed.events.filter((e) => e.kind === NDKKind.Text && (e.created_at ?? 0) > now - 7 * 86400).length,
    [feed.events, now],
  );
  const ids = useMemo(() => feed.events.filter((e) => e.kind === NDKKind.Text).map((e) => e.id), [feed.events]);
  const header = (
    <ProfileHeader
      pubkey={pubkey}
      actions={actions}
      heading={heading}
      tab={tab}
      onTab={setTab}
      weekly={weekly}
      ids={ids}
      events={feed.events}
      cardBack={cardBack}
    />
  );

  if (tab === "media") return <MediaGrid feed={feed} header={header} />;
  if (tab === "likes") return <LikedNotes pubkey={pubkey} header={header} />;
  if (tab === "diary")
    return (
      <ScrollView>
        {header}
        <Diary pubkey={pubkey} />
      </ScrollView>
    );
  // ミュート中の人は投稿を隠しておき、「表示する」でこのときだけ出す
  if (muted && !reveal) {
    return (
      <NoteList
        feed={feed}
        header={header}
        only={hideAll}
        emptyText="ミュート中なので投稿を隠しています"
        emptyAction={{ label: "表示する", icon: "eye", onPress: () => setReveal(true) }}
      />
    );
  }
  return (
    <NoteList
      feed={feed}
      header={header}
      only={tab === "notes" ? notReply : onlyReply}
      emptyText={tab === "notes" ? "投稿はまだありません" : "返信はまだありません"}
      ignoreMute={reveal}
      showRepostsOf={pubkey}
    />
  );
}
