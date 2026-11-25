import { countRender } from "@/nostr/diagnostics";
import { NDKKind, getReplyTag, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useShallow } from "zustand/react/shallow";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router } from "expo-router";
import { useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, View } from "react-native";


import { useNow } from "@/lib/clock";
import { imagesOf as parsedImages } from "@/lib/parseCache";
import { displayName, formatNumber, hashList, npubOf, shortLink, shortNpub } from "@/lib/format";
import { isMediaUrl } from "@/lib/mediaUrl";
import { openUrl } from "@/lib/openUrl";
import { birthdayText, isBirthdayToday, isBot, parseBirthday } from "@/lib/profileExtras";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useAccount } from "@/nostr/account";
import { useNewFootprints } from "@/nostr/footprints";
import { useKnownFollowers } from "@/nostr/knownFollowers";
import { usePreloadProfiles } from "@/nostr/directory";
import { closePersonNote, MAX_NOTE, openPersonNote, savePersonNote, usePersonNote, usePersonNotes } from "@/lib/personNotes";
import { useLikedNoteIds } from "@/nostr/likes";
import { useStoryRings } from "@/nostr/stories";
import { fetchStatus, useMusic, useStatus } from "@/nostr/status";
import { usePlay } from "@/lib/play/flags";
import { useFetchEvent } from "@/nostr/eventCache";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useMuteState } from "@/nostr/mute";
import { AccentScope, useTheme } from "@/theme/ThemeProvider";
import { mixColor } from "@/theme/themes";
import { useMetAt } from "@/lib/meetings";
import { cardColorOf } from "@/lib/cardColor";
import { ProfileLayout, type ProfileModel, type StatItem } from "./profile/ProfileLayouts";
import { usePrefs } from "@/lib/prefs";
import { profileLayoutOf, resolveProfileLayout, type ProfileLayoutId } from "@/lib/profileLayout";
import { CardBox, Identities, NoroshiRecord, ProfileIntro, TopicTags } from "./profile/CardParts";
import { Avatar } from "./Avatar";
import { Enter } from "./Enter";
import { Loading } from "./Cursor";
import { MOTION } from "./motionTokens";
import { SquishView, useSquish } from "./pressFx";
import { FeedSwipe, tabNeighbors } from "./home/FeedSwipe";
import { FeedTabs } from "./home/FeedTabs";
import { Ringed, ringKind } from "./home/StoriesBar";
import { Icon, type IconName } from "./icons/Icon";
import { ImageViewer, type Img } from "./note/Gallery";
import { NoteContent, QuoteCard } from "./note/NoteContent";
import { useNip05 } from "@/nostr/nip05";
import { NoteList } from "./NoteList";
import { ProfileBadges } from "./ProfileBadges";
import { ProfilePlayCards } from "./profile/play/host";
import { ProfileHighlights } from "./profile/ProfileHighlights";
import { RadioTaiso } from "@/components/profile/RadioTaiso";
import { ReceivedZaps } from "@/components/profile/ReceivedZaps";
import { toast } from "./overlay/Toast";
import { BodyText, Txt } from "./Txt";
import { TextField } from "./TextField";
import { Button } from "./Button";
import { ListGuard } from "@/components/ListGuard";
import { IMAGE_FADE_MS } from "@/lib/imageFade";
// Amethyst・アカウントと安全：フォロワーの数を COUNT（NIP-45）に対応したリレーに聞く
import { useFollowerCount } from "@/nostr/relayCount";
// 細かい動き：タブをもう一度押したら「画像」の一覧も先頭へ
import { useListScrollTop } from "@/hooks/useListScrollTop";
import { isEnglish, t } from "@/i18n";
import { isPictureKind, isStoryEvent, PICTURE_KIND, pictureImages } from "@/nostr/mediaPosts";

export { ProfileSky } from "./profile/ProfileSky";

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** 先頭の 1 文字が絵文字か（量指定子のない、先頭だけの判定） */
const EMOJI_HEAD = /^\p{Extended_Pictographic}/u;
const startsWithEmoji = (text: string) => EMOJI_HEAD.test(text.trimStart());

