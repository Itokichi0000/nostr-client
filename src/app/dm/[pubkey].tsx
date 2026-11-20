import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { AppState, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Enter } from "@/components/Enter";
import { FxOnce, Kick, useRiseCount } from "@/components/Flair";
import { useLeaving } from "@/components/leaving";
import { MOTION, Squish, staggerDelay } from "@/components/motion";
import { DURATION } from "@/components/motionTokens";
import { Vanish } from "@/components/Vanish";
import { ConversationAvatar, groupReactions, ReactionChips, useConversationName, useMembers, type ReactionGroup } from "@/components/dm/DmParts";
import { LoadOlderDms } from "@/components/dm/LoadOlder";
import { FocusRing, TextField } from "@/components/TextField";
import { chooseSendTime, formatSendTime } from "@/components/SendTimePicker";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { EmojiPicker, resolveChoice, type EmojiChoice } from "@/components/EmojiPicker";
import { emojiAddItem } from "@/components/emoji/addEmojiSheet";
import { SwipeReply } from "@/components/dm/SwipeReply";
import { AnnouncementBar, FormattedText, MentionSuggestions, PollCard, SystemLine, useMemberName } from "@/components/dm/ChatExtras";
import { DmMedia } from "@/components/dm/DmMedia";
import { DmEmbeds, type DmEmbed } from "@/components/dm/DmCards";
import { openConvMuteMenu } from "@/components/dm/convMuteMenu";
import { Gallery } from "@/components/note/Gallery";
import { VideoPlayer } from "@/components/note/VideoPlayer";
import { Inline } from "@/components/note/NoteContent";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { closeSheet, openSheet, type SheetItem } from "@/components/overlay/ActionSheet";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Tag } from "@/components/Tag";
import { BodyText, Txt, type Tone } from "@/components/Txt";
import { Window } from "@/components/Window";
import { explainReadonly } from "@/components/note/noteMenu";
import { Handle } from "@/components/Handle";
import { parseContent, readableRefs, type Segment } from "@/lib/content";
import { announce, feedback } from "@/lib/feedback";
import { clockTime, displayName, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { mediaFromFiles, pickMedia, type PickedMedia } from "@/lib/upload";
import { DrawPad, type DrawTarget } from "@/components/draw/DrawPad";
import { Alert } from "@/lib/alert";
import { useAccount, useCanSign } from "@/nostr/account";
import { discardDm, markRead, peerUnread, prepareDm, readMark, reactDm, resendDm, sendDm, sendDmMedia, useDmStore } from "@/nostr/dm/store";
import { announceMessage, editMessage, unsendMessage, votePoll } from "@/nostr/dm/chatActions";
import { chatState, isQuiet, isSystem, mentionQuery, mentionsMe, resolveMentions, tallyOf, type PollTally } from "@/nostr/dm/extras";
import type { DmMessage } from "@/nostr/dm/types";
import { loadDraft, removeForMe, saveDraft, setMutedConv, setPinned, setPinnedMessage, setStarred, useConvPrefs } from "@/nostr/dm/convPrefs";
import { isGroupKey } from "@/nostr/dm/wrap";
import { noteTyping, stopTyping, useReadByPeer, useSendReadReceipts } from "@/nostr/dm/receipts";
import { TypingBubble } from "@/components/dm/TypingBubble";
import { scheduleDm, useSchedule } from "@/nostr/schedule";
import { useMyLists } from "@/nostr/lists";
import { useMutedPubkeys } from "@/nostr/mute";
import { useStrangerCheck } from "@/nostr/shield";
import { CHARACTER_STAMPS, MOJI_STAMPS, stampByShortcode, stampName } from "@/nostr/stamps";
// 細かい動き：絵文字だけのメッセージは吹き出しなしで大きく（3 つまで）
import { jumboEmojiCount, jumboSize } from "@/lib/emojiOnly";
import { canCopyImage, copyImage } from "@/lib/clipboardImage";
import { canShareFile, shareFile } from "@/lib/share";
import { cachedDmMedia, loadDmMedia } from "@/lib/dmMedia";
import { useWide } from "@/hooks/useWide";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { PaletteScope, useSkin, useTheme, SkinArea } from "@/theme/ThemeProvider";
import { paperTheme } from "@/components/skin/Pop";
import { withAlpha } from "@/theme/themes";
import { goBack } from "@/lib/nav";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { countRender } from "@/nostr/diagnostics";
import { isEnglish, t } from "@/i18n";

/** head・tail：同じ人が続けて送ったまとまりの最初と最後（吹き出しの角・アイコン・時刻をまとまりごとに出す） */
type Row =
  | { kind: "date"; key: string; label: string }
  | { kind: "time"; key: string; label: string }
  | { kind: "unread"; key: string }
  | { kind: "system"; key: string; m: DmMessage }
  | { kind: "msg"; key: string; m: DmMessage; head: boolean; tail: boolean };

/** 1 つのメッセージに出す投稿・記事のカードの数 */
const MAX_EMBEDS = 3;

/** 何も打っていないとき、ひと押しで送る絵文字 */
const QUICK_HEART = "❤️";

/** 送る前の欄に置ける写真・動画の数 */
const MAX_STAGED = 10;

/** この秒数より間があいたら、別のまとまりにする */
const GROUP_GAP = 5 * 60;
/** この秒数より間があいたら、間に時刻を出す（Messenger と同じく、時刻は吹き出しの下でなく真ん中に） */
const TIME_GAP = 15 * 60;

function dateLabel(unix: number) {
  const d = new Date(unix * 1000);
  if (isEnglish()) {
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  }
  // i18n-ignore（日本語の日付）
  const week = "日月火水木金土"[d.getDay()];
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`; // i18n-ignore
  // i18n-ignore
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${week}）`;
}

const EMPTY: DmMessage[] = [];

/** DM の文の中の 1 かたまり。投稿の参照は開けるリンクにする（DM の中には埋め込まない）。画像・動画は吹き出しの下に出す */
function DmSegment({ seg, tone }: { seg: Segment; tone: Tone }) {
  switch (seg.type) {
    case "text":
      // Discord と同じ書き方：**太字**・`コード`・||ネタバレ||
      return <FormattedText text={seg.text} tone={tone === "accent" ? "fg" : tone} />;
    case "link":
    case "mention":
    case "hashtag":
    case "emoji":
      return <Inline seg={seg} tone={tone} />;
    case "image":
    case "video":
      return null;
    case "note":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/thread/${seg.id}`)}>
          {t("[投稿]")}
        </Txt>
      );
    case "address":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/article/${seg.naddr}`)}>
          {t("[記事]")}
        </Txt>
      );
    case "invoice":
      return `${seg.pr.slice(0, 16)}…`;
  }
}

/** 届かなかったメッセージを押したとき：送り直す・コピー・消す */
function openFailedMenu(m: DmMessage) {
  openSheet({
    title: t("送れなかったメッセージ"),
    header: m.error ? (
      <Txt tone="sub" className="px-[12px] pb-[6px] text-[12.5px] leading-[19px]">
        {m.error}
      </Txt>
    ) : undefined,
    items: [
      { label: t("もう一度送る"), icon: "send", tone: "accent", onPress: () => {
          feedback.send();
          void resendDm(m.peer, m.id).catch(() => feedback.error());
        } },
      { label: t("文をコピー"), icon: "copy", onPress: () => void Clipboard.setStringAsync(m.content).then(() => toast(t("コピーしました"))) },
      { label: t("消す"), icon: "trash", tone: "hot", onPress: () => discardDm(m.peer, m.id) },
    ],
  });
}

/** 自分のメッセージの下に出す、届いたかどうか */
function DeliveryMark({ m, last }: { m: DmMessage; last: boolean }) {
  // 相手が読んだか（1 対 1 で、相手も Noroshi で既読がオンのときだけ。置き場を読むのはこの小さな部品だけ）
  const read = useReadByPeer(m);
  if (m.status === "sending")
    return (
      <View className="flex-row items-center gap-[4px] px-[4px]">
        <Loading label={m.stage === "encrypt" ? t("暗号化しています") : m.stage === "upload" ? t("アップロードしています") : t("送信中")} className="text-[11px]" />
      </View>
    );
  if (m.status === "failed")
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t("押すと、送り直す・消すを選べます")}
        onPress={() => openFailedMenu(m)}
        hitSlop={6}
        className="max-w-[260px] flex-row items-start gap-[5px] rounded-[12px] bg-soft px-[9px] py-[5px]"
      >
        <Icon name="flag" size={13} tone="hot" />
        <View className="shrink">
          <Txt tone="hot" className="text-[12px] font-bold">
            {t("送れませんでした · 押して送り直す")}
          </Txt>
          {m.error ? (
            <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={3}>
              {m.error}
            </Txt>
          ) : null}
        </View>
      </Pressable>
    );
  // いちばん新しい自分のメッセージにだけ「送信済み」を出す（全部に出すとうるさい）
  if (!last) return null;
  const relays = m.relays ?? [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(read ? t("既読") : t("送信済み")) + (relays.length > 0 ? t("、{n} 個のリレーに届いた", { n: relays.length }) : "")}
      accessibilityHint={t("押すと、届いたリレーを見られます")}
      disabled={relays.length === 0}
      onPress={() =>
        openSheet({
          title: t("{n} 個のリレーに届きました", { n: relays.length }),
          header: (
            <Txt tone="sub" className="px-[12px] pb-[6px] text-[12px] leading-[18px]">
              {t("相手がこのリレーから DM を読んでいれば届きます。相手に見えないときは、相手の DM 用リレー（kind 10050）を確かめてもらってください")}
            </Txt>
          ),
          items: relays.map((url) => ({ label: hostOf(url), icon: "server" as const, onPress: () => void Clipboard.setStringAsync(url).then(() => toast(t("コピーしました"))) })),
        })
      }
      hitSlop={8}
      className="flex-row items-center gap-[3px] px-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {read ? (
        <Txt testID="dm-read" tone="accent" className="text-[11px] font-bold" accessibilityLabel={t("既読（相手が読みました）")}>
          {t("既読")}
        </Txt>
      ) : (
        <>
          <Icon name="check" size={12} tone="sub" weight={2.4} />
          <Txt tone="sub" className="text-[11px]">
            {t("送信済み")}
            {relays.length > 0 ? t(" · {n} リレー", { n: relays.length }) : ""}
          </Txt>
        </>
      )}
    </Pressable>
  );
}

/** メッセージのひとこと（返信先・検索・転送に出す） */
function previewText(m: DmMessage): string {
  const mime = m.file?.mime ?? m.local?.mime;
  if (mime) return mime.startsWith("video/") ? t("動画") : mime.startsWith("image/") ? t("写真") : t("ファイル");
  return readableRefs(m.content);
}

/** 文に言葉を含むメッセージ（新しい順。写真・動画は除く） */
function searchMessages(messages: DmMessage[], query: string): DmMessage[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return messages.filter((m) => !m.file && !m.local && m.content.toLowerCase().includes(q)).reverse();
}

/**
 * メッセージの emoji タグから、その名前の画像の URL。名前は送った人が書いたものなので、自分の持ちものだけを引く
 * （「:constructor:」のような名前で引くと、URL の代わりに関数が返り、画像の部品に渡って会話を開くたびに落ちていた）
 */
function ownEmojiUrl(emojis: Record<string, string> | undefined, code: string): string | undefined {
  if (!emojis || !Object.hasOwn(emojis, code)) return undefined;
  const url = emojis[code];
  return typeof url === "string" ? url : undefined;
}

/** スタンプだけのメッセージなら、その画像（同梱ののろしスタンプか、中の emoji タグ） */
function stampOf(m: DmMessage): string | undefined {
  if (m.file || m.local) return undefined;
  const code = m.content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  if (!code) return undefined;
  return stampByShortcode(code)?.uri ?? ownEmojiUrl(m.emojis, code);
}

/** コピーできる画像（暗号化した写真・送っている途中の写真・スタンプ）があるか */
function imageOf(m: DmMessage): boolean {
  const mime = m.file?.mime ?? m.local?.mime;
  if (mime) return mime.startsWith("image/");
  return !!stampOf(m);
}

/** 画像をコピーする。暗号化した写真は、この端末で復号したものを使う */
async function copyMessageImage(m: DmMessage) {
  try {
    const uri = m.local?.uri ?? (m.file ? (cachedDmMedia(m.file) ?? (await loadDmMedia(m.file))) : stampOf(m));
    if (!uri) throw new Error(t("画像が見つかりません"));
    await copyImage(uri);
    toast(t("画像をコピーしました"));
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  }
}

/** 写真・動画・ファイルを共有シートに渡す（iPhone：写真に保存・「ファイル」に保存・ほかのアプリで開く） */
async function shareMessageMedia(m: DmMessage) {
  try {
    const uri = m.local?.uri ?? (m.file ? (cachedDmMedia(m.file) ?? (await loadDmMedia(m.file))) : null);
    if (!uri) throw new Error(t("ファイルが見つかりません"));
    shareFile(uri);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), "error");
  }
}