/** プロフィールの上の、丸いアイコンだけのボタン（DM・Zap・共有・⋯ など。名前の横に並べる） */
export function ProfileIconButton({
  icon,
  label,
  onPress,
  tone = "chip",
  dim,
  hint,
  badge,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  tone?: "chip" | "soft";
  /** 右上に出す小さな数（新しい足あとの人数など。0 なら出さない） */
  badge?: number;
  /** 読み取り専用などで、押すとわけを出すもの（薄く見せる） */
  dim?: boolean;
  hint?: string;
}) {
  const { colors, light } = useTheme();
  // 押すと沈み、離すとばねで弾んで戻る（Button と同じ手ざわり。ばねのない縮み方にしない）
  const squish = useSquish(MOTION.pressIcon);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      hitSlop={4}
      style={{ opacity: dim ? 0.45 : 1 }}
    >
      {/* 地・厚みは沈む中身に付ける（押せる範囲は沈まない） */}
      <SquishView
        style={[
          {
            height: 36,
            width: 36,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 18,
            backgroundColor: tone === "soft" ? colors.soft : colors.chip,
            // ぷっくり：下に厚み（Button と同じ形）
            borderBottomWidth: 3.5,
            borderBottomColor: tone === "soft" ? mixColor(colors.soft, colors.accent, 0.4) : mixColor(colors.chip, colors.fg, light ? 0.1 : 0.16),
          },
          squish.style,
        ]}
      >
        <Icon name={icon} size={17} tone={tone === "soft" ? "accent" : "fg"} />
      </SquishView>
      {badge ? (
        <View pointerEvents="none" className="absolute -right-[4px] -top-[4px] min-h-[17px] min-w-[17px] items-center justify-center rounded-full bg-hot px-[4px]">
          <Txt tone="panel" className="text-[10px] font-bold" maxFontSizeMultiplier={1}>
            {badge > 99 ? "99+" : badge}
          </Txt>
        </View>
      ) : null}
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
      // 押せる札だけ丸い地を付ける。押せないもの（誕生日・会った日）は文字とアイコンだけにして、形で見分ける
      className={`max-w-full flex-row items-center gap-[5px] py-[5px] ${onPress ? "rounded-full bg-chip px-[10px]" : "px-[2px]"}`}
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

type Tab = "notes" | "replies" | "media" | "likes" | "zaps";
const TABS: { id: Tab; label: string; en: string; icon: IconName }[] = [
  // 名前：日本語の「返信」「投稿」はほかの画面と同じ言葉で、英語ではタブだけ複数形にするので、英語の名前を並べて持つ
  { id: "notes", label: "投稿", en: "Posts", icon: "pencil" }, // i18n-ignore
  { id: "replies", label: "返信", en: "Replies", icon: "reply" }, // i18n-ignore
  { id: "media", label: "画像", en: "Media", icon: "image" }, // i18n-ignore
  { id: "likes", label: "いいね", en: "Likes", icon: "heart" }, // i18n-ignore
  // もらった Zap（components/profile/ReceivedZaps.tsx）
  { id: "zaps", label: "Zap", en: "Zaps", icon: "zap" },
];
const TAB_IDS = TABS.map((x) => x.id);

const isRepost = (e: NDKEvent) => e.kind === NDKKind.Repost || e.kind === NDKKind.GenericRepost;
/** 「投稿」タブ：返信を除く（リポストは出す） */
const notReply = (e: NDKEvent) => isRepost(e) || !getReplyTag(e);
/** 投稿のタブ：返信でないもの。Kemuri（24 時間で消える写真）は並べない */
const notReplyNorStory = (e: NDKEvent) => notReply(e) && !(isPictureKind(e.kind) && isStoryEvent(e));
/** 「返信」タブ：返信だけ */
const onlyReply = (e: NDKEvent) => !isRepost(e) && !!getReplyTag(e) && !isPictureKind(e.kind);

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
            {t("自分だけのメモ（相手には見えません）")}
          </Txt>
          <Txt tone="sub" className="text-[11px]">
            {draft.length} / {MAX_NOTE}
          </Txt>
        </View>
        <TextField
          value={draft}
          onChangeText={(v) => setDraft(v.slice(0, MAX_NOTE))}
          placeholder={t("どこで知り合ったか・呼び方など")}
          accessibilityLabel={t("自分だけのメモ")}
          multiline
          autoFocus
        />
        <View className="flex-row justify-end gap-[8px]">
          <Button size="sm" label={t("やめる")} onPress={closePersonNote} />
          <Button
            size="sm"
            variant="primary"
            icon="check"
            label={t("メモを残す")}
            onPress={() => {
              savePersonNote(pubkey, draft);
              toast(draft.trim() ? t("メモを残しました（この端末だけ）") : t("メモを消しました"));
            }}
          />
        </View>
      </View>
    );
  if (!note) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("自分だけのメモ：{note}。押すと書き直す", { note })}
      onPress={() => openPersonNote(pubkey)}
      className="flex-row items-start gap-[8px] rounded-[14px] bg-soft px-[12px] py-[9px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="edit" size={13} tone="accent" />
      <View className="flex-1 gap-[2px]">
        <Txt tone="accent" className="text-[11px] font-bold">
          {t("自分だけのメモ")}
        </Txt>
        <BodyText size="sm">{note}</BodyText>
      </View>
    </Pressable>
  );
}

/** 「〇〇、〇〇 ほか N 人がフォローしています」（自分のフォローの人のうち、この人をフォローしている人）。押すとフォロワーの一覧 */
function KnownFollowers({ pubkey, align }: { pubkey: string; align: "center" | "left" }) {
  const intro = useContext(ProfileIntro);
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const people = useKnownFollowers(pubkey, me, follows);
  const shown = people.slice(0, 3);
  usePreloadProfiles(shown);
  // 名前を出す 2 人の分だけを見る（全員の名簿を見ると、だれかのプロフィールが届くたびに描き直す）
  const named = useUserProfilesStore(useShallow((s) => people.slice(0, 2).map((p) => s.profiles.get(p))));
  if (people.length === 0) return null;
  const names = people.slice(0, 2).map((p, i) => displayName(named[i], p));
  const rest = people.length - names.length;
  const who = names.join(t("、")) + (rest > 0 ? t(" ほか {n} 人", { n: formatNumber(rest) }) : "");
  const text = t("{who} がフォローしています", { who });
  return (
    // 調べ終わって出てきたときに、ふわっと（あとから届いて、ぱっと割り込まない）
    // 上の空きはここで持つ（いないときに空きだけ残さない）
    <View className={`mt-[12px] w-full ${align === "center" ? "items-center" : "items-start"}`}>
      <Enter playKey={intro ? "known" : null} kind="fade">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t("あなたがフォローしている {text}。フォロワーを見る", { text })}
          onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } })}
          className="max-w-full flex-row items-center justify-center gap-[8px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <View className="flex-row" style={{ width: 22 + (shown.length - 1) * 14 }}>
            {shown.map((p, i) => (
              <View key={p} className="absolute rounded-full border-2 border-panel" style={{ left: i * 14 }}>
                <Avatar pubkey={p} size={22} />
              </View>
            ))}
            <View style={{ height: 26 }} />
          </View>
          <Txt tone="sub" className="shrink text-[12.5px] leading-[17px]" numberOfLines={2}>
            {text}
          </Txt>
        </Pressable>
      </Enter>
    </View>
  );
}

const ymd = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
};

/** その人のプロフィールの形：見る人の設定（本人に合わせる・いつもこの形）と、本人の選んだ形から */
export function useProfileLayout(profile: unknown): ProfileLayoutId {
  const pref = usePrefs((s) => s.profileLayout);
  return resolveProfileLayout(pref, profileLayoutOf(profile));
}