/** 長押しのメニューに並べるスタンプ（最近使ったもの → のろしスタンプ → 文字スタンプ）。押すとリアクションとして付ける */
function StampStrip({ onPick }: { onPick: (c: EmojiChoice) => void }) {
  const recents = usePrefs((p) => p.recentEmojis);
  const list = useMemo(() => {
    const seen = new Set<string>();
    const out: EmojiChoice[] = [];
    for (const r of recents) {
      const code = r.label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
      if (!code) continue;
      const stamp = stampByShortcode(code);
      const choice: EmojiChoice | null = stamp ? { label: r.label, stamp } : r.url ? { label: r.label, custom: { shortcode: code, url: r.url } } : null;
      if (choice && !seen.has(r.label)) {
        seen.add(r.label);
        out.push(choice);
      }
    }
    for (const s of [...CHARACTER_STAMPS, ...MOJI_STAMPS]) {
      const label = `:${s.shortcode}:`;
      if (!seen.has(label)) {
        seen.add(label);
        out.push({ label, stamp: s });
      }
    }
    return out.slice(0, 24);
  }, [recents]);
  return (
    <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 6 }}>
      {list.map((c) => (
        // 押すと少しふくらみ、離すとばねで戻る（付けるものを選んでいる手ごたえ）
        <Squish
          key={c.label}
          accessibilityRole="button"
          accessibilityLabel={t("{name} を付ける", { name: c.stamp ? stampName(c.stamp) : c.label })}
          onPress={() => onPick(c)}
          to={TAPBACK_GROW}
        >
          <View className="h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-chip">
            <Image source={c.stamp?.uri ?? c.custom?.url} style={{ width: 42, height: 42 }} contentFit="contain" transition={0} />
          </View>
        </Squish>
      ))}
    </ScrollView>
  );
}

/** メッセージを押したまま選ぶ、すぐのリアクション（ふつうのメッセージアプリと同じ並び） */
const QUICK_REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"];

/** すぐのリアクション・スタンプを押したときにふくらむ大きさ（iMessage のタップバックのように、選ぶものは沈まずにふくらむ） */
const TAPBACK_GROW = 1.12;

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** 返信先の吹き出しの、ひとこと */
function ReplyQuote({ target, mine, onPress }: { target?: DmMessage; mine: boolean; onPress?: () => void }) {
  const name = useProfileValue(target?.sender);
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("返信先")}
      onPress={onPress}
      className={`max-w-[260px] flex-row gap-[6px] rounded-[12px] px-[9px] py-[5px] ${pop ? "" : "border-l-[3px] border-accent/70 bg-chip"}`}
      style={[
        { alignSelf: mine ? "flex-end" : "flex-start" },
        pop ? { backgroundColor: colors.chip, borderWidth: chipLine - 0.5, borderColor: skin.ink, borderLeftWidth: 5, borderLeftColor: skin.hi.like, borderStyle: "dashed" } : null,
      ]}
    >
      <View className="shrink">
        <Txt tone="accent" className="text-[11px] font-bold" numberOfLines={1}>
          {target ? displayName(name, target.sender) : t("返信")}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
          {target ? previewText(target) : t("（前のメッセージ）")}
        </Txt>
      </View>
    </Pressable>
  );
}

/** 吹き出しに出すものを分ける：写真・動画・投稿と記事のカード・プロフィールのカード・文 */
function splitSegments(segments: Segment[], content: string) {
  const images = segments.filter((x): x is Extract<Segment, { type: "image" }> => x.type === "image");
  const videos = segments.filter((x): x is Extract<Segment, { type: "video" }> => x.type === "video");
  // 送られてきた投稿・記事は、文の中の参照を抜いて、吹き出しの下にカードで出す（X の「DM で送る」と同じ見せ方）
  const embeds: DmEmbed[] = [];
  for (const x of segments) {
    if (embeds.length >= MAX_EMBEDS) break;
    if (x.type === "note" && !embeds.some((e) => e.type === "note" && e.id === x.id)) embeds.push({ type: "note", id: x.id, ref: x.ref });
    else if (x.type === "address" && !embeds.some((e) => e.type === "address" && e.naddr === x.naddr)) embeds.push({ type: "address", naddr: x.naddr });
  }
  let textSegments = segments.filter((x) => x.type !== "image" && x.type !== "video" && x.type !== "note" && x.type !== "address");
  // プロフィール（npub・nprofile）だけを送ってきたメッセージは、プロフィールのカードにする
  const filled = textSegments.filter((x) => x.type !== "text" || x.text.trim().length > 0);
  const profileCard = filled.length === 1 && filled[0].type === "mention" ? filled[0].pubkey : null;
  if (profileCard) textSegments = [];
  // 文のはじめと終わりの空白・改行は詰める（画像の URL・投稿の参照を抜いたあとに残る）
  if (textSegments[0]?.type === "text") textSegments[0] = { type: "text", text: textSegments[0].text.trimStart() };
  const lastSeg = textSegments.at(-1);
  if (lastSeg?.type === "text") textSegments[textSegments.length - 1] = { type: "text", text: lastSeg.text.trimEnd() };
  const body = textSegments.some((x) => x.type !== "text" || x.text.length > 0) ? content : "";
  return { images, videos, embeds, textSegments, profileCard, body };
}

/** 吹き出しの横の小さな丸いボタン（パソコンでマウスを乗せたとき） */
function HoverButton({ icon, label, onPress }: { icon: "smile" | "corner-left"; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-[30px] w-[30px] items-center justify-center rounded-full border border-line bg-panel"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name={icon} size={16} tone="sub" />
    </Pressable>
  );
}

/** グループで、相手のまとまりの頭に出す名前 */
function SenderName({ pubkey, nicks }: { pubkey: string; nicks?: Map<string, string> }) {
  // グループでの呼び名があればそれ（Discord のサーバーのニックネーム）
  const name = useMemberName(pubkey, nicks);
  return (
    <Txt tone="sub" className="px-[4px] text-[11.5px] font-bold" numberOfLines={1}>
      {name}
    </Txt>
  );
}

/** 吹き出し。会話の画面が描き直されても、中身が同じ吹き出しは描き直さない（渡す関数は同じものにしてある） */
const Bubble = memo(function Bubble({
  m,
  mine,
  last,
  head,
  tail,
  group,
  replyTarget,
  reactions,
  me,
  onMenu,
  onReact,
  onDoubleTap,
  onJump,
  onReply,
  edited,
  tally,
  onVote,
  nicks,
  canHeart,
}: {
  m: DmMessage;
  mine: boolean;
  last: boolean;
  head: boolean;
  tail: boolean;
  group: boolean;
  replyTarget?: DmMessage;
  reactions?: ReactionGroup[];
  me: string | null;
  onMenu: (m: DmMessage) => void;
  onReact: (m: DmMessage, g: ReactionGroup) => void;
  /** ダブルタップ（❤️ を付ける） */
  onDoubleTap: (m: DmMessage) => void;
  /** 返信先へ移る */
  onJump: (id: string) => void;
  /** 返信する（左へはらう・パソコンでマウスを乗せたときのボタン） */
  onReply?: (m: DmMessage) => void;
  /** 書き直した文（あれば、本文の代わりに出して「編集済み」と添える） */
  edited?: string;
  /** 投票のメッセージなら、その数 */
  tally?: PollTally;
  onVote?: (m: DmMessage, choices: number[]) => void;
  /** グループでの呼び名 */
  nicks?: Map<string, string>;
  /** ダブルタップで ❤️ を付けられる（署名できる）。付けられるときだけ、吹き出しの上にハートを出す */
  canHeart?: boolean;
}) {
  countRender("DmBubble");
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // ふつうのメッセージアプリと同じく、ダブルタップで ❤️（押すのは 1 回ずつ数える）。吹き出しの上に大きなハートがぽんっと出る
  const lastTap = useRef(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const tap = () => {
    if (m.status) {
      if (m.status === "failed") openFailedMenu(m);
      return;
    }
    const now = Date.now();
    if (now - lastTap.current < 320) {
      lastTap.current = 0;
      onDoubleTap(m);
      if (canHeart) setHearts((h) => [...h.slice(-1), now]);
    } else lastTap.current = now;
  };
  // 自分が送ったばかりの吹き出しは、入力欄のほうから、すっと上がって入る（iMessage・Messenger のように）。
  // 開いているあいだに届いた相手の吹き出しは、下からふわっと浮かぶ（さかのぼって出た過去の吹き出しは動かさない）。
  // 決めるのは吹き出しが出たときの 1 回だけ（一覧の行が別のメッセージに使い回されたら決め直す）
  const [sent, setSent] = useState(() => ({ id: m.id, play: entryOf(m, mine) }));
  if (sent.id !== m.id) setSent({ id: m.id, play: entryOf(m, mine) });
  // 同じ吹き出しを、さかのぼって戻ってきたときに浮かべ直さない
  useEffect(() => {
    if (sent.play === "rise") rememberArrival(sent.id);
  }, [sent]);
  // 吹き出しが出た時刻（このあとに付いたリアクションの札だけ、ぽんっと出す）
  const [born] = useState(nowMs);
  // 一度でもリアクションの札があったら、なくなっても並びを残す（最後の札もふわっと消えてから外す）
  const [hadReactions, setHadReactions] = useState(!!reactions?.length);
  if (reactions?.length && !hadReactions) setHadReactions(true);
  const pending = m.status === "sending";
  const failed = m.status === "failed";
  const media = !!(m.file || m.local);
  const content = edited ?? m.content;
  // 自分へのメンション（@みんなを含む）は吹き出しに色を付ける（LINE・Discord と同じ）
  const mentioned = !mine && mentionsMe(content, me);
  // のろしスタンプだけのメッセージは大きく出す（中の emoji タグ、のろしスタンプ、自分の絵文字セットの順に探す）
  const code = media ? "" : (content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1] ?? "");
  const customs = useMyLists((s) => s.emojis);
  const stampUri = code ? (ownEmojiUrl(m.emojis, code) ?? stampByShortcode(code)?.uri ?? customs.find((c) => c.shortcode === code)?.url) : undefined;
  // リンク・nostr: の参照・ハッシュタグ・カスタム絵文字を押せる・見えるようにする。画像・動画の URL は吹き出しの下に出す
  const segments = useMemo(
    () => (media || m.x?.poll ? [] : parseContent(content, Object.entries(m.emojis ?? {}).map(([k, url]) => ["emoji", k, url]))),
    [content, m.emojis, media, m.x?.poll],
  );
  const { images, videos, embeds, textSegments, profileCard, body } = useMemo(() => splitSegments(segments, content), [segments, content]);
  // 絵文字だけ（3 つまで）のメッセージは、吹き出しの地なしで大きく出す（送れなかったものは、わかるよう吹き出しのまま）
  const jumbo =
    !failed && !stampUri && !m.x?.poll && embeds.length === 0 && !profileCard && textSegments.every((x) => x.type === "text")
      ? jumboEmojiCount(body)
      : 0;
  // リンクのプレビューは、自分とフォローしている人のメッセージだけ（知らない人のリンクを開いただけで、読んだことが相手のサイトにわからないように）
  const follows = useFollows();
  const linkPreviews = usePrefs((p) => p.linkPreviews);
  const previewLink =
    linkPreviews && embeds.length === 0 && !profileCard && images.length === 0 && videos.length === 0 && (mine || follows.has(m.sender))
      ? (textSegments.find((x): x is Extract<Segment, { type: "link" }> => x.type === "link")?.url ?? null)
      : null;
  // まとまりの中の吹き出しは、つながって見えるよう内側の角を小さく（Messenger と同じ。しっぽは付けない）
  const near = 5;
  const corners = mine
    ? { borderTopRightRadius: head ? 18 : near, borderBottomRightRadius: tail ? 18 : near }
    : { borderTopLeftRadius: head ? 18 : near, borderBottomLeftRadius: tail ? 18 : near };
  // パソコン（Web 版・Mac アプリ）では、マウスを乗せると吹き出しの横にリアクション・返信のボタンを出す（長押しに気づかなくても使えるように）
  const [hover, setHover] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverable = Platform.OS === "web" && !m.status;
  // ボタンへ動かすあいだに消えないよう、離れてから少し待って隠す
  const enter = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    setHover(true);
  };
  const leave = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHover(false), 250);
  };
  useEffect(() => () => void (leaveTimer.current && clearTimeout(leaveTimer.current)), []);
  const bubbleBody = (
    <>
    {/* 左へはらうと返信（送っている途中・送れなかったものは返信できない） */}
      <SwipeReply enabled={!!onReply && !m.status} onReply={() => onReply?.(m)} rowStyle={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        {hover ? (
          <View
            className="absolute top-0 flex-row gap-[4px]"
            style={mine ? { right: "100%", paddingRight: 6 } : { left: "100%", paddingLeft: 6 }}
          >
            <HoverButton icon="smile" label={t("リアクション・スタンプ・コピー")} onPress={() => onMenu(m)} />
            {onReply ? <HoverButton icon="corner-left" label={t("返信")} onPress={() => onReply(m)} /> : null}
          </View>
        ) : null}
        {/* 相手のまとまりの最後にだけアイコン（ほかは同じ幅をあけてそろえる） */}
        {!mine ? (
          <View style={{ width: 28 }}>
            {tail ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("プロフィールを開く")} onPress={() => router.push(`/user/${m.sender}`)}>
                <Avatar pubkey={m.sender} size={28} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View className="shrink gap-[3px]" style={{ alignItems: mine ? "flex-end" : "flex-start", minWidth: 0 }}>
          {head && group && !mine ? <SenderName pubkey={m.sender} nicks={nicks} /> : null}
          {head && m.proto === "nip04" ? <Tag kind="legacy" label={t("NIP-04 旧形式")} size={9} /> : null}
          {m.replyTo ? <ReplyQuote target={replyTarget} mine={mine} onPress={() => onJump(m.replyTo!)} /> : null}
          {m.x?.poll && tally && !media ? (
            <PollCard
              m={m}
              tally={tally}
              mine={mine}
              canVote={!!onVote && !m.status}
              onVote={(choices) => onVote?.(m, choices)}
              onLongPress={pending || failed ? undefined : () => onMenu(m)}
            />
          ) : media ? (
            <DmMedia
              file={m.file}
              local={m.local}
              dim={pending || failed}
              onPress={failed ? () => openFailedMenu(m) : undefined}
              onLongPress={pending || failed ? undefined : () => onMenu(m)}
            />
          ) : stampUri ? (
            <Pressable onPress={tap} onLongPress={() => onMenu(m)} delayLongPress={350} accessibilityHint={t("ダブルタップで ❤️、長押しで返信・リアクション")}>
              <Image
                source={stampUri}
                style={{ width: 120, height: 120, opacity: pending || failed ? 0.55 : 1 }}
                contentFit="contain"
                accessibilityLabel={t("スタンプ {code}", { code })}
              />
            </Pressable>
          ) : jumbo > 0 ? (
            <Pressable
              testID="dm-jumbo"
              accessibilityRole="button"
              accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("相手"), time: clockTime(m.createdAt), text: body.trim() })}
              onPress={tap}
              onLongPress={() => onMenu(m)}
              delayLongPress={350}
              accessibilityHint={t("ダブルタップで ❤️、長押しで返信・転送・コピー")}
              style={{ opacity: pending ? 0.6 : 1, paddingHorizontal: 2 }}
            >
              <Txt style={{ fontSize: jumboSize(jumbo), lineHeight: Math.round(jumboSize(jumbo) * 1.22) }} maxFontSizeMultiplier={1.3}>
                {body.trim()}
              </Txt>
            </Pressable>
          ) : body ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("{who}、{time}：{text}", { who: mine ? t("あなた") : t("相手"), time: clockTime(m.createdAt), text: body })}
              onPress={tap}
              onLongPress={() => onMenu(m)}
              delayLongPress={350}
              accessibilityHint={t("ダブルタップで ❤️、長押しで返信・転送・コピー")}
              style={{
                ...(pop
                  ? {
                      // ポップ：自分は淡いピンク・相手は白（メンションは淡い水色）。太い線と、小さなずらした影
                      backgroundColor: failed ? colors.soft : mine ? skin.hi.like : mentioned ? skin.hi.reply : colors.panel,
                      borderWidth: chipLine,
                      borderColor: failed ? colors.hot : skin.ink,
                      boxShadow: `2px 2px 0 ${skin.ink}`,
                      marginRight: 2,
                      marginBottom: 2,
                    }
                  : {
                      backgroundColor: failed || mentioned ? colors.soft : mine ? colors.accent : colors.chip,
                      borderWidth: failed || mentioned ? 1.5 : 0,
                      borderColor: failed ? colors.hot : colors.accent,
                    }),
                borderRadius: 18,
                ...corners,
                paddingVertical: 8,
                paddingHorizontal: 13,
                maxWidth: "100%",
                // 届くまでは少し淡く（Web 版は届いたらすっと濃くなる）
                opacity: pending ? 0.7 : 1,
                ...BUBBLE_FADE,
              }}
            >
              {pop && (mine || mentioned) && !failed ? (
                // 淡い色の地なので、夜でも濃い文字で
                <PaletteScope theme={paperTheme(colors)}>
                  <BodyText tone="fg">
                    {textSegments.map((seg, i) => (
                      <DmSegment key={i} seg={seg} tone="fg" />
                    ))}
                  </BodyText>
                  {edited !== undefined ? (
                    <Txt tone="sub" className="mt-[1px] text-[10.5px]">
                      {t("編集済み")}
                    </Txt>
                  ) : null}
                </PaletteScope>
              ) : (
                <>
              <BodyText tone={mine && !failed && !pop ? "panel" : "fg"}>
                {textSegments.map((seg, i) => (
                  <DmSegment key={i} seg={seg} tone={mine && !failed && !pop ? "panel" : "accent"} />
                ))}
              </BodyText>
              {edited !== undefined ? (
                <Txt tone={mine && !failed && !pop ? "panel" : "sub"} className="mt-[1px] text-[10.5px]" style={{ opacity: 0.8 }}>
                  {t("編集済み")}
                </Txt>
              ) : null}
                </>
              )}
            </Pressable>
          ) : null}
          <DmEmbeds embeds={embeds} profile={profileCard} link={previewLink} onLongPress={pending || failed ? undefined : () => onMenu(m)} />
          {images.length > 0 ? (
            <View style={{ width: 240 }}>
              <Gallery images={images.map((x) => ({ url: x.url, meta: x.meta }))} />
            </View>
          ) : null}
          {videos.map((v) => (
            <View key={v.url} style={{ width: 260 }}>
              <VideoPlayer url={v.url} />
            </View>
          ))}
          {hadReactions ? <ReactionChips groups={reactions ?? NO_GROUPS} me={me} onPress={(g) => onReact(m, g)} since={born} /> : null}
          {/* 時刻は会話の真ん中に出す（間があいたとき）。自分のものは、届いたかどうかだけ（いちばん新しいもの・送っている途中・送れなかったもの） */}
          {mine && (m.status || last) ? (
            <StatusSwap status={m.status ?? "sent"}>
              <DeliveryMark m={m} last={last} />
            </StatusSwap>
          ) : null}
          {hearts.length > 0 ? (
            <View pointerEvents="none" style={HEART_LAYER}>
              {hearts.map((at) => (
                <FxOnce key={at} kind="heart" onDone={() => setHearts((h) => h.filter((x) => x !== at))} style={HEART_BOX}>
                  <Txt testID="dm-heart" maxFontSizeMultiplier={1} style={{ fontSize: 44, lineHeight: 52 }}>
                    ❤️
                  </Txt>
                </FxOnce>
              ))}
            </View>
          ) : null}
        </View>
      </SwipeReply>
    </>
  );
  return (
    <View
      onPointerEnter={hoverable ? enter : undefined}
      onPointerLeave={hoverable ? leave : undefined}
      style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "86%", marginTop: head ? 10 : 2 }}
    >
      {sent.play ? (
        <Enter playKey={sent.id} kind={sent.play}>
          {bubbleBody}
        </Enter>
      ) : (
        bubbleBody
      )}
    </View>
  );
});