function ProfileHeader({
  pubkey,
  actions,
  heading,
  tab,
  onTab,
  weekly,
  events,
  intro,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  tab: Tab;
  onTab: (t: Tab) => void;
  weekly: number;
  /** その人の読み込んだ投稿（よく話すこと） */
  events: NDKEvent[];
  /** 開いたときの動きの合図（null なら動かさない。タブを替えて描き直したとき） */
  intro: string | null;
}) {
  const me = useAccount((s) => s.pubkey);
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const npub = npubOf(pubkey);
  // 他人が書いた画像の URL は https だけ（isMediaUrl）
  const banner = isMediaUrl(profile?.banner) ? profile.banner : undefined;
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
  const picture = isMediaUrl(profile?.picture) ? profile.picture : undefined;
  const isMe = pubkey === me;
  const newFootprints = useNewFootprints(isMe ? me : null);
  const metAt = useMetAt(isMe ? null : me, pubkey);
  const layout = useProfileLayout(profile);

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
  const musicOn = usePlay("musicStatus");
  const playing = useMusic(pubkey);
  const music = musicOn ? playing : null;
  useEffect(() => fetchStatus(pubkey), [pubkey]);

  const copyNpub = () => Clipboard.setStringAsync(npub).then(() => toast(t("npub をコピーしました")));
  const copyLud16 = () => (lud16 ? Clipboard.setStringAsync(lud16).then(() => toast(t("Lightning アドレスをコピーしました"))) : undefined);

  // 4 名刺の色（本人がプロフィールに書いたもの）
  const cardColor = cardColorOf(profile);
  // アイコンを押すと沈み、離すとばねで戻る
  const avatarSquish = useSquish(MOTION.press);

  const avatar = (size: number) => (
    <Pressable
      accessibilityRole={ring || picture ? "imagebutton" : undefined}
      accessibilityLabel={ring ? t("{name} の Kemuri を見る", { name }) : picture ? t("アイコン画像を拡大") : undefined}
      accessibilityHint={ring && picture ? t("長押しでアイコン画像を拡大") : undefined}
      disabled={!ring && !picture}
      onPress={() => (ring ? router.push(`/story/${pubkey}`) : setAvatarOpen(true))}
      onLongPress={picture ? () => setAvatarOpen(true) : undefined}
      onPressIn={avatarSquish.onPressIn}
      onPressOut={avatarSquish.onPressOut}
    >
      {/* プロフィールを開いたとき、アイコンがぽんっと弾んで出る（タブを替えたときは動かさない） */}
      <Enter playKey={intro} kind="pop" delay={80}>
        <SquishView style={avatarSquish.style}>
          <Ringed pubkey={pubkey} kind={ringKind(ring)} avatar={ring ? size - 8 : size} ring={size + 4} border="panel" />
        </SquishView>
      </Enter>
    </Pressable>
  );

  // 読み込み中は「…」、見つからなかったら「-」（どちらも「-」だと、読み込み中なのかわからない）
  const followCount = contacts ? formatNumber(following.length) : contacts === undefined ? "…" : "-";
  // COUNT（NIP-45）に対応したリレーが答えたときだけ数を出す（答えがなければ今までどおり絵）
  const followerCount = useFollowerCount(pubkey);
  const stats: StatItem[] = [
    { key: "weekly", value: formatNumber(weekly), label: t("今週の投稿"), a11y: t("今週 {n} 件の投稿", { n: weekly }) },
    {
      key: "following",
      value: followCount,
      label: t("フォロー中"),
      a11y: t("フォロー中 {n} 人を見る", { n: followCount }),
      onPress: () => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "following" } }),
    },
    {
      key: "followers",
      value: followerCount !== null ? formatNumber(followerCount) : <Icon name="users" size={20} tone="accent" />,
      label: t("フォロワー"),
      a11y: followerCount !== null ? t("フォロワー {n} 人を見る", { n: followerCount }) : t("フォロワーを見る"),
      onPress: () => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "followers" } }),
    },
  ];
  // 足あとは数でなく入口なので、数の並びには入れず、自分のボタンの段に丸いボタンで置く（新しい人数は右上の数で）
  const allActions =
    isMe && actions ? (
      <>
        {actions}
        <ProfileIconButton
          icon="footprints"
          label={newFootprints > 0 ? t("足あと（新しく {n} 人）を見る", { n: newFootprints }) : t("足あとを見る")}
          badge={newFootprints}
          onPress={() => router.push("/footprints")}
        />
      </>
    ) : (
      actions
    );

  const body = (align: "center" | "left") => {
    const center = align === "center";
    return (
      <>
        {/* 空の合図は吹き出しで */}
        {status ? (
          <View
            className={`mt-[12px] max-w-full flex-row items-center gap-[6px] rounded-[16px] rounded-bl-[6px] border border-accent/30 bg-soft px-[12px] py-[7px] ${center ? "" : "self-start"}`}
          >
            {/* 本人が絵文字から書きはじめているときは、炎の印を重ねない（「🔥 ☕ 休憩中」にならないように） */}
            {startsWithEmoji(status.text) ? null : <Icon name="flame" size={13} tone="accent" />}
            <Txt tone="accent" className="shrink text-[13px] font-bold" numberOfLines={2}>
              {status.text}
            </Txt>
          </View>
        ) : null}

        {/* 聴いている曲（NIP-38 の music。遊び機能がオンのとき）。リンクがあれば、押すと開く */}
        {music ? (
          <Pressable
            accessibilityRole={music.url ? "link" : "text"}
            accessibilityLabel={t("聴いている曲：{title}", { title: music.text })}
            disabled={!music.url}
            onPress={music.url ? () => openUrl(music.url!) : undefined}
            className={`mt-[8px] max-w-full flex-row items-center gap-[6px] rounded-full bg-chip px-[12px] py-[6px] ${center ? "" : "self-start"}`}
          >
            <Txt className="text-[13px]" maxFontSizeMultiplier={1.2}>
              🎧
            </Txt>
            <Txt tone="sub" className="shrink text-[12.5px] font-bold" numberOfLines={1}>
              {music.text}
            </Txt>
            {music.url ? <Icon name="external" size={12} tone="sub" /> : null}
          </Pressable>
        ) : null}

        {about ? (
          <View className="mt-[12px] w-full">
            <NoteContent event={aboutEvent} collapse />
          </View>
        ) : null}

        {/* 3 よく話すこと・2 ほかのサービスのアカウント（NIP-39）。上の空きはそれぞれが持つ（ないときに空きを残さない） */}
        <View className="w-full">
          <TopicTags pubkey={pubkey} events={events} align={align} />
          <Identities pubkey={pubkey} align={align} />
        </View>

        {/* ウェブサイト・Lightning・誕生日・名刺を交換した日・npub */}
        <View className={`mt-[10px] flex-row flex-wrap gap-[6px] ${center ? "justify-center" : ""}`}>
          {website ? (
            <Chip icon="globe" text={shortLink(website, 28)} accent onPress={() => openUrl(/^https?:\/\//.test(website) ? website : `https://${website}`)} />
          ) : null}
          {lud16 ? <Chip icon="zap" text={lud16} label={t("Lightning アドレス {address} をコピー", { address: lud16 })} onPress={copyLud16} /> : null}
          {birthday ? (
            <Chip
              icon="calendar"
              text={isBirthdayToday(birthday) ? t("今日が誕生日 🎉") : birthdayText(birthday)}
              label={t("誕生日 {date}", { date: birthdayText(birthday) })}
              accent={isBirthdayToday(birthday)}
            />
          ) : null}
          {metAt ? <Chip icon="users" text={t("名刺を交換した日 {date}", { date: ymd(metAt) })} /> : null}
          <Chip icon="copy" text={shortNpub(pubkey)} label={t("npub をコピー")} onPress={copyNpub} />
        </View>

        {/* フォローしている人のうち、この人をフォローしている人（Instagram の「〇〇さんがフォロー中」） */}
        {isMe ? null : <KnownFollowers pubkey={pubkey} align={align} />}
      </>
    );
  };

  const model: ProfileModel = {
    pubkey,
    name,
    bot,
    nip05,
    verified,
    followsMe,
    banner,
    weekly,
    onBanner: banner ? () => setBannerOpen(true) : undefined,
    avatar,
    stats,
    body,
    actions: allActions,
    intro,
  };

  return (
    <AccentScope accent={cardColor}>
      <ProfileIntro.Provider value={intro !== null}>
        <View className="bg-page">
          {heading}
          <ProfileLayout layout={layout} model={model} />
          {/* 名刺の下のハイライトの列（丸い表紙と名前。自分なら先頭に「＋ 新しく」） */}
          <ProfileHighlights pubkey={pubkey} isMe={isMe} />

          <View className="gap-[12px] px-[12px] pb-[14px] pt-[12px]">
            {isMe ? null : <PersonNoteCard pubkey={pubkey} />}
            {/* 本人が留めた投稿は、大きなカード（ラジオたいそう・のろしの記録）より先に */}
            <PinnedNotes pubkey={pubkey} />
            <ProfileBadges pubkey={pubkey} />
            <RadioTaiso pubkey={pubkey} />
            <NoroshiRecord pubkey={pubkey} />
            {/* 遊び機能のカード（オンにしたものだけ。components/profile/play） */}
            <ProfilePlayCards pubkey={pubkey} isMe={isMe} />
          </View>
        </View>

        {/* 投稿・返信・画像・いいねの切り替え */}
        <FeedTabs<Tab> tabs={TABS.map((x) => ({ ...x, label: isEnglish() ? x.en : x.label }))} current={tab} onSelect={onTab} homeFeeds={false} />

        {bannerOpen && banner ? (
          <ImageViewer images={[{ url: banner }]} start={0} onClose={() => setBannerOpen(false)} />
        ) : null}
        {avatarOpen && picture ? (
          <ImageViewer images={[{ url: picture }]} start={0} onClose={() => setAvatarOpen(false)} />
        ) : null}
      </ProfileIntro.Provider>
    </AccentScope>
  );
}

/**
 * 「いいね」タブの一覧：その人がいいねした投稿（新しいいいねの順）。pubkey が null のあいだ（ほかのタブ）は読まない。
 * 投稿・返信と同じ NoteList に渡す（一覧を作り直さないので、上の名刺・タブはそのまま、タブの下の線がすべって動く）
 */
function useLikedFeed(pubkey: string | null, owner: string): NoteFeed {
  const liked = useLikedNoteIds(pubkey);
  const sorted = useMemo(() => [...(liked ?? [])].sort(), [liked]);
  const feed = useNoteFeed(sorted.length > 0 ? { ids: sorted } : null, `likes:${owner}${sorted.length > 0 ? "" : ":empty"}`, undefined, {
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
  const empty = liked !== null && sorted.length === 0;
  const loading = liked === null || (sorted.length > 0 && !feed.eose);
  return useMemo(() => (empty ? { ...feed, eose: true } : loading ? { ...ordered, eose: false } : ordered), [empty, loading, feed, ordered]);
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
  // ほかのカード（バッジ・のろしの記録）と同じ見出しの形に
  return (
    <CardBox title={t("ピン留め")} icon="pin">
      <View className="gap-[6px]">
        {ids.map((id) => (
          <QuoteCard key={id} id={id} depth={0} />
        ))}
      </View>
    </CardBox>
  );
}

type MediaItem = Img & { noteId: string };

/** 「画像」タブ：その人の投稿に入っている画像を 3 列のマス目で */
function MediaGrid({ feed, header }: { feed: NoteFeed; header: ReactElement }) {
  const [viewer, setViewer] = useState<number | null>(null);
  // タブをもう一度押したら先頭へ（細かい動き）
  const listRef = useListScrollTop<FlashListRef<MediaItem>>();
  // 写真のある投稿だけを、確かめてから並べる（行を通らずに出すので。前に確かめていないものは出さない）
  // 本文の解析は投稿の id ごとに覚えたものを使う（lib/parseCache.ts。新しい投稿が届くたびに全部を解析し直さない）
  // 写真の投稿（NIP-68 の kind 20）も並べる（Kemuri＝24 時間で消える写真は並べない）
  const withImages = useMemo(
    () => feed.events.filter((e) => (e.kind === NDKKind.Text && parsedImages(e).length > 0) || (isPictureKind(e.kind) && !isStoryEvent(e) && pictureImages(e).length > 0)),
    [feed.events],
  );
  const shown = useVerifiedOnly(withImages);
  const items = useMemo(() => {
    const out: MediaItem[] = [];
    for (const e of shown) {
      for (const img of isPictureKind(e.kind) ? pictureImages(e) : parsedImages(e)) out.push({ url: img.url, meta: img.meta, noteId: e.id });
    }
    return out;
  }, [shown]);

  return (
    <View className="flex-1">
      <ListGuard>
        <FlashList
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ref={listRef}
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
              accessibilityLabel={t("画像 {n}。タップで拡大、長押しで投稿を開く", { n: index + 1 })}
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
                  {t("画像の投稿はまだありません")}
                </Txt>
              ) : (
                <Loading />
              )}
            </View>
          }
          ListFooterComponent={
            items.length > 0 && feed.loadingMore ? (
              <View className="p-[12px]">
                <Loading label={t("さかのぼって読み込み中")} className="self-center text-[11px]" />
              </View>
            ) : null
          }
        />
      </ListGuard>
      {viewer !== null ? <ImageViewer images={items} start={viewer} onClose={() => setViewer(null)} /> : null}
    </View>
  );
}

/** プロフィールと、その人の投稿（投稿・返信・画像・いいねのタブ） */
/** ミュート中の人のプロフィールで、投稿をすべて隠す */
const hideAll = () => false;

export function ProfileView({
  pubkey,
  actions,
  heading,
  onScrolled,
}: {
  pubkey: string;
  actions?: ReactNode;
  heading?: ReactNode;
  /** 一覧を読み進めた位置（マイページで、浮かせた投稿のボタンを沈めるため。ComposeFab の useHideOnScroll） */
  onScrolled?: (y: number) => void;
}) {
  countRender("ProfileView");
  // 署名は画面に出す投稿だけを確かめる（NoteList が見えている行を、画像のマス目は useVerifiedOnly で。verifyShown.ts）
  // 写真の投稿（NIP-68 の kind 20）も読む（「画像」のタブと、投稿の一覧に並べる。Kemuri は notStory で除く）
  const feed = useNoteFeed({ kinds: [NDKKind.Text, NDKKind.Repost, PICTURE_KIND], authors: [pubkey] }, pubkey, undefined, { verifyOnShow: true });
  const [tab, setTab] = useState<Tab>("notes");
  // 開いたときの動き（名刺・アイコン・数のタイル）は 1 回だけ。タブを替えたら（画像・Zap のタブで見出しを描き直しても）もう動かさない。
  // 別の人に替わったら（マイページでアカウントを切り替えた）また 1 回
  const [settled, setSettled] = useState<string | null>(null);
  const intro = settled === pubkey ? null : pubkey;
  const onTab = (t: Tab) => {
    if (t !== tab) setSettled(pubkey);
    setTab(t);
  };
  const liked = useLikedFeed(tab === "likes" ? pubkey : null, pubkey);
  const { muted } = useMuteState(pubkey);
  const [reveal, setReveal] = useState(false);
  // 今週の投稿数（のろし台のけむりの高さ・名刺の数）
  const now = useNow();
  const weekly = useMemo(
    () => feed.events.filter((e) => e.kind === NDKKind.Text && (e.created_at ?? 0) > now - 7 * 86400).length,
    [feed.events, now],
  );
  const header = (
    <ProfileHeader
      pubkey={pubkey}
      actions={actions}
      heading={heading}
      tab={tab}
      onTab={onTab}
      weekly={weekly}
      events={feed.events}
      intro={intro}
    />
  );

  // 一覧を横にはらうと、となりのタブ（投稿・返信・画像・いいね・Zap）へ。上の名刺ごと動くと落ち着かないので、中身は指についてこない
  return (
    <FeedSwipe enabled follow={false} {...tabNeighbors(TAB_IDS, tab, onTab)}>
      <ProfileTabBody tab={tab} feed={feed} liked={liked} header={header} pubkey={pubkey} muted={muted} reveal={reveal} onReveal={() => setReveal(true)} onScrolled={onScrolled} />
    </FeedSwipe>
  );
}