const NO_GROUPS: ReactionGroup[] = [];

/** Web 版：届くまで淡くしていた吹き出しが、届いたらすっと濃くなる（iPhone・Android は style の transition を読まない） */
const BUBBLE_FADE = (Platform.OS === "web" ? { transitionProperty: "opacity", transitionDuration: `${DURATION.crossfade}ms` } : {}) as object;

/** いまの時刻。描くあいだに呼ぶので、関数で包む */
const nowMs = () => Date.now();

/** 開いているあいだに届いた（書かれて少ししかたっていない）とみなす長さ（秒）。相手の端末の時計のずれも見込む */
const ARRIVAL_SEC = 30;
/** 浮かべた吹き出し（さかのぼって戻ってきたとき・開き直したときに、もう一度浮かべない） */
const arrived = new Set<string>();
function rememberArrival(id: string) {
  arrived.add(id);
  if (arrived.size > 300) arrived.delete(arrived.values().next().value as string);
}

/** 吹き出しの出方：自分が送ったばかりなら send（入力欄から上がる）、届いたばかりの相手のものなら rise（下からふわっと）、ほかは動かさない */
function entryOf(m: DmMessage, mine: boolean): "send" | "rise" | null {
  if (mine) return justSent(m) ? "send" : null;
  if (m.status || arrived.has(m.id)) return null;
  return Math.abs(nowMs() / 1000 - m.createdAt) < ARRIVAL_SEC ? "rise" : null;
}

/**
 * 送信中 → 送信済み・送れませんでした の入れ替わり。新しい表示がふわっと出る（ぱっと替わらない）。
 * 送れなかったときは、小さく横に首を振る。最初に出たときは動かさない
 */
function StatusSwap({ status, children }: { status: string; children: ReactNode }) {
  const [seen, setSeen] = useState({ status, n: 0 });
  if (seen.status !== status) setSeen({ status, n: seen.n + 1 });
  const fails = useRiseCount(status === "failed");
  return (
    <Enter playKey={seen.n > 0 ? `s${seen.n}` : null} kind="fade">
      <Kick fire={fails} kind="shake" swap>
        {children}
      </Kick>
    </Enter>
  );
}

/** 吹き出しの操作（会話の画面が 1 つだけ作り、同じものを渡し続ける） */
type BubbleActions = {
  menu: (m: DmMessage) => void;
  react: (m: DmMessage, g: ReactionGroup) => void;
  doubleTap: (m: DmMessage) => void;
  jump: (id: string) => void;
  vote: (m: DmMessage, choices: number[]) => void;
  reply: (m: DmMessage) => void;
  members: () => void;
};

/** 送ったばかり（送っている途中で、押してから少ししかたっていない）の吹き出しか */
function justSent(m: DmMessage): boolean {
  return m.status === "sending" && Date.now() / 1000 - m.createdAt < 5;
}

/** ダブルタップのハートを、吹き出しのまんなかに重ねる */
const HEART_LAYER = { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" } as const;
const HEART_BOX = { position: "absolute", width: 64, height: 64, alignItems: "center", justifyContent: "center" } as const;

/** 一覧の 1 行の吹き出し（探したもの・返信先へ移ったものは、少しのあいだ色を付ける） */
const MessageRow = memo(function MessageRow({
  highlighted,
  actions,
  canSign,
  ...bubble
}: {
  m: DmMessage;
  highlighted: boolean;
  mine: boolean;
  last: boolean;
  head: boolean;
  tail: boolean;
  group: boolean;
  replyTarget?: DmMessage;
  reactions?: ReactionGroup[];
  me: string | null;
  actions: BubbleActions;
  canSign: boolean;
  edited?: string;
  tally?: PollTally;
  nicks?: Map<string, string>;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ marginHorizontal: -12, paddingHorizontal: 12, backgroundColor: highlighted ? withAlpha(colors.accent, 0.13) : undefined }}>
      <Bubble
        {...bubble}
        onMenu={actions.menu}
        onReact={actions.react}
        onDoubleTap={actions.doubleTap}
        onJump={actions.jump}
        onVote={canSign ? actions.vote : undefined}
        onReply={canSign ? actions.reply : undefined}
        canHeart={canSign}
      />
    </View>
  );
});

/** 「ここから未読」の線 */
function UnreadLine() {
  const { pop, skin, chipLine } = useSkin();
  if (pop)
    return (
      <View accessibilityRole="text" accessibilityLabel={t("ここから未読")} className="mt-[14px] flex-row items-center gap-[10px] px-[12px]">
        <View className="flex-1" style={{ height: chipLine, backgroundColor: skin.ink }} />
        <View className="rounded-full px-[11px] py-[3px]" style={{ backgroundColor: skin.hi.tab, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }}>
          <Txt className="text-[11px] font-bold" style={{ color: skin.hi.hiText }}>
            {t("ここから未読")}
          </Txt>
        </View>
        <View className="flex-1" style={{ height: chipLine, backgroundColor: skin.ink }} />
      </View>
    );
  return (
    <View accessibilityRole="text" accessibilityLabel={t("ここから未読")} className="mt-[14px] flex-row items-center gap-[10px] px-[12px]">
      <View className="h-[1.5px] flex-1 bg-accent" style={{ opacity: 0.6 }} />
      <View className="rounded-full bg-soft px-[10px] py-[3px]">
        <Txt tone="accent" className="text-[11px] font-bold">
          {t("ここから未読")}
        </Txt>
      </View>
      <View className="h-[1.5px] flex-1 bg-accent" style={{ opacity: 0.6 }} />
    </View>
  );
}

const rowKey = (r: Row) => r.key;
const LIST_PADDING = { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 14 };

/** 会話の上に固定したメッセージ。押すとその場所へ、✕ で外す */
function PinnedBar({ m, onPress, onUnpin }: { m: DmMessage; onPress: () => void; onUnpin: () => void }) {
  const { pop, skin, chipLine } = useSkin();
  return (
    <View className="flex-row items-center gap-[8px] border-b border-line bg-panel py-[6px] pl-[12px] pr-[6px]" style={pop ? { borderBottomWidth: chipLine, borderBottomColor: skin.ink } : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("固定したメッセージ：{text}。押すとその場所へ", { text: previewText(m) })}
        onPress={onPress}
        className="flex-1 flex-row items-center gap-[8px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View className={`h-[28px] w-[28px] items-center justify-center rounded-[9px] ${pop ? "" : "bg-soft"}`} style={pop ? { backgroundColor: skin.hi.tab, borderWidth: chipLine, borderColor: skin.ink } : undefined}>
          <Icon name="pin" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
        </View>
        <View className="flex-1">
          <Txt tone="accent" className="text-[11px] font-bold">
            {t("固定したメッセージ")}
          </Txt>
          <Txt className="text-[13px]" numberOfLines={1}>
            {previewText(m) || t("（メッセージ）")}
          </Txt>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("固定を外す")} onPress={onUnpin} hitSlop={6} className="h-[32px] w-[32px] items-center justify-center">
        <Icon name="close" size={16} tone="sub" />
      </Pressable>
    </View>
  );
}