function ProfileTabBody({
  tab,
  feed,
  liked,
  header,
  pubkey,
  muted,
  reveal,
  onReveal,
  onScrolled,
}: {
  tab: Tab;
  feed: NoteFeed;
  liked: NoteFeed;
  header: ReactElement;
  pubkey: string;
  muted: boolean;
  reveal: boolean;
  onReveal: () => void;
  onScrolled?: (y: number) => void;
}) {
  if (tab === "media") return <MediaGrid feed={feed} header={header} />;
  if (tab === "zaps") return <ReceivedZaps pubkey={pubkey} header={header} />;
  // 投稿・返信・いいねは同じ一覧（NoteList）のまま中身だけを替える（上の名刺を作り直さない）
  if (tab === "likes") return <NoteList feed={liked} header={header} emptyText={t("いいねした投稿はまだありません")} onScrolled={onScrolled} />;
  // ミュート中の人は投稿を隠しておき、「表示する」でこのときだけ出す
  if (muted && !reveal) {
    return (
      <NoteList
        feed={feed}
        header={header}
        only={hideAll}
        emptyText={t("ミュート中なので投稿を隠しています")}
        emptyAction={{ label: t("表示する"), icon: "eye", onPress: onReveal }}
        onScrolled={onScrolled}
      />
    );
  }
  return (
    <NoteList
      feed={feed}
      header={header}
      only={tab === "notes" ? notReplyNorStory : onlyReply}
      emptyText={tab === "notes" ? t("投稿はまだありません") : t("返信はまだありません")}
      ignoreMute={reveal}
      showRepostsOf={pubkey}
      onScrolled={onScrolled}
    />
  );
}