/** 会話のいちばん上：相手のアイコンと名前、暗号化されていること */
function ChatIntro({ peer, name, nip05, onMembers }: { peer: string; name: string; nip05?: string; onMembers: () => void }) {
  // 相手が DM 用リレー（kind 10050）を公開していないと、代わりのリレーへ送る。相手のクライアントがそこを読んでいないと届いたことに気づけない
  const inbox = useDmStore((s) => s.inbox[peer]);
  const group = isGroupKey(peer);
  const members = useMembers(peer);
  const { pop, skin, chipLine } = useSkin();
  return (
    <View className="items-center gap-[6px] px-[24px] pb-[8px] pt-[18px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={group ? t("参加者を見る") : t("{name} のプロフィール", { name })}
        onPress={group ? onMembers : () => router.push(`/user/${peer}`)}
      >
        <ConversationAvatar conv={peer} size={68} border="accent" />
      </Pressable>
      <Txt round className="text-[17px]" numberOfLines={1}>
        {name}
      </Txt>
      {nip05 ? <Handle pubkey={peer} nip05={nip05} className="text-[12px]" /> : null}
      {group ? (
        <Txt tone="sub" className="text-[12px]">
          {t("グループ · あなたと {n} 人", { n: members.length })}
        </Txt>
      ) : null}
      <View
        className={`mt-[4px] flex-row items-center gap-[6px] rounded-full px-[12px] py-[5px] ${pop ? "" : "bg-soft"}`}
        style={pop ? { backgroundColor: skin.hi.repost, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` } : undefined}
      >
        <Icon name="lock" size={12} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} weight={pop ? 2.6 : 2.2} />
        <Txt tone="accent" className="text-[11.5px] font-bold" style={pop ? { color: skin.hi.hiText } : undefined}>
          {group ? t("暗号化されたグループ") : t("暗号化された会話")}
        </Txt>
      </View>
      <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
        {group
          ? t("本文は参加者にしか読めません。1 人ずつ封筒に入れて送ります")
          : t("本文はあなたと相手にしか読めません。送った時刻もリレーにはわからないようにしています")}
      </Txt>
      {inbox?.source === "fallback" ? (
        <View className={`mt-[6px] flex-row items-start gap-[6px] rounded-[12px] px-[12px] py-[8px] ${pop ? "bg-panel" : "bg-soft"}`} style={pop ? { borderWidth: chipLine, borderColor: skin.ink } : undefined}>
          <Icon name="flag" size={13} tone="hot" />
          <Txt tone="sub" className="flex-1 text-[11.5px] leading-[17px]">
            {t("{name} は DM を受け取るリレーを公開していません。代わりに相手がふだん読んでいるリレーへ送りますが、相手のアプリによっては届いたことに気づけません", { name })}
          </Txt>
        </View>
      ) : null}
      <LoadOlderDms compact />
    </View>
  );
}

/** 会話がまだないときの、最初のひとこと */
// i18n-ignore（出すとき・入れるときに t() を通す）
const OPENERS = ["こんにちは！", "はじめまして", "よろしくお願いします"];

/** 予約した DM の数（会話の下に出す） */
function ScheduledNote({ conv }: { conv: string }) {
  const all = useSchedule((s) => s.items);
  const items = useMemo(() => all.filter((i) => i.kind === "dm" && i.prepared.message.peer === conv), [all, conv]);
  const { pop, skin, chipLine } = useSkin();
  if (items.length === 0) return null;
  const next = [...items].sort((a, b) => a.at - b.at)[0];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("予約した DM {n} 件。予約の一覧を開く", { n: items.length })}
      onPress={() => router.push("/scheduled")}
      className={`mx-[12px] mb-[6px] flex-row items-center gap-[8px] rounded-[14px] px-[12px] py-[7px] ${pop ? "" : "bg-soft"}`}
      // 関数の style に地の色を書かない（10-14 章）。ポップは決まった style、もちもちは押したときに淡く
      style={pop ? { backgroundColor: skin.hi.tag, borderWidth: chipLine, borderColor: skin.ink } : ({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="clock" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1} style={pop ? { color: skin.hi.hiText } : undefined}>
        {t("予約 {n} 件 · 次は {time}", { n: items.length, time: formatSendTime(next.at) })}
      </Txt>
      <Icon name="chevron-right" size={14} tone={pop ? undefined : "accent"} color={pop ? skin.hi.hiText : undefined} />
    </Pressable>
  );
}

function DmChatScreenInner() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ pubkey: string; msg?: string }>();
  const raw = params.pubkey ?? "";
  // 会話の鍵：グループは "g-…"、1 対 1 は相手の公開鍵（npub でも開ける）
  const peer = isGroupKey(raw) ? raw : (pubkeyFromInput(raw) ?? "");
  const group = isGroupKey(peer);
  const members = useMembers(peer);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const profile = useProfileValue(!group && peer ? peer : undefined);
  const peerName = useConversationName(peer);
  const all = useDmStore((s) => s.byPeer[peer] ?? EMPTY);
  // リアクションは吹き出しにせず、対象の吹き出しの下にまとめる
  // 自分の画面から消したものは出さない（相手の画面・ほかの端末には残る）
  const removed = useConvPrefs((s) => s.removed);
  const pinned = useConvPrefs((s) => s.pinned.includes(peer));
  const muted = useConvPrefs((s) => s.muted.includes(peer));
  // 投票の数・アナウンス・送信取消・編集・呼び名（会話の中の知らせから組み立てる。extras.ts）
  const chat = useMemo(() => chatState(all, me), [all, me]);
  // グループの中の、ミュートした人のメッセージは出さない（1 対 1 は、会話ごと一覧に出していない）
  const mutedPeople = useMutedPubkeys();
  const messages = useMemo(() => {
    const gone = new Set(removed);
    return all.filter((m) => !isQuiet(m) && !gone.has(m.id) && !chat.hidden.has(m.id) && !(group && m.sender !== me && mutedPeople.has(m.sender)));
  }, [all, removed, chat, group, me, mutedPeople]);
  const reactions = useMemo(() => groupReactions(all), [all]);
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);
  // 打っている文・下書き・「@名前」は入力欄（Composer）が持つ。ここで持つと、1 文字打つたびに吹き出しを全部描き直していた
  const composer = useRef<ComposerHandle>(null);
  const [replyTo, setReplyTo] = useState<DmMessage | null>(null);
  // 書き直しているメッセージ（Discord の編集。送ると、そのメッセージの文が替わる）
  const [editing, setEditing] = useState<DmMessage | null>(null);
  const [uploading, setUploading] = useState(false);
  // 送る前の欄に置いた写真・動画（送信を押すまで送らない。会話を替えたら空にする）
  const [staged, setStaged] = useState<PickedMedia[]>([]);
  const stagedRef = useRef<PickedMedia[]>([]);
  const [stagedFor, setStagedFor] = useState(peer);
  if (stagedFor !== peer) {
    setStagedFor(peer);
    setStaged([]);
  }
  useEffect(() => {
    stagedRef.current = staged;
  }, [staged]);
  const listRef = useRef<FlatList<Row>>(null);
  const unknownGroup = group && members.length === 0;

  // 見えている間だけ（上にプロフィールなどを重ねていないとき）新着の触覚を鳴らさず、既読にする
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      useDmStore.setState({ activePeer: peer });
      return () => {
        setFocused(false);
        useDmStore.setState({ activePeer: null });
      };
    }, [peer]),
  );
  useEffect(() => {
    if (focused) markRead(peer);
  }, [peer, all.length, focused]);
  // 相手の DM 用リレーを先に調べておく（押してから待たないように）。
  // ただし、知らない人（安全の設定の「知らない人」とわかった相手）で、自分からまだ送っていない会話＝リクエストでは、先につながない。
  // DM 用リレーは相手が好きに書けるので、知らない人からのリクエストを開いただけでつなぐと、その人のリレーに
  // 自分の IP と（鍵がアプリの中にあるときは）認証の署名が届き、「読んだ」ことが伝わっていた。送るときには今までどおりつなぐ。
  // 自分から新しく送る相手（まだ知らない人とわかっていない・フォローがまだない）は、今までどおり先につなぐ
  const sentBefore = useDmStore((s) => peerUnread(s, peer).mine);
  const isStranger = useStrangerCheck();
  const memberKey = group ? members.join(",") : peer;
  const strangerHere = useMemo(() => memberKey.split(",").some((p) => isStranger(p)), [memberKey, isStranger]);
  // つなぐかどうか（true / false）だけを見てやり直す。最初の 1 通を送った瞬間（sentBefore が変わる）や、ほかの人の調べが
  // 終わるたびにやり直すと、つないでおいたリレーをいったん手放して切り、送るときにつなぎ・認証し直すことになる
  const warm = sentBefore || !strangerHere;
  useEffect(() => {
    if (!peer || !canSign || unknownGroup || !warm) return undefined;
    return prepareDm(peer);
  }, [peer, canSign, unknownGroup, warm]);
  // 既読：見えているあいだに相手の新しいメッセージが見えたら、相手にだけ知らせる（1 対 1 で、相手も Noroshi で対応しているとき。
  // 知らない人からのリクエストでは送らない＝読んだことを伝えない）。送るか・いつ送るかは receipts.ts が決める
  useSendReadReceipts(peer, messages, focused, warm);
  // 開いたときにどこまで読んでいたか（「ここから未読」の線。開いているあいだは動かさない。LINE・Slack と同じ）
  // （DM を読み込み終わるまで＝持ち主が決まるまでは、どこまで読んだかもわからないので線を出さない）
  const dmOwner = useDmStore((s) => s.owner);
  const readKey = dmOwner ? `${dmOwner}:${peer}` : "";
  const [readAt, setReadAt] = useState(() => ({ key: readKey, at: readKey ? readMark(peer) : Infinity }));
  if (readAt.key !== readKey) setReadAt({ key: readKey, at: readKey ? readMark(peer) : Infinity });
  // 会話の上に固定したメッセージ
  const pinnedMsgId = useConvPrefs((s) => s.pinnedMsg[peer]);
  const starredIds = useConvPrefs((s) => s.starred);
  const pinnedMsg = pinnedMsgId ? byId.get(pinnedMsgId) : undefined;
  // 開いたときに未読だった、自分へのメンション（上に「メンションがあります」を出し、押すとそこへ）
  const [mentionSeen, setMentionSeen] = useState<string | null>(null);
  const firstMention = useMemo(
    () => messages.find((m) => m.sender !== me && m.createdAt > readAt.at && mentionsMe(chat.edits.get(m.id) ?? m.content, me))?.id ?? null,
    [messages, me, readAt, chat],
  );
  const mentionJump = firstMention && firstMention !== mentionSeen ? firstMention : null;
  // いちばん新しい自分のメッセージ（「送信済み」を出す。新しい方から探す）
  const lastMineId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].sender === me && !messages[i].status) return messages[i].id;
    return undefined;
  }, [messages, me]);

  // 新しい順に並べ、inverted の一覧で下から積む
  const rows = useMemo(() => {
    const out: Row[] = [];
    let lastDay = "";
    // 相手の最初の未読（自分のメッセージより後ろは読んだものとみなす）
    const firstUnread = messages.find((m) => m.sender !== me && m.createdAt > readAt.at && !m.status)?.id;
    messages.forEach((m, i) => {
      if (m.id === firstUnread) out.push({ kind: "unread", key: "unread" });
      // 送信取消・アナウンス・アイコン・呼び名・退出などは、会話の真ん中に小さく
      if (isSystem(m)) {
        out.push({ kind: "system", key: m.id, m });
        return;
      }
      const day = dateLabel(m.createdAt);
      const newDay = day !== lastDay;
      const prev = messages[i - 1];
      if (newDay) {
        out.push({ kind: "date", key: `d${m.createdAt}`, label: `${day} ${clockTime(m.createdAt)}` });
        lastDay = day;
      } else if (prev && m.createdAt - prev.createdAt >= TIME_GAP) {
        out.push({ kind: "time", key: `t${m.id}`, label: clockTime(m.createdAt) });
      }
      const next = messages[i + 1];
      const joins = (a?: DmMessage, b?: DmMessage) =>
        !!a && !!b && !isSystem(a) && !isSystem(b) && a.sender === b.sender && b.createdAt - a.createdAt < GROUP_GAP && dateLabel(a.createdAt) === dateLabel(b.createdAt);
      out.push({ kind: "msg", key: m.id, m, head: newDay || !joins(prev, m), tail: !joins(m, next) });
    });
    return out.reverse();
  }, [messages, me, readAt]);

  // ─── 移る・探す・いちばん下へ ───
  const [highlight, setHighlight] = useState<string | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** メッセージの位置へ移って、少しのあいだ色を付ける（返信先・検索・写真の一覧から） */
  const jumpTo = (id: string, keep = false) => {
    const index = rows.findIndex((r) => r.kind === "msg" && r.m.id === id);
    if (index < 0) {
      toast(t("そのメッセージはまだ読み込まれていません（上へさかのぼると出ます）"));
      return;
    }
    listRef.current?.scrollToIndex({
      index,
      animated: true,
      viewPosition: 0.5,
    });
    setHighlight(id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    if (!keep) highlightTimer.current = setTimeout(() => setHighlight((h) => (h === id ? null : h)), 1800);
  };
  useEffect(() => () => void (highlightTimer.current && clearTimeout(highlightTimer.current)), []);
  // スター付きの一覧などから、メッセージを指して開いたとき：読み込めたら 1 回だけそこへ移る
  const jumped = useRef<string | null>(null);
  const hasTarget = !!params.msg && rows.some((r) => r.kind === "msg" && r.m.id === params.msg);
  useEffect(() => {
    if (!hasTarget || !params.msg || jumped.current === params.msg) return;
    jumped.current = params.msg;
    const t = setTimeout(() => jumpTo(params.msg!), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasTarget, params.msg]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(0);
  // 新しいものから順に、文に言葉を含むメッセージ
  const matches = useMemo(() => (searchOpen ? searchMessages(messages, query) : []), [messages, query, searchOpen]);
  /** 言葉が変わったら、いちばん新しいものへ移る */
  const changeQuery = (q: string) => {
    setQuery(q);
    setHit(0);
    const first = searchMessages(messages, q)[0];
    if (first) jumpTo(first.id, true);
    else setHighlight(null);
  };
  const stepHit = (d: number) => {
    if (matches.length === 0) return;
    const next = (hit + d + matches.length) % matches.length;
    setHit(next);
    jumpTo(matches[next].id, true);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    setHighlight(null);
  };

  // 上へさかのぼっているあいだに届いたメッセージを数えて、「いちばん下へ」に出す
  const [away, setAway] = useState(false);
  const awayRef = useRef(false);
  const [unseen, setUnseen] = useState(0);
  const newestRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const newest = messages.at(-1);
    if (newest && newestRef.current && newest.id !== newestRef.current && awayRef.current && newest.sender !== me) setUnseen((n) => n + 1);
    newestRef.current = newest?.id;
  }, [messages, me]);
  const toLatest = () => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setUnseen(0);
  };

  // 押したらすぐ入力欄を空にして「送信中」の吹き出しを出す。届かなかったときは吹き出しに出して残す（押すと送り直せる）。
  // 送る前の欄に置いた写真・動画があれば、それを先に送り、文はそのあとに続ける
  const send = async (stamp?: EmojiChoice) => {
    // 打っている文は、押したときに入力欄から読む
    const draft = composer.current?.read() ?? { text: "", picked: {} };
    // 書き直しているときは、そのメッセージの文を替える（Discord の編集）
    if (!stamp && editing) {
      const target = editing;
      const typed = draft.text.trim();
      if (!typed) return;
      // 秘密鍵が入っていたら送らずに、わけを出す（打った文は残す）
      if (stopIfSecret(typed)) return;
      setEditing(null);
      composer.current?.clear();
      feedback.send();
      try {
        await editMessage(peer, target, resolveMentions(typed, draft.picked));
        announce(t("書き直しました"));
      } catch (e) {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      }
      return;
    }
    // 「@名前」は、送るときに nostr:npub… にする（ほかのアプリでもメンションとして読める）
    const body = stamp ? stamp.label : resolveMentions(draft.text.trim(), draft.picked);
    const media = stamp ? [] : stagedRef.current;
    if (!body && media.length === 0) return;
    // 秘密鍵（nsec1…・ncryptsec1…）が入っていたら送らずに、わけを出す（打った文は残す。lib/secretGuard.ts）
    if (!stamp && stopIfSecret(body)) return;
    if (!stamp) {
      composer.current?.clear();
      if (media.length > 0) setStaged([]);
    }
    const reply = replyTo?.status ? undefined : replyTo?.id;
    setReplyTo(null);
    if (awayRef.current) toLatest();
    // 押した瞬間に「送った」の手ごたえと音（吹き出しもすぐ出る）。届かなかったら「ブブッ」と、吹き出しに残す
    feedback.send();
    // 返信先は最初の 1 つにだけ付ける
    let first = reply;
    for (const item of media) {
      try {
        await sendDmMedia(peer, item, first);
      } catch {
        feedback.error();
      }
      first = undefined;
    }
    if (!body) return;
    try {
      if (stamp) {
        const { emoji } = await resolveChoice(stamp);
        usePrefs.getState().pushRecentEmoji({ label: stamp.label, url: stamp.custom?.url });
        await sendDm(peer, body, emoji ? [["emoji", emoji.shortcode, emoji.url]] : [], false, { replyTo: first });
      } else {
        await sendDm(peer, body, [], false, { replyTo: first });
      }
      announce(t("送信しました"));
    } catch {
      feedback.error();
      announce(t("送れませんでした"));
    }
  };

  /** 予約して送る（capsule はタイムカプセル：選んだ日に届く） */
  const schedule = (capsule: boolean) => {
    const draft = composer.current?.read() ?? { text: "", picked: {} };
    const body = resolveMentions(draft.text.trim(), draft.picked);
    if (!body) {
      toast(t("先にメッセージを書いてください"), "error");
      return;
    }
    if (stopIfSecret(body)) return;
    chooseSendTime({ capsule }, async (at) => {
      if (!me) return;
      try {
        await scheduleDm(me, peer, body, at, [], { replyTo: replyTo?.id }, capsule);
        composer.current?.clear();
        setReplyTo(null);
        feedback.sent();
        toast(capsule ? t("{time} に届くように封をしました", { time: formatSendTime(at) }) : t("{time} に送ります", { time: formatSendTime(at) }));
      } catch (e) {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      }
    });
  };

  const openLater = () =>
    openSheet({
      title: t("あとで送る"),
      items: [
        { label: t("時刻を決めて送る"), icon: "clock", hint: t("予約送信。その時刻に送ります"), onPress: () => schedule(false) },
        { label: t("タイムカプセル"), icon: "envelope", hint: t("封をして、選んだ日に届けます（何か月・何年先でも）"), onPress: () => schedule(true) },
        { label: t("予約の一覧"), icon: "list", onPress: () => router.push("/scheduled") },
      ],
    });

  const react = (target: DmMessage, choice: EmojiChoice) =>
    void (async () => {
      // 付けた瞬間に手ごたえ（届くのを待たない）
      feedback.pop();
      try {
        const { content, emoji } = await resolveChoice(choice);
        if (choice.stamp || choice.custom) usePrefs.getState().pushRecentEmoji({ label: choice.label, url: choice.custom?.url });
        await reactDm(peer, target, content === "+" ? "❤️" : content, emoji);
      } catch (e) {
        feedback.error();
        toast(e instanceof Error ? e.message : String(e), "error");
      }
    })();

  /** すべての絵文字・スタンプから選んで付ける */
  const openReactionPicker = (m: DmMessage) =>
    openSheet({
      title: t("リアクション"),
      header: <EmojiPicker height={300} onPick={(c) => closeSheet(() => react(m, c))} />,
      items: [],
    });

  /** 投票に答える（押した瞬間に手ごたえ。数は答えが届くと変わる） */
  const vote = (poll: DmMessage, choices: number[]) => {
    feedback.pop(choices.length > 0);
    void votePoll(peer, poll, choices).catch((e: unknown) => {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    });
  };

  /** ダブルタップ：❤️ を付ける（もう付けていたら何もしない） */
  const heart = (m: DmMessage) => {
    if (!canSign) return;
    if (me && reactions.get(m.id)?.some((g) => g.emoji === "❤️" && g.by.includes(me))) return;
    react(m, { label: "❤️" });
  };

  /** 自分の画面からだけ消す（NIP-17 には相手の画面から消す方法がない） */
  const removeMine = (m: DmMessage) =>
    Alert.alert(t("自分の画面から消しますか？"), t("この端末の一覧から消えます。相手の画面・ほかの端末には残ります。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: () => {
          removeForMe(m.id);
          if (replyTo?.id === m.id) setReplyTo(null);
        },
      },
    ]);

  /** 吹き出しの長押し：すぐのリアクション・返信・コピー・編集・送信取消・転送 */
  const openMessageMenu = (m: DmMessage) => {
    openSheet({
      title: t("{who} · {time}", { who: m.sender === me ? t("あなた") : t("メッセージ"), time: clockTime(m.createdAt) }),
      header:
        canSign && !m.status ? (
          <View className="gap-[6px]">
          <View className="flex-row items-center justify-between px-[6px] py-[4px]">
            {/* メニューが開くと、すぐのリアクションが左から順にぽんっと出る（iMessage のタップバックのように） */}
            {QUICK_REACTIONS.map((e, i) => (
              <Enter key={e} playKey={m.id} kind="pop" delay={staggerDelay(i)}>
                <Squish accessibilityRole="button" accessibilityLabel={t("{name} を付ける", { name: e })} onPress={() => closeSheet(() => react(m, { label: e }))} to={TAPBACK_GROW}>
                  <View className="h-[46px] w-[46px] items-center justify-center rounded-full bg-chip">
                    <Txt className="text-[24px]">{e}</Txt>
                  </View>
                </Squish>
              </Enter>
            ))}
            <Enter playKey={m.id} kind="pop" delay={staggerDelay(QUICK_REACTIONS.length)}>
              <Squish accessibilityRole="button" accessibilityLabel={t("ほかの絵文字・スタンプ")} onPress={() => closeSheet(() => openReactionPicker(m))} to={MOTION.pressIcon}>
                <View className="h-[46px] w-[46px] items-center justify-center rounded-full bg-chip">
                  <Icon name="plus" size={20} tone="sub" />
                </View>
              </Squish>
            </Enter>
          </View>
          <StampStrip onPick={(c) => closeSheet(() => react(m, c))} />
          </View>
        ) : undefined,
      items: messageMenuItems(m),
    });
  };

  /** 吹き出しの長押しのメニューの行。よく使うものを上に 6 つまで、ほかは「そのほか…」に */
  const messageMenuItems = (m: DmMessage): SheetItem[] => {
    const media = !!(m.file || m.local);
    const ok = !m.status;
    const mine = m.sender === me;
    const sign = canSign && ok;
    const items: SheetItem[] = [];
    if (sign)
      items.push({
        label: t("返信"),
        icon: "corner-left",
        onPress: () => {
          setEditing(null);
          setReplyTo(m);
          composer.current?.focus();
        },
      });
    if (imageOf(m) && canCopyImage()) items.push({ label: t("画像をコピー"), icon: "image", onPress: () => void copyMessageImage(m) });
    else if (!media && !stampOf(m) && !m.x?.poll)
      items.push({ label: t("文をコピー"), icon: "copy", onPress: () => void Clipboard.setStringAsync(chat.edits.get(m.id) ?? m.content).then(() => toast(t("コピーしました"))) });
    // 自分の文のメッセージは書き直せる（Discord の編集）。ほかのアプリでは、新しいメッセージに見える
    if (sign && mine && !media && !stampOf(m) && !m.x?.poll)
      items.push({
        label: t("編集"),
        icon: "edit",
        onPress: () => {
          setReplyTo(null);
          setEditing(m);
          composer.current?.setText(chat.edits.get(m.id) ?? m.content);
          composer.current?.focus();
        },
      });
    // 送信取消（LINE）。Noroshi の画面からは消える。ほかのアプリには残ることがある
    if (sign && mine)
      items.push({
        label: t("送信を取り消す"),
        icon: "trash",
        tone: "hot",
        onPress: () =>
          Alert.alert(t("送信を取り消しますか？"), t("参加者の Noroshi の画面から消えます。ほかのアプリには残ることがあります。"), [
            { text: t("やめる"), style: "cancel" },
            {
              text: t("取り消す"),
              style: "destructive",
              onPress: () => {
                if (replyTo?.id === m.id) setReplyTo(null);
                if (editing?.id === m.id) setEditing(null);
                void unsendMessage(peer, m).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
              },
            },
          ]),
      });
    if (sign && !(m.local && !m.file)) items.push({ label: t("転送"), icon: "share", onPress: () => openForward(m) });
    if (ok) items.push({ label: t("そのほか…"), icon: "more", onPress: () => openMessageMore(m) });
    return items;
  };

  /** 長押しのメニューの「そのほか…」：アナウンス・固定・スター・保存・自分の画面から消す */
  const openMessageMore = (m: DmMessage) => {
    const media = !!(m.file || m.local);
    const items: SheetItem[] = [];
    // アナウンス（LINE）：参加者みんなの会話の上に出る
    if (canSign && group) {
      const current = chat.announcement?.id === m.id;
      items.push({
        label: current ? t("アナウンスを外す") : t("アナウンスする（みんなの上に出す）"),
        icon: "megaphone",
        onPress: () =>
          void announceMessage(peer, current ? null : m, previewText(m)).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")),
      });
    }
    items.push(
      {
        label: pinnedMsgId === m.id ? t("上の固定を外す") : t("会話の上に固定（自分だけ）"),
        icon: "pin",
        onPress: () => {
          setPinnedMessage(peer, pinnedMsgId === m.id ? null : m.id);
          toast(pinnedMsgId === m.id ? t("固定を外しました") : t("会話の上に固定しました"));
        },
      },
      {
        label: starredIds.includes(m.id) ? t("スターを外す") : t("スターを付ける"),
        icon: "award",
        onPress: () => {
          const on = !useConvPrefs.getState().starred.includes(m.id);
          setStarred(m.id, on);
          toast(on ? t("スターを付けました") : t("スターを外しました"));
        },
      },
    );
    if (media && canShareFile) items.push({ label: t("保存・共有"), icon: "share", onPress: () => void shareMessageMedia(m) });
    // 吹き出しのカスタム絵文字を、自分のスタンプに足す
    const emojiItem = emojiAddItem(Object.entries(m.emojis ?? {}).map(([shortcode, url]) => ({ shortcode, url })));
    if (emojiItem) items.push(emojiItem);
    items.push({ label: t("自分の画面から消す"), icon: "trash", tone: "hot", onPress: () => removeMine(m) });
    openSheet({ title: t("そのほか"), items });
  };

  /** ほかの会話に送る（写真・動画は、置いてある暗号文をそのまま使う。鍵は宛先ごとの封筒に入る） */
  const forward = (m: DmMessage, to: string, name: string) =>
    void (async () => {
      try {
        const emojiTags = Object.entries(m.emojis ?? {}).map(([k, url]) => ["emoji", k, url]);
        if (m.file) await sendDm(to, "", [], false, { file: m.file });
        else await sendDm(to, m.content, emojiTags);
        feedback.sent();
        toast(t("{name} に転送しました", { name }));
      } catch (e) {
        feedback.error();
        toast(t("{name} に転送できませんでした（{reason}）", { name, reason: e instanceof Error ? e.message : String(e) }), "error");
      }
    })();

  const openForward = (m: DmMessage) => {
    if (m.local && !m.file) return;
    openSheet({
      title: t("転送する相手"),
      header: <ForwardTargets exclude={peer} onPick={(to, name) => closeSheet(() => forward(m, to, name))} />,
      items: [],
    });
  };

  /** 会話の写真・動画（押すとその場所へ） */
  const openMediaGallery = () =>
    openSheet({
      title: t("写真・動画"),
      header: <MediaGrid messages={messages} onPick={(id) => closeSheet(() => jumpTo(id))} />,
      items: [],
    });

  /** 見出しの「⋯」：探す・写真・ピン留め・通知 */
  const openChatMenu = () =>
    openSheet({
      title: peerName,
      items: [
        {
          label: t("会話の中を探す"),
          icon: "search",
          onPress: () => setSearchOpen(true),
        },
        { label: t("写真・動画"), icon: "image", onPress: openMediaGallery },
        {
          label: pinned ? t("ピン留めを外す") : t("一覧の上にピン留め"),
          icon: "pin",
          onPress: () => setPinned(peer, !pinned),
        },
        {
          label: muted ? t("通知を入れる") : t("通知を切る"),
          icon: muted ? "bell" : "mute",
          onPress: () => {
            if (!muted) return openConvMuteMenu(peer);
            setMutedConv(peer, false);
            toast(t("通知を入れました"));
          },
        },
        group
          ? {
              label: t("グループの設定（名前・アイコン・参加者）"),
              icon: "users",
              onPress: () => openMembers(),
            }
          : {
              label: t("プロフィールを見る"),
              icon: "user",
              onPress: () => router.push(`/user/${peer}`),
            },
      ],
    });

  // リアクションの並びを押したら、同じ絵文字を付ける（自分がもう付けていたら何もしない）
  const onReact = (m: DmMessage, g: ReactionGroup) => {
    if (!canSign || (me && g.by.includes(me))) return;
    // スタンプ・カスタム絵文字は、絵（emoji タグ）ごと付ける
    const code = g.emoji.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
    const stamp = code ? stampByShortcode(code) : undefined;
    react(m, stamp ? { label: g.emoji, stamp } : code && g.url ? { label: g.emoji, custom: { shortcode: code, url: g.url } } : { label: g.emoji });
  };

  const openStamps = () =>
    openSheet({
      title: t("スタンプ・絵文字"),
      header: (
        <EmojiPicker
          onPick={(c) => {
            if (c.stamp || c.custom) closeSheet(() => void send(c));
            else composer.current?.setText((t) => t + (c.label === "+" ? "❤️" : c.label));
          }}
        />
      ),
      items: [],
    });

  // 写真・動画は、選んだらまず送る前の欄（入力欄の上）に置く。送信を押すと、端末の中で暗号化してから置いて送る
  // （NIP-17 の kind 15。サーバーには暗号文しか置かれない。送れなかったわけは吹き出しに出し、押すと送り直せる）
  const attach = async () => {
    let picked;
    setUploading(true);
    try {
      picked = await pickMedia();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      return;
    } finally {
      setUploading(false);
    }
    stageMedia(picked);
  };

  /** 選んだ・貼り付けた・落とした写真と動画を、送る前の欄に置く（10 個まで） */
  const stageMedia = (picked: PickedMedia[]) => {
    if (picked.length === 0) return;
    const room = MAX_STAGED - stagedRef.current.length;
    if (room <= 0) {
      feedback.error();
      toast(t("一度に送れるのは {n} 個までです", { n: MAX_STAGED }), "error");
      return;
    }
    if (picked.length > room) toast(t("一度に送れるのは {n} 個までです", { n: MAX_STAGED }), "error");
    const next = [...stagedRef.current, ...picked.slice(0, room)];
    stagedRef.current = next;
    setStaged(next);
    feedback.tap();
    composer.current?.focus();
  };
  // 手書きメモ（落書きのキャンバス。docs/doodle.md）：描いた絵（PNG）を、選んだ写真と同じように送る前の欄に置く。
  // 送るときは写真と同じ道筋（端末の中で暗号化してから置き、NIP-17 の kind 15 で送る。暗号化しないまま置く道はない）
  const [drawing, setDrawing] = useState(false);
  const drawTarget = useMemo<DrawTarget>(() => ({ kind: "dm", conv: peer }), [peer]);
  const unstage = (index: number) => {
    const next = stagedRef.current.filter((_, i) => i !== index);
    stagedRef.current = next;
    setStaged(next);
    feedback.tap();
  };

  // Web 版・Mac アプリ：写真を貼り付ける・ウインドウに落とすと、送る前の欄に置く
  const [dragging, setDragging] = useState(false);
  const stageMediaRef = useRef(stageMedia);
  useEffect(() => {
    stageMediaRef.current = stageMedia;
  });
  useEffect(() => {
    if (Platform.OS !== "web" || !focused || !canSign || typeof document === "undefined") return;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const onPaste = (e: ClipboardEvent) => {
      const media = mediaFromFiles(e.clipboardData?.files ?? []);
      if (media.length === 0) return;
      e.preventDefault();
      stageMediaRef.current(media);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      const media = mediaFromFiles(e.dataTransfer?.files ?? []);
      if (media.length === 0) toast(t("送れるのは写真と動画です"), "error");
      else stageMediaRef.current(media);
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
      setDragging(false);
    };
  }, [focused, canSign]);

  /** グループの設定（名前・アイコン・呼び名・参加者・退出） */
  const openMembers = () => router.push({ pathname: "/dm/group-settings", params: { conv: peer } });

  // 吹き出しに渡す操作は、同じ関数のまま渡す（吹き出しの memo を効かせる）。中身はいちばん新しいものを ref から読む
  const latest = useRef({ openMessageMenu, onReact, heart, jumpTo, vote, openMembers });
  useEffect(() => {
    latest.current = { openMessageMenu, onReact, heart, jumpTo, vote, openMembers };
  });
  const [actions] = useState<BubbleActions>(() => ({
    menu: (m) => latest.current.openMessageMenu(m),
    react: (m, g) => latest.current.onReact(m, g),
    doubleTap: (m) => latest.current.heart(m),
    jump: (id) => latest.current.jumpTo(id),
    vote: (m, choices) => latest.current.vote(m, choices),
    reply: (target) => {
      setReplyTo(target);
      composer.current?.focus();
    },
    members: () => latest.current.openMembers(),
  }));
  const renderRow = useCallback(
    ({ item }: { item: Row }) =>
      item.kind === "unread" ? (
        <UnreadLine />
      ) : item.kind === "system" ? (
        <SystemLine m={item.m} nicks={chat.nicks} onPress={item.m.x?.announce ? () => actions.jump(item.m.x!.announce!) : undefined} />
      ) : item.kind === "date" || item.kind === "time" ? (
        <Txt tone="sub" className="mt-[18px] text-center text-[11.5px] font-bold">
          {item.label}
        </Txt>
      ) : (
        <MessageRow
          m={item.m}
          highlighted={highlight === item.m.id}
          mine={item.m.sender === me}
          last={item.m.id === lastMineId}
          head={item.head}
          tail={item.tail}
          group={group}
          replyTarget={item.m.replyTo ? byId.get(item.m.replyTo) : undefined}
          reactions={reactions.get(item.m.id)}
          me={me}
          actions={actions}
          canSign={canSign}
          edited={chat.edits.get(item.m.id)}
          tally={item.m.x?.poll ? tallyOf(chat, item.m) : undefined}
          nicks={group ? chat.nicks : undefined}
        />
      ),
    [chat, highlight, me, lastMineId, group, byId, reactions, canSign, actions],
  );
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    // inverted なので、いちばん新しいところが 0
    const a = e.nativeEvent.contentOffset.y > 360;
    if (a === awayRef.current) return;
    awayRef.current = a;
    setAway(a);
    if (!a) setUnseen(0);
  }, []);
  const onScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }) => {
    // まだ描いていない行：だいたいの位置まで動いてから、もう一度
    listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
    setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 }), 150);
  }, []);
  const peerNip05 = !group && typeof profile?.nip05 === "string" ? profile.nip05 : undefined;
  const footer = useMemo(
    () => <ChatIntro peer={peer} name={peerName} nip05={peerNip05} onMembers={actions.members} />,
    [peer, peerName, peerNip05, actions],
  );
  const typingHeader = useMemo(() => <TypingBubble peer={peer} />, [peer]);
  // グループで「@」の候補に出す人（抜けた人は出さない）
  const mentionable = useMemo(() => members.filter((p) => !chat.left.has(p)), [members, chat]);

  // 相手の公開鍵が読めない URL（壊れたリンクなど）では、送れる入力欄を出さない
  if (!peer || unknownGroup)
    return (
      <ScreenFrame>
        <Window title={t("メッセージ")} onClose={goBack}>
          <EmptyState
            title={unknownGroup ? t("このグループが見つかりません") : t("相手が見つかりません")}
            body={unknownGroup ? t("メッセージが届くと、ここに出ます") : t("リンクが壊れているか、npub の形が正しくないようです")}
          />
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={peerName}
          lead={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={group ? t("グループの設定") : t("{name} のプロフィール", { name: peerName })}
              onPress={group ? openMembers : () => router.push(`/user/${peer}`)}
              className="min-w-0 flex-1 flex-row items-center gap-[10px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <ConversationAvatar conv={peer} size={36} />
              <View className="min-w-0 shrink">
                <Txt round accessibilityRole="header" className="text-[16px]" numberOfLines={1}>
                  {peerName}
                </Txt>
                <View className="flex-row items-center gap-[4px]">
                  <Icon name="lock" size={11} tone="sub" />
                  <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
                    {group ? t("グループ · {n} 人", { n: members.length + 1 }) : t("暗号化された会話")}
                  </Txt>
                </View>
              </View>
            </Pressable>
          }
          onClose={goBack}
          right={
            <View className="flex-row items-center gap-[2px]">
              {group ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("Zapを送る")}
                  onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey: peer } }) : explainReadonly}
                  hitSlop={6}
                  className="h-[36px] w-[36px] items-center justify-center rounded-full"
                  style={({ pressed }) => ({ opacity: !canSign ? 0.45 : pressed ? 0.55 : 1 })}
                >
                  <Icon name="zap" size={21} tone="accent" />
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("会話のメニュー（探す・写真・ピン留め・通知）")}
                onPress={openChatMenu}
                hitSlop={6}
                className="h-[36px] w-[36px] items-center justify-center rounded-full"
                style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
              >
                <Icon name="more" size={21} tone="accent" />
              </Pressable>
            </View>
          }
        >
          {searchOpen ? (
            <View className="flex-row items-center gap-[6px] border-b border-line px-[10px] py-[6px]">
              <View className="flex-1">
                <TextField
                  value={query}
                  onChangeText={changeQuery}
                  placeholder={t("会話の中を探す")}
                  accessibilityLabel={t("会話の中を探す")}
                  autoFocus
                  returnKeyType="search"
                  onSubmitEditing={() => stepHit(1)}
                />
              </View>
              <Txt tone="sub" className="min-w-[44px] text-center text-[12px]" accessibilityLiveRegion="polite">
                {query.trim() ? (matches.length > 0 ? `${hit + 1} / ${matches.length}` : t("なし")) : ""}
              </Txt>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("ひとつ前（古い方）")}
                disabled={matches.length < 2}
                onPress={() => stepHit(1)}
                hitSlop={4}
                className="h-[34px] w-[30px] items-center justify-center"
                style={{ opacity: matches.length < 2 ? 0.35 : 1 }}
              >
                <Icon name="arrow-up" size={18} tone="fg" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("ひとつ次（新しい方）")}
                disabled={matches.length < 2}
                onPress={() => stepHit(-1)}
                hitSlop={4}
                className="h-[34px] w-[30px] items-center justify-center"
                style={{ opacity: matches.length < 2 ? 0.35 : 1 }}
              >
                <Icon name="chevron-down" size={20} tone="fg" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("探すのをやめる")}
                onPress={closeSearch}
                hitSlop={6}
                className="h-[34px] w-[30px] items-center justify-center"
              >
                <Icon name="close" size={18} tone="sub" />
              </Pressable>
            </View>
          ) : null}
          {chat.announcement ? (
            <AnnouncementBar
              m={chat.announcement}
              text={previewText(chat.announcement)}
              onPress={() => jumpTo(chat.announcement!.id)}
              onRemove={canSign ? () => void announceMessage(peer, null, "").catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error")) : undefined}
            />
          ) : null}
          {mentionJump ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("あなたへのメンションへ移る")}
              onPress={() => {
                jumpTo(mentionJump);
                setMentionSeen(mentionJump);
              }}
              className="flex-row items-center gap-[8px] border-b border-line bg-panel px-[12px] py-[7px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <View className="h-[24px] w-[24px] items-center justify-center rounded-full bg-accent">
                <Icon name="at" size={14} tone="panel" />
              </View>
              <Txt tone="accent" className="flex-1 text-[12.5px] font-bold">
                {t("あなたへのメンションがあります")}
              </Txt>
              <Icon name="chevron-right" size={14} tone="accent" />
            </Pressable>
          ) : null}
          {pinnedMsg ? (
            <PinnedBar m={pinnedMsg} onPress={() => jumpTo(pinnedMsg.id)} onUnpin={() => setPinnedMessage(peer, null)} />
          ) : null}
          <View className="flex-1">
            <FlatList
              ref={listRef}
              data={rows}
              inverted
              keyExtractor={rowKey}
              extraData={highlight}
              // 打っているあいだも、吹き出しの長押し・リンク・リアクションを 1 回で押せるように（既定ではキーボードを閉じるだけになる）。
              // 下へはらうとキーボードをしまう
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              // 長い会話でも、見えているあたりだけを描く（前は既定の大きさで、さかのぼるほど描く量が増えた）
              initialNumToRender={14}
              maxToRenderPerBatch={10}
              windowSize={9}
              onScroll={onScroll}
              scrollEventThrottle={100}
              onScrollToIndexFailed={onScrollToIndexFailed}
              contentContainerStyle={LIST_PADDING}
              renderItem={renderRow}
              // 一覧はさかさまに積むので、いちばん上に出すものはフッターに置く
              ListFooterComponent={footer}
              // いちばん下（いちばん新しいところ）に「入力中…」（1 対 1 のとき。小さな部品だけが置き場を読む）
              ListHeaderComponent={group ? undefined : typingHeader}
            />
            {away ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={unseen > 0 ? t("新しいメッセージ {n} 件。いちばん下へ", { n: unseen }) : t("いちばん下へ")}
                onPress={toLatest}
                className="absolute bottom-[12px] right-[14px] h-[40px] flex-row items-center gap-[6px] rounded-full bg-panel px-[12px]"
                style={{
                  boxShadow: "0 3px 12px rgba(20,10,40,0.2)",
                  borderWidth: 1,
                  borderColor: colors.line,
                }}
              >
                {unseen > 0 ? (
                  <Txt tone="accent" className="text-[12.5px] font-bold">
                    {t("新着 {n}", { n: unseen })}
                  </Txt>
                ) : null}
                <Icon name="chevron-down" size={20} tone={unseen > 0 ? "accent" : "fg"} />
              </Pressable>
            ) : null}
            {dragging ? (
              <View
                pointerEvents="none"
                className="absolute inset-[8px] items-center justify-center gap-[8px] rounded-[20px]"
                style={{
                  backgroundColor: withAlpha(colors.accent, 0.12),
                  borderWidth: 2,
                  borderStyle: "dashed",
                  borderColor: colors.accent,
                }}
              >
                <Icon name="image-plus" size={34} tone="accent" />
                <Txt tone="accent" className="text-[14px] font-bold">
                  {t("ここに落とすと、送る前の欄に置きます")}
                </Txt>
              </View>
            ) : null}
          </View>
          <ScheduledNote conv={peer} />
          {messages.length === 0 ? (
            <View className="flex-row flex-wrap justify-center gap-[8px] px-[12px] pb-[10px]">
              {canSign ? (
                OPENERS.map((opener) => (
                  <Pressable
                    key={opener}
                    accessibilityRole="button"
                    accessibilityLabel={t("「{text}」を入れる", { text: t(opener) })}
                    onPress={() => composer.current?.setText(t(opener))}
                    className="rounded-[16px] rounded-bl-[6px] bg-soft px-[12px] py-[7px]"
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  >
                    <Txt tone="accent" className="text-[13px] font-bold">
                      {t(opener)}
                    </Txt>
                  </Pressable>
                ))
              ) : (
                <Txt tone="sub" className="text-[13px]">
                  {t("DM は署名方式でログインすると使えます")}
                </Txt>
              )}
            </View>
          ) : null}
          <Composer
            ref={composer}
            peer={peer}
            group={group}
            canSign={canSign}
            members={mentionable}
            nicks={chat.nicks}
            editing={editing}
            onCancelEdit={() => setEditing(null)}
            replyTo={replyTo}
            onCancelReply={() => setReplyTo(null)}
            staged={staged}
            onUnstage={unstage}
            uploading={uploading}
            onAttach={() => void attach()}
            onDraw={() => setDrawing(true)}
            onSend={() => void send()}
            onHeart={() => void send({ label: QUICK_HEART })}
            onOpenLater={openLater}
            onOpenStamps={openStamps}
          />
        </Window>
      </KeyboardAvoidingView>
      <DrawPad
        visible={drawing}
        target={drawTarget}
        owner={me}
        onClose={() => setDrawing(false)}
        onDone={(m) => {
          setDrawing(false);
          stageMedia([m]);
        }}
      />
    </ScreenFrame>
  );
}

/** 下書きを端末に書くまでの間（打つたびに書かない。iPhone は SQLite へ同期で書く。投稿画面と同じ長さ） */
const DRAFT_SAVE_MS = 400;

/**
 * 下書きを、打ち終わって少ししてから書く。会話を替える・閉じる・裏に回る・入力欄を離れるときは、すぐ書く
 * （書くのを待つあいだにアカウントを替えたら、前のアカウントの下書きは書かない）
 */
function draftSaver() {
  let pending: { owner: string | null; peer: string; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const p = pending;
    pending = null;
    if (p && p.owner === useConvPrefs.getState().owner) saveDraft(p.peer, p.text);
  };
  const schedule = (peer: string, text: string) => {
    if (pending && pending.peer !== peer) flush();
    if (timer) clearTimeout(timer);
    timer = null;
    // 端末にあるものと同じなら書かない（開いたとき・打ち直して元に戻ったとき）
    if (loadDraft(peer) === text) {
      pending = null;
      return;
    }
    pending = { owner: useConvPrefs.getState().owner, peer, text };
    timer = setTimeout(flush, DRAFT_SAVE_MS);
  };
  return { schedule, flush };
}

/** 会話の画面から入力欄を動かすもの（送るときに文を読む・空にする・編集の文を入れる） */
type ComposerHandle = {
  read: () => { text: string; picked: Record<string, string> };
  setText: (t: string | ((prev: string) => string)) => void;
  clear: () => void;
  focus: () => void;
};

/**
 * 入力欄と、そのまわり（「@」の候補・編集中・返信先・送る前の写真）。打っている文はここだけが持つ
 * （会話の画面が持つと、1 文字打つたびに吹き出しを全部描き直していた）
 */
function Composer({
  ref,
  peer,
  group,
  canSign,
  members,
  nicks,
  editing,
  onCancelEdit,
  replyTo,
  onCancelReply,
  staged,
  onUnstage,
  uploading,
  onAttach,
  onDraw,
  onSend,
  onHeart,
  onOpenLater,
  onOpenStamps,
}: {
  ref: Ref<ComposerHandle>;
  peer: string;
  group: boolean;
  canSign: boolean;
  members: string[];
  nicks: Map<string, string>;
  editing: DmMessage | null;
  onCancelEdit: () => void;
  replyTo: DmMessage | null;
  onCancelReply: () => void;
  staged: PickedMedia[];
  onUnstage: (index: number) => void;
  uploading: boolean;
  onAttach: () => void;
  /** 手書きメモ（落書きのキャンバスを開く） */
  onDraw: () => void;
  onSend: () => void;
  onHeart: () => void;
  onOpenLater: () => void;
  onOpenStamps: () => void;
}) {
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  const { wide } = useWide();
  const input = useRef<TextInput>(null);
  // 書きかけは会話ごとに端末に残す（ほかの会話を見て戻っても消えない）
  // （開き直した直後は、会話の設定を読み終わってから下書きを読む）
  const prefsOwner = useConvPrefs((s) => s.owner);
  const draftKey = prefsOwner ? `${prefsOwner}:${peer}` : "";
  const [text, setText] = useState(() => loadDraft(peer));
  const [draftFor, setDraftFor] = useState(draftKey);
  if (draftFor !== draftKey) {
    setDraftFor(draftKey);
    // 別の会話へ移ったら、その会話の下書きに替える（設定を読み込む前に打ち始めていたら、それを残す）
    if (draftFor) setText(draftKey ? loadDraft(peer) : "");
    else if (draftKey) setText((t) => t || loadDraft(peer));
  }
  const [saver] = useState(draftSaver);
  useEffect(() => {
    if (draftKey && draftFor === draftKey) saver.schedule(peer, text);
  }, [peer, draftKey, draftFor, text, saver]);
  // 閉じる・裏に回る・Web 版でページを離れるときは、待たずに書く
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => st !== "active" && saver.flush());
    const web = Platform.OS === "web" && typeof window !== "undefined";
    if (web) window.addEventListener("pagehide", saver.flush);
    return () => {
      sub.remove();
      if (web) window.removeEventListener("pagehide", saver.flush);
      saver.flush();
    };
  }, [saver]);
  // 打った「@名前」と、その人（送るときに nostr:npub… に置き換える）
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [inputFocused, setInputFocused] = useState(false);
  useImperativeHandle(
    ref,
    () => ({
      read: () => ({ text, picked }),
      setText,
      clear: () => {
        setText("");
        setPicked({});
        // 送ったので、次に打ちはじめたらすぐ「入力中」を知らせる
        stopTyping(peer);
      },
      focus: () => input.current?.focus(),
    }),
    [text, picked, peer],
  );
  // 打っているあいだ、相手に「入力中…」を知らせる（1 対 1 で、編集していないとき。5 秒に 1 回までなどは receipts.ts が決める）
  const changeText = (v: string) => {
    setText(v);
    if (!group && !editing) noteTyping(peer, v);
  };
  // 打っているところの「@…」（グループの参加者の候補を出す）
  const mention = group ? mentionQuery(text) : null;
  const replyName = useProfileValue(replyTo?.sender);
  const typed = text.trim().length > 0;
  // 送るボタンと ❤️ の入れ替わり（入れ替わった回数。0 のあいだは動かさない）
  const sendMode = typed || staged.length > 0;
  const [sendSwap, setSendSwap] = useState({ mode: sendMode, n: 0 });
  if (sendSwap.mode !== sendMode) setSendSwap({ mode: sendMode, n: sendSwap.n + 1 });
  return (
    <>
      {group && mention !== null && canSign ? (
        <MentionSuggestions
          members={members}
          query={mention}
          nicks={nicks}
          onPick={(label, pubkey) => {
            // 打っている「@…」を、選んだ名前に置き換える
            setText((t) => `${t.replace(/@[^\s@]{0,20}$/, "")}${label} `);
            if (pubkey) setPicked((p) => ({ ...p, [label]: pubkey }));
            input.current?.focus();
          }}
        />
      ) : null}
      {editing ? (
        // 編集・返信の帯は、入力欄のうしろから、すっと出る
        <Enter playKey={editing.id} kind="rise">
        <View className="mx-[10px] mb-[-2px] flex-row items-center gap-[8px] rounded-t-[14px] bg-soft px-[12px] py-[7px]">
          <Icon name="edit" size={14} tone="accent" />
          <View className="flex-1">
            <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
              {t("メッセージを編集中")}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {previewText(editing)}
            </Txt>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("編集をやめる")}
            hitSlop={8}
            onPress={() => {
              onCancelEdit();
              setText("");
            }}
          >
            <Icon name="close" size={16} tone="sub" />
          </Pressable>
        </View>
        </Enter>
      ) : null}
      {replyTo ? (
        <Enter playKey={replyTo.id} kind="rise">
        <View
          className="mx-[10px] mb-[-2px] flex-row items-center gap-[8px] rounded-t-[14px] bg-chip px-[12px] py-[7px]"
          style={pop ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink, borderBottomWidth: 0, marginBottom: 0, borderLeftWidth: 5, borderLeftColor: skin.hi.like } : undefined}
        >
          <Icon name="corner-left" size={14} tone="accent" />
          <View className="flex-1">
            <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
              {t("{name} に返信", { name: displayName(replyName, replyTo.sender) })}
            </Txt>
            <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
              {previewText(replyTo)}
            </Txt>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t("返信をやめる")} hitSlop={8} onPress={onCancelReply}>
            <Icon name="close" size={16} tone="sub" />
          </Pressable>
        </View>
        </Enter>
      ) : null}
      {/* 置いたものがなくなっても、消える動きのあいだは並びを残す（StagedTray が自分で消える） */}
      <StagedTray items={staged} onRemove={onUnstage} onAdd={canSign && !uploading ? onAttach : undefined} />
      <View className="flex-row items-end gap-[4px] px-[8px] pb-[8px] pt-[6px]">
        <ComposerIcon icon="image-plus" label={t("写真・動画を送る（暗号化）")} dim={!canSign || uploading} onPress={!canSign ? explainReadonly : uploading ? undefined : onAttach} />
        <ComposerIcon icon="pencil" label={t("手書きメモを送る（暗号化）")} dim={!canSign || uploading} onPress={!canSign ? explainReadonly : uploading ? undefined : onDraw} />
        <ComposerIcon icon="clock" label={t("あとで送る（予約・タイムカプセル）")} dim={!canSign} onPress={canSign ? onOpenLater : explainReadonly} />
        <ComposerIcon
          icon="poll"
          label={t("投票を作る")}
          dim={!canSign}
          onPress={canSign ? () => router.push({ pathname: "/dm/new-poll", params: { conv: peer } }) : explainReadonly}
        />
        <View
          className="ml-[2px] min-h-[38px] flex-1 flex-row items-center gap-[2px] rounded-[20px] pl-[14px] pr-[4px]"
          style={pop ? { backgroundColor: colors.panel, borderWidth: chipLine, borderColor: skin.ink } : { backgroundColor: colors.chip, borderWidth: 1.5, borderColor: "transparent" }}
        >
          {/* 打っているあいだの縁と明るい地は、すっと浮かび上がる（TextField と同じ） */}
          <FocusRing on={inputFocused} radius={20} />
          <TextInput
            ref={input}
            underlineColorAndroid="transparent"
            onFocus={() => setInputFocused(true)}
            onBlur={() => {
              setInputFocused(false);
              saver.flush();
            }}
            value={text}
            onChangeText={changeText}
            placeholder={wide ? t("メッセージ（Enter で送信・Shift + Enter で改行）") : "Aa"}
            placeholderTextColor={colors.sub}
            selectionColor={colors.accent}
            accessibilityLabel={t("メッセージ")}
            editable={canSign}
            multiline
            // パソコンでは Enter で送る（Shift + Enter で改行。日本語の変換中の Enter は送らない）
            onKeyPress={
              wide
                ? (e) => {
                    const ev = e as unknown as { key: string; shiftKey?: boolean; nativeEvent: { isComposing?: boolean; keyCode?: number }; preventDefault: () => void };
                    if (ev.key !== "Enter" || ev.shiftKey || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
                    ev.preventDefault();
                    onSend();
                  }
                : undefined
            }
            style={{
              // Web 版で、打っているあいだの板（FocusRing）より上に描く
              position: "relative",
              flex: 1,
              minWidth: 0,
              maxHeight: 120,
              color: colors.fg,
              fontSize: 16,
              lineHeight: 22,
              paddingVertical: 9,
              paddingHorizontal: 0,
              outlineWidth: 0,
              outlineStyle: "none" as never,
            }}
          />
          <Squish
            accessibilityRole="button"
            accessibilityLabel={t("スタンプ・絵文字")}
            onPress={canSign ? onOpenStamps : explainReadonly}
            hitSlop={6}
            to={MOTION.pressIcon}
            style={{ opacity: canSign ? 1 : 0.45 }}
          >
            <View className="h-[36px] w-[32px] items-center justify-center">
              <Icon name="smile" size={21} tone="accent" />
            </View>
          </Squish>
        </View>
        {/* 打ちはじめると ❤️ が送るボタンに、消すと ❤️ に、ふわっと入れ替わる（開いたときは動かさない）。
            大きさは変えない（打ってすぐ押しても、押す場所が動かない） */}
        <Enter playKey={sendSwap.n > 0 ? `b${sendSwap.n}` : null} kind="fade">
          {sendMode ? (
            <Squish
              accessibilityRole="button"
              accessibilityLabel={t("送信")}
              onPress={canSign ? onSend : explainReadonly}
              onLongPress={canSign && typed && staged.length === 0 ? onOpenLater : undefined}
              hitSlop={4}
              to={MOTION.pressIcon}
              style={{ opacity: canSign ? 1 : 0.4 }}
            >
              {pop ? (
                // ポップ：黄の丸に太い線とずらした影（ホームの投稿のボタンと同じ形）
                <View className="h-[38px] w-[40px] items-center justify-center">
                  <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: skin.hi.fab, borderWidth: chipLine, borderColor: skin.ink, boxShadow: `2px 2px 0 ${skin.ink}` }}>
                    <Icon name="send" size={18} color={skin.hi.hiText} weight={2.6} />
                  </View>
                </View>
              ) : (
                <View className="h-[38px] w-[40px] items-center justify-center">
                  <Icon name="send" size={23} tone="accent" />
                </View>
              )}
            </Squish>
          ) : (
            // 何も打っていないときは ❤️ をひと押しで送る（Messenger の「いいね」と同じ置き方）
            <Squish
              accessibilityRole="button"
              accessibilityLabel={t("❤️ を送る")}
              onPress={canSign ? onHeart : explainReadonly}
              hitSlop={4}
              to={MOTION.pressIcon}
              style={{ opacity: canSign ? 1 : 0.4 }}
            >
              <View className="h-[38px] w-[40px] items-center justify-center">
                <Txt className="text-[25px] leading-[30px]" maxFontSizeMultiplier={1}>
                  {QUICK_HEART}
                </Txt>
              </View>
            </Squish>
          )}
        </Enter>
      </View>
    </>
  );
}

/** 入力欄の左のボタン（写真・あとで送る） */
function ComposerIcon({ icon, label, dim, onPress }: { icon: "image-plus" | "pencil" | "clock" | "poll"; label: string; dim?: boolean; onPress?: () => void }) {
  const { pop } = useSkin();
  return (
    <Squish accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} to={MOTION.pressIcon} style={{ opacity: dim ? 0.45 : 1 }}>
      <View className="h-[38px] w-[36px] items-center justify-center">
        <Icon name={icon} size={23} tone={pop ? "fg" : "accent"} weight={pop ? 2.5 : 2.2} />
      </View>
    </Squish>
  );
}

/** 置いた写真・動画の見分け（同じものは同じ文字。外す・足すで変わらない） */
const stagedIds = new WeakMap<PickedMedia, string>();
let stagedSeq = 0;
function stagedKey(m: PickedMedia): string {
  let k = stagedIds.get(m);
  if (!k) {
    k = `st${++stagedSeq}`;
    stagedIds.set(m, k);
  }
  return k;
}

/**
 * 送る前の欄：置いた写真・動画を並べる（× で外す・＋ で足す）。送信を押すまで送らない。
 * 欄は入力欄のうしろからすっと出て、あとから足したものはぽんっと出る。× で外したものは縮みながら薄くなって消え、
 * 全部なくなったら（送った・最後の 1 つを外した）欄ごと消える。データはすぐ外すので、消えている途中のものは送らない
 */
function StagedTray({ items, onRemove, onAdd }: { items: PickedMedia[]; onRemove: (index: number) => void; onAdd?: () => void }) {
  const { colors } = useTheme();
  const { shown, drop, clear } = useLeaving(items, stagedKey);
  const open = shown.length > 0;
  // 欄が出たときにあったもの（欄ごと上がってくるので、1 つずつは弾ませない）
  const [base, setBase] = useState(() => new Set(items.map(stagedKey)));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setBase(new Set(items.map(stagedKey)));
  }
  if (!open) return null;
  const emptied = items.length === 0;
  return (
    <Vanish gone={emptied} onGone={clear}>
      <Enter playKey="tray" kind="rise">
        <View
          accessibilityLabel={emptied ? undefined : t("送る前の写真・動画 {n} 個", { n: items.length })}
          className="mx-[10px] mb-[6px] rounded-[16px] bg-chip px-[8px] py-[8px]"
        >
          <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
            {shown.map((sh) => {
              const m = sh.item;
              const i = sh.gone ? -1 : items.indexOf(m);
              const video = m.mime.startsWith("video/");
              return (
                // 入れもの（Vanish・Enter）は、出ているものも消えている途中のものも同じにする（替えると写真を読み直して一瞬白くなる）
                <Vanish key={sh.key} gone={sh.gone && !emptied} onGone={() => drop(sh.key)}>
                  <Enter playKey={base.has(sh.key) ? null : sh.key} kind="pop">
                    <View className="h-[72px] w-[72px] overflow-hidden rounded-[12px]" style={{ backgroundColor: colors.panel }}>
                      {video ? (
                        <View className="flex-1 items-center justify-center">
                          <Icon name="play" size={24} tone="sub" />
                        </View>
                      ) : (
                        <Image source={{ uri: m.uri }} style={{ width: 72, height: 72 }} contentFit="cover" accessibilityLabel={i < 0 ? undefined : t("置いた写真")} />
                      )}
                      {video ? (
                        <View pointerEvents="none" className="absolute bottom-[4px] left-[4px] rounded-[6px] px-[4px]" style={{ backgroundColor: "rgba(0,0,0,0.55)" }}>
                          <Txt className="text-[10px] font-bold" style={{ color: "#fff" }} maxFontSizeMultiplier={1}>
                            {t("動画")}
                          </Txt>
                        </View>
                      ) : null}
                      {i < 0 ? null : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={video ? t("{n} つ目の動画を外す", { n: i + 1 }) : t("{n} つ目の写真を外す", { n: i + 1 })}
                          onPress={() => onRemove(i)}
                          hitSlop={8}
                          className="absolute right-[4px] top-[4px] h-[22px] w-[22px] items-center justify-center rounded-full"
                          style={{ backgroundColor: "rgba(0,0,0,0.6)" }}
                        >
                          <Icon name="close" size={13} color="#fff" weight={2.6} />
                        </Pressable>
                      )}
                    </View>
                  </Enter>
                </Vanish>
              );
            })}
            {onAdd && !emptied && items.length < MAX_STAGED ? (
              <Squish accessibilityRole="button" accessibilityLabel={t("写真・動画を足す")} onPress={onAdd} to={MOTION.pressIcon}>
                <View className="h-[72px] w-[72px] items-center justify-center rounded-[12px] border border-dashed" style={{ borderColor: colors.sub }}>
                  <Icon name="plus" size={22} tone="sub" />
                </View>
              </Squish>
            ) : null}
          </ScrollView>
        </View>
      </Enter>
    </Vanish>
  );
}

/** 転送する相手：最近の会話から選ぶ */
function ForwardTargets({ exclude, onPick }: { exclude: string; onPick: (conv: string, name: string) => void }) {
  const byPeer = useDmStore((s) => s.byPeer);
  const convs = useMemo(
    () =>
      Object.entries(byPeer)
        .filter(([k, list]) => k !== exclude && list.length > 0)
        .sort((a, b) => (b[1].at(-1)?.createdAt ?? 0) - (a[1].at(-1)?.createdAt ?? 0))
        .slice(0, 30)
        .map(([k]) => k),
    [byPeer, exclude],
  );
  if (convs.length === 0)
    return (
      <Txt tone="sub" className="px-[12px] py-[16px] text-center text-[13px]">
        {t("ほかの会話がまだありません")}
      </Txt>
    );
  return (
    <ScrollView style={{ maxHeight: 400 }} bounces={false}>
      {convs.map((c) => (
        <ForwardRow key={c} conv={c} onPick={onPick} />
      ))}
    </ScrollView>
  );
}

function ForwardRow({ conv, onPick }: { conv: string; onPick: (conv: string, name: string) => void }) {
  const name = useConversationName(conv);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} に転送", { name })}
      onPress={() => onPick(conv, name)}
      className="flex-row items-center gap-[12px] rounded-[14px] px-[12px] py-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <ConversationAvatar conv={conv} size={38} />
      <Txt className="flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      <Icon name="send" size={17} tone="accent" />
    </Pressable>
  );
}

/** 会話の写真・動画を、新しい順に並べる（暗号化したものも、文の中の URL も） */
const GRID_LIMIT = 60;
function MediaGrid({ messages, onPick }: { messages: DmMessage[]; onPick: (id: string) => void }) {
  const items = useMemo(() => {
    const out: { id: string; m: DmMessage; url?: string; video?: boolean }[] = [];
    for (let i = messages.length - 1; i >= 0 && out.length < GRID_LIMIT; i--) {
      const m = messages[i];
      if (m.file || m.local) {
        out.push({ id: m.id, m });
        continue;
      }
      if (!m.content.includes("http")) continue;
      for (const seg of parseContent(m.content)) {
        if (seg.type === "image") out.push({ id: m.id, m, url: seg.url });
        else if (seg.type === "video") out.push({ id: m.id, m, url: seg.url, video: true });
      }
    }
    return out.slice(0, GRID_LIMIT);
  }, [messages]);
  if (items.length === 0)
    return (
      <Txt tone="sub" className="px-[12px] py-[16px] text-center text-[13px]">
        {t("この会話には、まだ写真・動画がありません")}
      </Txt>
    );
  const size = 96;
  return (
    <ScrollView style={{ maxHeight: 420 }} bounces={false}>
      <View className="flex-row flex-wrap gap-[6px] px-[6px] pb-[6px]">
        {items.map((it, i) =>
          it.url ? (
            <Pressable
              key={`${it.id}-${i}`}
              accessibilityRole="imagebutton"
              accessibilityLabel={it.video ? t("動画。押すとその場所へ") : t("写真。押すとその場所へ")}
              onPress={() => onPick(it.id)}
              className="items-center justify-center overflow-hidden rounded-[10px] bg-chip"
              style={{ width: size, height: size }}
            >
              {it.video ? <Icon name="play" size={22} tone="accent" /> : <Image source={it.url} style={{ width: "100%", height: "100%" }} contentFit="cover" />}
            </Pressable>
          ) : (
            <DmMedia key={`${it.id}-${i}`} file={it.m.file} local={it.m.local} size={size} onPress={() => onPick(it.id)} />
          ),
        )}
      </View>
    </ScrollView>
  );
}

/** グループの名前を変える（次に送るメッセージから参加者に伝わる） */

/** 画面ごとの見た目（設定 → 色と投稿の見た目 → 画面ごと）。「シンプル」なら着せ替えの飾りを付けない */
export default function DmChatScreen() {
  return (
    <SkinArea area="dm">
      <DmChatScreenInner />
    </SkinArea>
  );
}
