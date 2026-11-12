import { NDKKind, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import {
  useFollows,
  useNDKSessionSigners,
  useProfileValue,
  useUserProfilesStore,
} from "@nostr-dev-kit/react";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Kick, useRiseCount } from "@/components/Flair";
import { Enter, MOTION, RowPress, Squish } from "@/components/motion";
import { DashedLine } from "@/components/DashedLine";
import { DeliveryView } from "@/components/Delivery";
import { Icon, type IconName } from "@/components/icons/Icon";
import { QuoteCard } from "@/components/note/NoteContent";
import { NoteBody } from "@/components/note/NoteRow";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import {
  chooseSendTime,
  formatSendTime,
  untilText,
} from "@/components/SendTimePicker";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useScreenWebKeys } from "@/hooks/useWebKeys";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import {
  draftVisibleTo,
  getDraft,
  newDraftId,
  removeDraft,
  saveDraft,
  useDrafts,
} from "@/lib/drafts";
import { goBack } from "@/lib/nav";
import { sendInBackground } from "@/components/compose/undoSend";
import { noteComposeTime } from "@/nostr/publishTimes";
import { warmRemoteSigners } from "@/nostr/nip46";
import { checkRelaysBeforeSending } from "@/nostr/relayHealth";
import { ToneChip } from "@/components/compose/ToneChip";
// Zap を分ける（NIP-57 付録 G。Amethyst・お金）
import { useZapSplit, ZapSplitChip, ZapSplitPanel } from "@/components/compose/ZapSplit";
import { useHomeDigest } from "@/components/home/homeDigest";
import { hashtagCandidates, hashtagQuery, rememberHashtags, tagsInEvents, useUsedHashtags } from "@/lib/hashtagHistory";
import { usePrefs } from "@/lib/prefs";
import { imetaTag, pickMedia, type UploadedMedia } from "@/lib/upload";
import { numberThread, splitThread, THREAD_CHUNK } from "@/lib/thread";
import { CharRing } from "@/components/compose/CharRing";
import {
  deleteNote,
  publishNote,
  signNote,
  type Delivery,
} from "@/nostr/actions";
import { communityTags, useCommunity } from "@/nostr/community";
import { POLL_KIND, pollTags } from "@/nostr/polls";
import { scheduleNotes, useSchedule } from "@/nostr/schedule";
import { ndk } from "@/nostr/ndk";
import { SIGNER_LABEL, useAccount, useAccounts } from "@/nostr/account";
import {
  usePreloadProfiles,
  type DirectoryEntry,
} from "@/nostr/directory";
import { useNote } from "@/nostr/eventCache";
import { useFollowedTags, useMyLists } from "@/nostr/lists";
import { AttachmentStrip, useAttachments, useWebFileDrop } from "@/components/compose/Attachments";
import { Handle } from "@/components/Handle";
import { ensureStampUrl, STAMPS } from "@/nostr/stamps";
import { useTheme } from "@/theme/ThemeProvider";
import { OogiriPanel, VersePanel, VerticalPanel } from "@/components/compose/VersePanel";
import { VERTICAL_TAG, verseTags } from "@/lib/verse";
import { odaiTags } from "@/nostr/oogiri";
import { RewriteModeChoice } from "@/components/compose/RewriteMode";
import { usePostOptions } from "@/lib/postOptions";
import { canEditAsModification, publishEdit } from "@/nostr/edits";
import { useDraftSyncWhileComposing } from "@/nostr/draftSync";
// Amethyst・動画と写真：お絵かき・写真として出す（NIP-68）
import { DrawPad } from "@/components/draw/DrawPad";
import { canPostAsPicture, PICTURE_KIND, pictureTags } from "@/nostr/mediaPosts";
// Amethyst・細かい動き（書く）：返信の「通知が届く人」・@ の候補の並び・秘密鍵を書いたまま送らない・文字の大きさ・リンクのプレビュー
import { ReplyAudienceRow } from "@/components/compose/ReplyAudience";
import { rankedMentions, recentPeople } from "@/components/compose/mentionRank";
import { ComposeLinkPreview, duplicatePollOptions } from "@/components/compose/ComposeExtras";
import { rememberMentioned } from "@/lib/mentionHistory";
import { stopIfSecret } from "@/lib/secretGuard";
import { useTextScale } from "@/lib/uxPrefs";

/** 消えるまでの時間（NIP-40） */
const EXPIRE_CHOICES: { label: string; sec: number }[] = [
  { label: "1 時間", sec: 3600 },
  { label: "24 時間", sec: 86400 },
  { label: "7 日", sec: 7 * 86400 },
];

/** 投票の締め切り */
const POLL_ENDS: { label: string; sec: number | null }[] = [
  { label: "1 日", sec: 86400 },
  { label: "3 日", sec: 3 * 86400 },
  { label: "7 日", sec: 7 * 86400 },
  { label: "なし", sec: null },
];

/**
 * 入力の前後を比べて、変わったところの直後（＝カーソルの位置）を求める。
 * onSelectionChange は入力より遅れて届くことがあるので、こちらを基準にする
 */
function cursorAfterEdit(prev: string, next: string): number {
  const max = Math.min(prev.length, next.length);
  let head = 0;
  while (head < max && prev[head] === next[head]) head++;
  let tail = 0;
  while (
    tail < max - head &&
    prev[prev.length - 1 - tail] === next[next.length - 1 - tail]
  )
    tail++;
  return next.length - tail;
}

/** カーソルの直前が「@名前」のときは、その名前（候補を出す） */
function mentionQuery(text: string, cursor: number): string | null {
  const m = text.slice(0, cursor).match(/(^|\s)@([^\s@]{0,30})$/);
  return m ? m[2] : null;
}

/** 投稿作成の下の丸いボタン（写真・メンション）。長押しで名前を出す */
function ToolButton({ icon, label, active, onPress }: { icon: IconName; label: string; active?: boolean; onPress: () => void }) {
  // 押すとぎゅっと沈み、離すとばねで戻る（motion.tsx の Squish。押せる範囲は沈まない）
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      hitSlop={6}
      onPress={onPress}
      onLongPress={() => toast(label)}
      to={MOTION.pressIcon}
    >
      <View className={`h-[38px] w-[38px] items-center justify-center rounded-full ${active ? "bg-accent" : "bg-chip"}`}>
        <Icon name={icon} size={19} tone={active ? "panel" : "accent"} />
      </View>
    </Squish>
  );
}

/** 投稿の設定の札（予約・消える・閲覧注意・投票・ライブ配信）。名前つきで、決めたものは中身を出して色を付ける */
function OptionChip({ icon, label, text, active, onPress }: { icon: IconName; label: string; text: string; active: boolean; onPress: () => void }) {
  // 決めた（予約の時刻を選んだ・閲覧注意にした）瞬間に、札がぷにっと弾む
  const turnedOn = useRiseCount(active);
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={active ? text : undefined}
      accessibilityState={{ selected: active }}
      onPress={onPress}
    >
      <Kick fire={turnedOn} kind="nudge">
        <View className={`h-[32px] flex-row items-center gap-[5px] rounded-full border px-[11px] ${active ? "border-accent bg-soft" : "border-line bg-panel"}`}>
          <Icon name={icon} size={14} tone={active ? "accent" : "sub"} />
          <Txt tone={active ? "accent" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
            {text}
          </Txt>
          {active ? <Icon name="chevron-down" size={12} tone="accent" /> : null}
        </View>
      </Kick>
    </Squish>
  );
}

function Suggestion({
  entry,
  onPick,
}: {
  entry: DirectoryEntry;
  onPick: (e: DirectoryEntry) => void;
}) {
  // 一覧の行の押し心地（押すとふわっと塗られる。motion.tsx の RowPress）
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={`${entry.name} をメンション`}
      onPress={() => onPick(entry)}
      className="flex-row items-center gap-[8px] px-[12px] py-[8px]"
    >
      <Avatar pubkey={entry.pubkey} size={24} />
      <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
        {entry.name}
      </Txt>
      {entry.nip05 ? <Handle pubkey={entry.pubkey} nip05={entry.nip05} /> : null}
    </RowPress>
  );
}

/** 「#」の候補（押すとそのタグを入れる） */
function TagSuggestions({ tags, onPick }: { tags: string[]; onPick: (tag: string) => void }) {
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      scrollsToTop={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}
    >
      {tags.map((t) => (
        <Squish key={t} accessibilityRole="button" accessibilityLabel={`#${t} を入れる`} onPress={() => onPick(t)}>
          <View className="rounded-full bg-chip px-[12px] py-[6px]">
            <Txt tone="accent" className="text-[14px] font-bold">
              #{t}
            </Txt>
          </View>
        </Squish>
      ))}
    </ScrollView>
  );
}

/**
 * 投稿作成（新規・返信・引用）。@ に続けて名前を打つとフォロー中の人を候補に出す。
 * 書きかけの文は端末に保存しておき、閉じても次に開いたときに戻る
 */
/** 連投で、このタグをこの投稿に付けるか（絵文字・画像はその本文にあるときだけ。閲覧注意などは全部に） */
function tagBelongs(tag: string[], part: string): boolean {
  if (tag[0] === "emoji") return part.includes(`:${tag[1]}:`);
  if (tag[0] === "imeta") {
    const url = tag.find((v) => v.startsWith("url "))?.slice(4);
    return !url || part.includes(url);
  }
  return true;
}

/** 名簿（NDK のプロフィールの置き場）が変わった回数。on のあいだだけ数え、ms に 1 回までしか描き直さない */
function useProfileTick(on: boolean, ms = 300): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useUserProfilesStore.subscribe((state, prev) => {
      if (state.profiles === prev.profiles || timer) return;
      timer = setTimeout(() => {
        timer = null;
        setTick((t) => t + 1);
      }, ms);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [on, ms]);
  return tick;
}

/** 「@」「#」を打っていないときに渡す、いつも同じ空のもの（描き直しを呼ばない） */
const NO_FOLLOWS: string[] = [];
const NO_EVENTS: never[] = [];

export default function ComposeScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{
    reply?: string;
    quote?: string;
    text?: string;
    community?: string;
    draft?: string;
    rewrite?: string;
    oogiri?: string;
  }>();
  const me = useAccount((s) => s.pubkey);
  // 署名できるアカウントがいくつかあれば、切り替えずにほかのアカウントで投稿できる
  const signingAccounts = useAccounts().filter((a) => a.mode !== "readonly");
  const signers = useNDKSessionSigners();
  // 下書きから開いたときは、その下書きを書いたアカウントで続ける（ほかのアカウントで書いていた下書き。下書きはアカウントごと）
  const [asPubkey, setAsPubkey] = useState(() => {
    if (!params.draft || getDraft(params.draft, me)) return me;
    const owner = useDrafts.getState().drafts.find((d) => d.id === params.draft && !!d.owner && signingAccounts.some((a) => a.pubkey === d.owner))?.owner;
    return owner ?? me;
  });
  const author =
    signingAccounts.find((a) => a.pubkey === asPubkey) ??
    signingAccounts.find((a) => a.pubkey === me);
  const authorPubkey = author?.pubkey ?? me;
  const myProfile = useProfileValue(authorPubkey ?? undefined);
  const mode = author?.mode ?? "readonly";
  const other = !!authorPubkey && authorPubkey !== me;
  // この投稿への Zap を分ける人（components/compose/ZapSplit.tsx）
  const zapSplit = useZapSplit();
  const replyTo = useNote(params.reply);
  // 開いたときにもう読めていた返信先か（あとから届いたものだけ、ふわっと出す）
  const [replyAtOpen] = useState(() => !!replyTo);
  const quoted = useNote(params.quote);
  const isReply = !!params.reply;
  const isQuote = !!params.quote;
  // 書き直す（自分の投稿を消して、新しく上げ直す。Nostr には編集の仕組みがないため）
  const rewriteOf = useNote(params.rewrite);
  const isRewrite = !!params.rewrite;
  // 書き直しの出し方：編集として出す（kind 1010。いいね・返信が残る）／消して出し直す（設定 → 投稿 の初めの値）
  const [editMode, setEditMode] = useState(() => usePostOptions.getState().editMode);
  // 下書きをほかの端末とそろえる（NIP-37）：画面を閉じたら、変えた下書きをまとめて送る
  useDraftSyncWhileComposing();
  // コミュニティ（NIP-72）に投稿する
  const community = useCommunity(params.community);
  const isCommunity = !!params.community;
  // 下書き：返信・引用は相手の投稿ごとに 1 つ、新しい投稿は書くたびに 1 つ（「下書き」から開き直せる）
  const [key] = useState(() =>
    params.draft
      ? params.draft
      : isReply
        ? `reply:${params.reply}`
        : isQuote
          ? `quote:${params.quote}`
          : isRewrite
            ? `rewrite:${params.rewrite}`
            : newDraftId(),
  );
  const [draft] = useState(
    () => getDraft(key, authorPubkey) ?? { text: "", mentions: [] as [string, string][], media: undefined },
  );
  const draftCount = useDrafts(
    (s) => s.drafts.filter((d) => !d.reply && !d.quote && d.id !== key && draftVisibleTo(d, authorPubkey)).length,
  );
  // 予約した投稿・DM の数（一覧はここから開く。メニューには置いていない）
  const scheduledCount = useSchedule((s) => s.items.filter((i) => i.owner === me).length);
  // 本文がリンク（satsosnostr:// や /compose?text=）から入ったときは、そのことを出す（知らずに送らないように）
  const [fromLink] = useState(
    () => typeof params.text === "string" && params.text.length > 0,
  );
  // リンクに text が 2 つ書かれていると配列で届く。文字列でなければ使わない（そのまま入れると、描くときに落ちる）
  const [text, setText] = useState(() => (typeof params.text === "string" ? params.text : draft.text));
  // 書き直すときは、元の投稿の本文を入れる（読み込めたら 1 回だけ）
  const [rewriteLoaded, setRewriteLoaded] = useState(false);
  if (isRewrite && rewriteOf && !rewriteLoaded) {
    setRewriteLoaded(true);
    if (!text) setText(rewriteOf.content);
  }
  // 予約送信の時刻、消えるまでの時間、投票
  const [sendAt, setSendAt] = useState<number | null>(null);
  const [expireSec, setExpireSec] = useState<number | null>(null);
  const [pollOn, setPollOn] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollMultiple, setPollMultiple] = useState(false);
  const [pollEnds, setPollEnds] = useState<number | null>(86400);
  // 投票の選択肢の欄（Enter・次へ で次の欄へ移る。最後の欄なら 1 つ足して移る）
  const pollInputs = useRef<(TextInput | null)[]>([]);
  // 選択肢を足したあと、描き終わってから移る欄
  const focusPollAfterAdd = useRef<number | null>(null);
  useEffect(() => {
    const at = focusPollAfterAdd.current;
    if (at === null) return;
    focusPollAfterAdd.current = null;
    pollInputs.current[at]?.focus();
  }, [pollOptions.length]);
  // 川柳・俳句（5・7・5 を数える）、大喜利のお題、縦書き
  const [verseOn, setVerseOn] = useState(false);
  const [oogiriOn, setOogiriOn] = useState(() => params.oogiri === "1");
  const [verticalOn, setVerticalOn] = useState(false);
  const [cursor, setCursor] = useState(text.length);
  // 候補を入れた直後だけカーソルの位置を指定する（常に指定すると iOS で入力中にカーソルがちらつく）
  const [forcedSelection, setForcedSelection] = useState<
    { start: number; end: number } | undefined
  >();
  const [busy, setBusy] = useState(false);
  // 返信の「通知が届く人」で外した人（p タグを付けない。返信先の作者は外せない。components/compose/ReplyAudience.tsx）
  const [skipP, setSkipP] = useState<Set<string>>(() => new Set());
  // 送っている間の、リレーごとの届き具合
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [deliveryDone, setDeliveryDone] = useState(false);
  // 絵文字の一覧を開いているか、閲覧注意（NIP-36）を付けるか（付けるときは理由。空でもよい）
  const [warning, setWarning] = useState<string | null>(null);
  const customEmojis = useMyLists((st) => st.emojis);
  // 添付（写真・動画）。選んだらすぐ手元の絵を出し、裏で置く。本文には URL を入れない
  const mediaServer = usePrefs((st) => st.mediaServer);
  // 置くときの認可（Blossom の kind 24242）には、投稿するアカウントで署名する（サーバーに、だれが置いたかが残るため）
  const att = useAttachments(mediaServer, draft.media ?? [], () => (other ? signers.get(authorPubkey!) : ndk.signer));
  const uploading = att.uploading;
  const media = att.done;
  const dropping = useWebFileDrop(att.add);
  // お絵かき（components/draw）と、写真として出す（NIP-68 kind 20。添付が画像だけのとき）
  const [drawing, setDrawing] = useState(false);
  const [pictureOn, setPictureOn] = useState(false);
  // 候補から選んだメンション（「@名前」→ 公開鍵）。送るときに nostr:npub… に置き換える
  const mentions = useRef(
    new Map<string, string>(params.text ? [] : draft.mentions),
  );
  // 送信が済んだら書きかけを保存し直さない
  const sent = useRef(false);
  const latest = useRef(text);
  const input = useRef<TextInput>(null);
  // この画面がまだあるか。送っているあいだに閉じた（戻るボタン）なら、送り終わっても前の画面まで戻さない
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    // 押す前に、リレーと署名アプリとのつながりを確かめておく（黙って切れていたら、打っているあいだにつなぎ直す）
    checkRelaysBeforeSending();
    warmRemoteSigners();
    return () => {
      alive.current = false;
    };
  }, []);
  const leave = () => {
    if (alive.current) goBack();
  };

  const follows = useFollows();
  const query = mentionQuery(text, cursor);
  // フォローの人のプロフィールは「@」を打ちはじめてから読む（候補に名前を出すため）。前は開いただけで全員（数百人）を読み、
  // 1 人ずつ署名を確かめていたので、iPhone では投稿画面を開いてから数秒、押しても反応が遅れていた
  usePreloadProfiles(query !== null ? follows : NO_FOLLOWS);
  // 名簿に名前が届いたら @ の候補を出し直す。@ を打っているあいだだけ、0.3 秒に 1 回まで
  // （前は名前が届くたび（0.15 秒ごと）に、@ を打っていなくても投稿画面ごと描き直していた）
  const profileTick = useProfileTick(query !== null);
  // 「#」に続けて打つと、使ったタグ・フォローしているタグ・ホームで見かけるタグを候補に出す
  const tagQuery = query === null ? hashtagQuery(text, cursor) : null;
  const usedTags = useUsedHashtags((s) => s.tags);
  const followedTags = useFollowedTags();
  const tagging = tagQuery !== null;
  // ホームで見かけるタグは「#」を打っているあいだだけ見る（前はホームに新着が届くたびに、投稿画面ごと描き直していた）
  const digest = useHomeDigest((s) => (tagging ? s.events : NO_EVENTS));
  const seenTags = useMemo(() => (tagging ? tagsInEvents(digest) : []), [tagging, digest]);
  const tagSuggestions = useMemo(
    () => (tagQuery === null ? [] : hashtagCandidates(tagQuery, [usedTags, followedTags, seenTags])),
    [tagQuery, usedTags, followedTags, seenTags],
  );
  // @ の候補は、返信しているスレッドの人 → 最近やりとりした人 → フォローしている人 の順（components/compose/mentionRank.ts）
  const threadPeople = useMemo(() => {
    const parent = replyTo ?? quoted;
    if (!parent) return [];
    const people = [parent.pubkey, ...parent.tags.filter((t) => t[0] === "p" && /^[0-9a-f]{64}$/.test(t[1] ?? "")).map((t) => t[1])];
    return [...new Set(people)].filter((p) => p !== me).slice(0, 50);
  }, [replyTo, quoted, me]);
  usePreloadProfiles(threadPeople);
  const [recent] = useState(() => recentPeople(me));
  usePreloadProfiles(recent);
  const suggestions = useMemo(
    () => (query === null ? [] : rankedMentions(query, [threadPeople, recent], follows, 6)),
    // 名簿が増えたら候補を出し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profileTick, threadPeople, recent],
  );

  // 書きかけを保存（空になったら消す）。メンションの対応も一緒に残す
  const draftMeta = useMemo(
    () => ({
      reply: params.reply,
      quote: params.quote,
      community: params.community,
    }),
    [params.reply, params.quote, params.community],
  );
  const latestMedia = useRef(media);
  // 下書きは投稿するアカウントのもの（アカウントを変えたら、変えた先のアカウントの下書きにする）
  const draftOwner = authorPubkey ?? undefined;
  const latestOwner = useRef(draftOwner);
  useEffect(() => {
    latestMedia.current = media;
    latestOwner.current = draftOwner;
  });
  useEffect(() => {
    latest.current = text;
    const id = setTimeout(() => {
      if (!sent.current)
        saveDraft({
          id: key,
          owner: draftOwner,
          text,
          mentions: [...mentions.current],
          media: latestMedia.current,
          ...draftMeta,
        });
    }, 400);
    return () => clearTimeout(id);
  }, [text, key, draftMeta, media.length, draftOwner]);
  // 閉じたときは待たずにすぐ保存する（閉じる直前に打った文も残す）
  useEffect(() => {
    const draftMentions = mentions.current;
    return () => {
      if (!sent.current)
        saveDraft({
          id: key,
          owner: latestOwner.current,
          text: latest.current,
          mentions: [...draftMentions],
          media: latestMedia.current,
          ...draftMeta,
        });
    };
  }, [key, draftMeta]);

  const pickTag = (tag: string) => {
    const before = text.slice(0, cursor).replace(/#[^\s#]{0,40}$/u, "");
    const add = `#${tag} `;
    const next = `${before}${add}${text.slice(cursor)}`;
    const at = before.length + add.length;
    setText(next);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    feedback.tap();
    input.current?.focus();
  };

  const pick = (entry: DirectoryEntry) => {
    const before = text.slice(0, cursor).replace(/@([^\s@]{0,30})$/, "");
    // 同じ名前の別の人をすでに入れていたら、印を変えて区別する（@mika と @mika_2）
    const baseLabel = `@${entry.name.replace(/\s+/g, "_")}`;
    let label = baseLabel;
    for (
      let i = 2;
      mentions.current.has(label) &&
      mentions.current.get(label) !== entry.pubkey;
      i++
    )
      label = `${baseLabel}_${i}`;
    mentions.current.set(label, entry.pubkey);
    // 次からは @ の候補で先に出す（最近やりとりした人）
    rememberMentioned(me, [entry.pubkey]);
    const next = `${before}${label} ${text.slice(cursor)}`;
    const at = before.length + label.length + 1;
    setText(next);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    feedback.tap();
    input.current?.focus();
  };

  const insertAt = () => {
    const pre = text.slice(0, cursor);
    const add = pre === "" || /\s$/.test(pre) ? "@" : " @";
    const at = cursor + add.length;
    setText(`${pre}${add}${text.slice(cursor)}`);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    input.current?.focus();
  };

  /** 写真ライブラリから選ぶ（選んだらすぐ下に並び、裏で Blossom サーバーへ置く） */
  const attach = async () => {
    try {
      att.add(await pickMedia());
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const body = () => {
    let out = text;
    // 長い名前から置き換える（「@mika」が「@mika_dev」の一部を置き換えないように）
    const labels = [...mentions.current.keys()].sort(
      (a, b) => b.length - a.length,
    );
    // 行頭か空白のあとにある印だけを置き換える（foo@mika.com のような文の一部は触らない）
    const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const label of labels)
      out = out.replace(
        new RegExp(`(^|\\s)${escape(label)}(?![\\w])`, "g"),
        (_m, pre: string) =>
          `${pre}nostr:${nip19.npubEncode(mentions.current.get(label)!)}`,
      );
    // nevent に作者を入れておくと、NDK が引用元の人の p タグも付ける（note1… だと付かず、相手に通知が届かない）
    if (quoted)
      out = `${out.trim()}\n\nnostr:${nip19.neventEncode({ id: quoted.id, author: quoted.pubkey, relays: quoted.relay ? [quoted.relay.url] : [] })}`;
    return out;
  };

  const pollLabels = pollOptions.map((o) => o.trim()).filter(Boolean);
  // 同じ文の選択肢（大文字・小文字・空白のちがいは同じとみる）。あると送れない（どちらに入れたのかわからなくなる）
  const pollDupes = useMemo(() => duplicatePollOptions(pollOptions), [pollOptions]);
  const pollReady = !pollOn || (pollLabels.length >= 2 && pollDupes.size === 0);

  const submit = async () => {
    const pressedAt = Date.now();
    if (busy || (!text.trim() && !isQuote && media.length + uploading === 0)) return;
    if (
      (isReply && !replyTo) ||
      (isQuote && !quoted) ||
      (isCommunity && !community)
    )
      return;
    if (!pollReady) {
      toast(pollDupes.size > 0 ? "同じ選択肢が 2 つあります。どちらかを変えてください" : "投票の選択肢を 2 つ以上入れてください", "error");
      return;
    }
    // 秘密鍵（nsec1…・ncryptsec1…）が入っていたら送らずに、わけを出す（打った文は残す。lib/secretGuard.ts）
    // 画像の説明（ALT）も見る（imeta タグに入って公開される）
    if (stopIfSecret(text, warning, ...(pollOn ? pollOptions : []), ...att.items.map((a) => a.alt))) return;
    // 書き手と署名者は押したときに決める（連投・予約の途中でアカウントを切り替えても、残りを別のアカウントで出さない）
    const signer = other ? signers.get(authorPubkey!) : ndk.signer;
    const author = authorPubkey ?? undefined;
    // 選んだアカウントの署名者がない（ログアウトした）ときは、使用中のアカウントで代わりに署名・アップロードしない
    if (other && !signer) {
      feedback.error();
      toast("このアカウントでは署名できません。投稿するアカウントを選び直してください", "error");
      return;
    }
    // 返信した相手は、次から @ の候補で先に出す
    if (replyTo) rememberMentioned(authorPubkey, [replyTo.pubkey]);
    setBusy(true);
    // 押した瞬間に「送った」の手ごたえと音。届いたら「届いた」の手ごたえ（feedback.sent）、届かなければ「ブブッ」
    feedback.send();
    try {
      const textBody = body();
      // 写真として出す：本文は説明だけ（写真の URL は入れない）。写真は imeta で付ける
      const asPicture = pictureOn && canPicture && !pollOn && !community;
      const kind = pollOn
        ? POLL_KIND
        : community
          ? NDKKind.GenericReply
          : asPicture
            ? PICTURE_KIND
            : NDKKind.Text;
      // 連投：分けた投稿を、ひとつ前の投稿への返信としてつなげて上げる（投票・コミュニティは分けない）
      const threadParts = threaded && !pollOn && !community && !asPicture ? numberThread(splitThread(textBody)) : null;
      const as = other ? `${displayName(myProfile, authorPubkey!)} として` : "";
      // 本文とタグを組み立てる。写真の URL・imeta が要るので、写真が置き終わってから呼ぶ（投稿画面を閉じたあとのこともある）
      const build = async (media: UploadedMedia[]) => {
        // 添付の URL は本文の最後に足す（連投では 1 つ目に）
        const urls = media.map((m) => m.url).join("\n");
        const withMedia = (t: string) => (urls ? `${t.trimEnd()}${t.trim() ? "\n" : ""}${urls}` : t);
        const content = asPicture ? textBody : withMedia(textBody);
        const tags: string[][] = [];
        // 本文に入っているカスタム絵文字（:shortcode:）の画像を NIP-30 のタグで添える
        // のろしスタンプは、本文に入っていれば画像の置き場所を用意して添える
        const emojiDone = new Set<string>();
        for (const st of STAMPS) {
          if (!content.includes(`:${st.shortcode}:`)) continue;
          tags.push(["emoji", st.shortcode, await ensureStampUrl(st, signer)]);
          emojiDone.add(st.shortcode);
        }
        for (const e of customEmojis) {
          if (!content.includes(`:${e.shortcode}:`) || emojiDone.has(e.shortcode))
            continue;
          tags.push(["emoji", e.shortcode, e.url]);
          emojiDone.add(e.shortcode);
        }
        for (const m of media)
          if (asPicture || content.includes(m.url)) tags.push(imetaTag(m));
        if (asPicture) tags.push(...pictureTags(media, textBody));
        if (warning !== null)
          tags.push(
            warning.trim()
              ? ["content-warning", warning.trim()]
              : ["content-warning"],
          );
        // 消える投稿（NIP-40）：送る時刻から数える
        const base = sendAt ?? Math.floor(Date.now() / 1000);
        if (expireSec) tags.push(["expiration", String(base + expireSec)]);
        // 投票（NIP-88）：答えを集めるリレーも書いておく
        if (pollOn)
          tags.push(
            ...pollTags(
              pollLabels,
              pollMultiple,
              pollEnds ? base + pollEnds : undefined,
              (ndk.explicitRelayUrls ?? []).slice(0, 3),
            ),
          );
        if (community) tags.push(...communityTags(community));
        // 川柳・俳句・大喜利のお題・縦書きの印（投票には付けない）
        if (!pollOn) {
          if (verseOn) tags.push(...verseTags(content));
          if (oogiriOn && !isReply && !isQuote && !isCommunity && !isRewrite) tags.push(...odaiTags());
          if (verticalOn) tags.push([VERTICAL_TAG, "1"]);
        }
        // Zap を分ける（["zap", 公開鍵, リレー, 重み]）
        tags.push(...zapSplit.tags());
        const parts = threadParts ? threadParts.map((p, i) => (i === 0 ? withMedia(p) : p)) : [content];
        return { content, tags, parts };
      };

      // 使ったタグは、次から「#」の候補に出す
      rememberHashtags(textBody);

      // 1 つだけの投稿は、押したらすぐ投稿画面を閉じて、裏で送る（写真が置き終わるのを待つ・署名する・上げる）。
      // リモート署名では署名アプリの返事を、写真では置き終わるのを待つあいだ、前は投稿画面が閉じなかった
      if (!sendAt && !rewriteOf && (!threadParts || threadParts.length === 1)) {
        const draftBase = { id: key, owner: author, text, mentions: [...mentions.current], ...draftMeta };
        // 上がるまでは下書きを残す（取り消したら・失敗したら、そこから開き直せる）
        saveDraft({ ...draftBase, media });
        sent.current = true;
        const what = pollOn ? "投票" : isReply ? "返信" : "のろし";
        let leaveMs = 0;
        sendInBackground({
          media: att.slots(),
          sign: async (list) => {
            const b = await build(list);
            return signNote(b.content, replyTo ?? undefined, b.tags, signer, undefined, kind, { skipP, author });
          },
          undo: usePrefs.getState().undoSend,
          pressedAt,
          replyTo: replyTo ?? undefined,
          waiting: `${as}${what}を上げます…`,
          done: pollOn ? `${as}投票を上げました` : isReply ? `${as}返信しました` : `${as}のろしを上げました`,
          draft: { key, owner: author, save: (list) => saveDraft({ ...draftBase, media: list }) },
          reopen: { draft: key, ...draftMeta },
          onSigned: () => noteComposeTime({ at: pressedAt, signedMs: Date.now() - pressedAt, leaveMs }),
        });
        leaveMs = Date.now() - pressedAt;
        leave();
        return;
      }

      // 予約・連投・書き直しは、置いている途中の写真が終わるのを待ってから組み立てる
      const { content, tags, parts } = await build(uploading > 0 ? await att.settle() : media);
      if (sendAt) {
        // 予約送信：いま署名だけして、この端末に置いておく（時刻は送る時刻。連投は 1 秒ずつずらして順番を保つ）
        const events: NDKEvent[] = [];
        let prev: NDKEvent | undefined = replyTo ?? undefined;
        for (const [i, part] of parts.entries()) {
          const own =
            parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
          prev = await signNote(part, prev, own, signer, sendAt + i, kind, { skipP, author });
          events.push(prev);
        }
        scheduleNotes(authorPubkey!, events, sendAt, content);
        sent.current = true;
        removeDraft(key, author);
        feedback.sent();
        toast(`${as}${formatSendTime(sendAt)} に上げます`);
        leave();
        return;
      }

      // 書き直しを「編集として出す」（kind 1010）：元の投稿を残したまま中身を差し替える（いいね・返信・リポストが残る）
      if (rewriteOf && editMode === "edit" && canEditAsModification(rewriteOf)) {
        setDelivery({ targets: [], ok: [], failed: [] });
        setDeliveryDone(false);
        await publishEdit(rewriteOf, content, tags, setDelivery);
        sent.current = true;
        removeDraft(key, author);
        setDeliveryDone(true);
        feedback.sent();
        await new Promise((r) => setTimeout(r, 550));
        toast("編集しました");
        leave();
        return;
      }


      setDelivery({ targets: [], ok: [], failed: [] });
      setDeliveryDone(false);
      let prev = replyTo ?? undefined;
      for (const part of parts) {
        // 絵文字・画像のタグは、その投稿の本文に入っているものだけを付ける
        const own =
          parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
        prev = await publishNote(part, prev, own, setDelivery, signer, kind, { skipP, author });
      }
      sent.current = true;
      removeDraft(key, author);
      setDeliveryDone(true);
      feedback.sent();
      // 書き直し：新しい投稿が上がったら、元の投稿を消す
      if (rewriteOf)
        await deleteNote(rewriteOf).catch(() =>
          toast(
            "元の投稿を消せませんでした。メニューから消してください",
            "error",
          ),
        );
      // 1 つ目のリレーに届いた時点で返ってくる。丘に火が灯ったところを少しだけ見せてから閉じる（残りは裏で送り続ける）
      await new Promise((r) => setTimeout(r, 550));
      toast(
        parts.length > 1
          ? `${as}${parts.length} つ連投しました`
          : rewriteOf
            ? "書き直しました"
            : pollOn
              ? `${as}投票を上げました`
              : isReply
                ? `${as}返信しました`
                : `${as}のろしを上げました`,
      );
      leave();
    } catch (e) {
      setDeliveryDone(true);
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      // 署名の前に失敗した（送り先が決まっていない）ときは、丘を出さずにすぐ戻す
      setDelivery((d) => (d && d.targets.length > 0 ? d : null));
      setTimeout(() => setDelivery(null), 2500);
    } finally {
      setBusy(false);
    }
  };

  const chooseExpire = () =>
    openSheet({
      title: "消える投稿",
      header: (
        <Txt
          tone="sub"
          className="px-[12px] pb-[6px] text-[12.5px] leading-[19px]"
        >
          選んだ時間がたつと、対応しているリレーとクライアントから消えます（NIP-40）。すべてのリレーで消えるとは限りません
        </Txt>
      ),
      items: [
        ...EXPIRE_CHOICES.map((c) => ({
          label: `${c.label}で消える`,
          icon: "hourglass" as const,
          tone: expireSec === c.sec ? ("accent" as const) : undefined,
          onPress: () => setExpireSec(c.sec),
        })),
        ...(expireSec
          ? [
              {
                label: "消えないようにする",
                icon: "close" as const,
                onPress: () => setExpireSec(null),
              },
            ]
          : []),
      ],
    });

  const chooseAuthor = () => {
    // 写真・動画は、選んだときのアカウントでサーバーに置いてある（サーバーに、だれが置いたかが残る）。
    // 付けたままアカウントを変えると、2 つのアカウントのつながりが知られるので、外してから変えてもらう
    if (att.items.length > 0) {
      feedback.error();
      toast("写真・動画を付けているあいだは、投稿するアカウントを変えられません。外してから変えてください", "error");
      return;
    }
    openSheet({
      title: "投稿するアカウント",
      items: signingAccounts.map((a) => ({
        label: displayName(useUserProfilesStore.getState().profiles.get(a.pubkey), a.pubkey),
        icon:
          a.pubkey === authorPubkey ? ("check" as const) : ("user" as const),
        tone: a.pubkey === authorPubkey ? ("accent" as const) : undefined,
        hint: `${SIGNER_LABEL[a.mode]}${a.pubkey === me ? "・使用中" : ""}`,
        onPress: () => {
          if (a.pubkey === authorPubkey) return;
          // 下書きは変えた先のアカウントのものにする（前のアカウントの分は消し、保存し直す）
          removeDraft(key, authorPubkey);
          setAsPubkey(a.pubkey);
        },
      })),
    });
  };

  // 連投：長い文は、分けてつなげて上げられる
  const [threadOn, setThreadOn] = useState(false);
  const threadCount = useMemo(
    () => ([...text].length > THREAD_CHUNK ? splitThread(text).length : 1),
    [text],
  );
  const threaded = threadOn && threadCount > 1;
  const keyboardInset = useKeyboardInset();
  const textScale = useTextScale();
  const { width: windowWidth } = useWindowDimensions();
  // スマホの幅では、本文を下の道具の段まで広げ、道具と送るボタンはキーボードのすぐ上に置く
  const compactTools = windowWidth < 560;
  // スマホの幅では、投票・閲覧注意の欄も入力欄と同じスクロールの中に置き（キーボードの下に隠れて届かなくならないように）、
  // 開いた欄・打ち始めた欄を見えるところまで動かす。spots は欄の上の位置（選択肢は投票の欄の中の位置）
  const scrollRef = useRef<ScrollView>(null);
  const spots = useMemo(() => {
    const at: Record<string, number> = {};
    return {
      spot: (key: string) => (e: LayoutChangeEvent) => {
        at[key] = e.nativeEvent.layout.y;
      },
      y: (key: string) => at[key],
    };
  }, []);
  const spot = spots.spot;
  const reveal = (key: string, inner?: string) => {
    if (!compactTools) return;
    // 欄が描かれ、キーボードの分だけ画面が縮んでから動かす
    setTimeout(() => {
      const y = spots.y(key);
      if (y === undefined) return;
      scrollRef.current?.scrollTo({ y: Math.max(0, y + (inner ? (spots.y(inner) ?? 0) : 0) - 12), animated: true });
    }, 280);
  };
  const title = isRewrite
    ? "書き直す"
    : isReply
      ? "返信"
      : isQuote
        ? "引用して投稿"
        : community
          ? `${community.name} に投稿`
          : "新しいのろし";
  const chars = [...text].length;
  const cannotPost =
    busy ||
    (!text.trim() && !isQuote && media.length + uploading === 0) ||
    (isReply && !replyTo) ||
    (isQuote && !quoted) ||
    (isCommunity && !community) ||
    !pollReady;
  /** 投稿の設定（予約・消える・閲覧注意・投票・ライブ配信）。名前つきの札で、送るボタンのすぐ上に並べる */
  type OptionId = "schedule" | "expire" | "warning" | "poll" | "live" | "verse" | "oogiri" | "vertical" | "picture";
  type Option = { id: OptionId; icon: IconName; label: string; text: string; active: boolean };
  const plainPost = !isReply && !isQuote && !isCommunity && !isRewrite;
  // 写真として出せるのは、ふつうの投稿で、添付が画像だけのとき（投票・連投・動画は出せない）
  const canPicture = plainPost && canPostAsPicture(att.items);
  const pictureChoosable = canPicture && !pollOn;
  const expireLabel = EXPIRE_CHOICES.find((c) => c.sec === expireSec)?.label;
  const options: Option[] = [
    // 写真として出す（NIP-68）：画像を添付したときだけ（いちばん前に出す）。Olas などで写真として見える
    ...(pictureChoosable ? [{ id: "picture" as const, icon: "image" as const, label: "写真として出す", text: "写真として出す", active: pictureOn }] : []),
    ...(!isRewrite
      ? [{ id: "schedule" as const, icon: "clock" as const, label: "予約して送る", text: sendAt ? `${formatSendTime(sendAt)}（${untilText(sendAt)}）に予約` : "予約", active: !!sendAt }]
      : []),
    { id: "expire", icon: "hourglass", label: "消える投稿にする", text: expireLabel ? `${expireLabel}で消える` : "消える", active: !!expireSec },
    { id: "warning", icon: "eye-off", label: "閲覧注意を付ける", text: "閲覧注意", active: warning !== null },
    ...(plainPost ? [{ id: "poll" as const, icon: "poll" as const, label: "投票を作る", text: "投票", active: pollOn }] : []),
    ...(plainPost ? [{ id: "live" as const, icon: "live" as const, label: "ライブ配信", text: "ライブ配信", active: false }] : []),
    // 川柳・俳句・大喜利のお題・縦書き
    ...(!pollOn ? [{ id: "verse" as const, icon: "pencil" as const, label: "川柳・俳句にする", text: "川柳・俳句", active: verseOn }] : []),
    ...(plainPost && !pollOn ? [{ id: "oogiri" as const, icon: "smile" as const, label: "大喜利のお題にする", text: "大喜利のお題", active: oogiriOn }] : []),
    ...(!pollOn ? [{ id: "vertical" as const, icon: "article" as const, label: "縦書きにする", text: "縦書き", active: verticalOn }] : []),
  ];
  const runOption = (id: OptionId) => {
    switch (id) {
      case "schedule":
        if (!sendAt) return chooseSendTime({}, (at) => setSendAt(at));
        // 予約してあるときは、時刻を変えるか、やめるか
        return openSheet({
          title: `${formatSendTime(sendAt)} に予約しています`,
          items: [
            { label: "時刻を変える", icon: "clock", onPress: () => chooseSendTime({ initial: sendAt }, (at) => setSendAt(at)) },
            { label: "予約をやめる（すぐ送る）", icon: "close", tone: "hot", onPress: () => setSendAt(null) },
          ],
        });
      case "expire":
        return chooseExpire();
      case "warning":
        if (warning === null) reveal("warning");
        return setWarning((w) => (w === null ? "" : null));
      case "poll":
        if (!pollOn) reveal("poll");
        return setPollOn((v) => !v);
      case "live":
        return router.replace("/live-new");
      case "verse":
        feedback.tap();
        if (!verseOn) reveal("verse");
        return setVerseOn((v) => !v);
      case "oogiri":
        feedback.tap();
        return setOogiriOn((v) => !v);
      case "vertical":
        feedback.tap();
        if (!verticalOn) reveal("vertical");
        return setVerticalOn((v) => !v);
      case "picture":
        feedback.tap();
        return setPictureOn((v) => !v);
    }
  };

  // パソコンでは Ctrl + Enter（Mac は ⌘ + Enter）で投稿する
  useScreenWebKeys(
    (e) => {
      if (
        e.key !== "Enter" ||
        !(e.ctrlKey || e.metaKey) ||
        cannotPost ||
        delivery
      )
        return;
      submit();
      return true;
    },
    { whileTyping: true },
  );

  // 下の段（候補・添付・閲覧注意・投票・連投・文字数・設定の札・道具と送るボタン）。
  // スマホの幅では画面の下（キーボードの上）に、広い画面では入力欄のすぐ下に置く（離れた下の端に並べると、何の道具かわかりにくい）
  const suggestionList =
    tagSuggestions.length > 0 ? (
      <View className="border-t border-line">
        <TagSuggestions tags={tagSuggestions} onPick={pickTag} />
      </View>
    ) : suggestions.length > 0 ? (
      <View className="border-t border-line">
        <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 180 }}>
          {suggestions.map((s) => (
            <Suggestion key={s.pubkey} entry={s} onPick={pick} />
          ))}
        </ScrollView>
      </View>
    ) : null;
  // 添付・閲覧注意・投票・連投・文字数。スマホの幅では入力欄と同じスクロールの中に置く
  const extras = (
    <>
          <AttachmentStrip att={att} />
          {/* 本文の最初のリンクのプレビュー（写真・引用・投票のないとき。設定の「リンクのプレビュー」に従う） */}
          {!delivery && !isQuote && !pollOn && att.items.length === 0 ? <ComposeLinkPreview text={text} /> : null}
          {dropping ? (
            <View className="absolute inset-0 items-center justify-center rounded-[20px] bg-soft" style={{ borderWidth: 2, borderStyle: "dashed", borderColor: colors.accent, opacity: 0.95 }} pointerEvents="none">
              <Icon name="image-plus" size={34} tone="accent" />
              <Txt tone="accent" className="pt-[6px] text-[15px] font-bold">
                ここに落とすと添付します
              </Txt>
            </View>
          ) : null}
          {warning !== null ? (
            <View className="gap-[6px] border-t border-line bg-soft p-[12px]" onLayout={spot("warning")}>
              <Txt tone="hot" className="text-[12px]">
                閲覧注意を付けて投稿します（タップするまで本文が隠れます）
              </Txt>
              <TextField
                value={warning}
                onChangeText={setWarning}
                placeholder="理由（なくてもよい）"
                accessibilityLabel="閲覧注意の理由"
                onFocus={() => reveal("warning")}
              />
            </View>
          ) : null}
          {verseOn && !pollOn && !delivery ? (
            <View onLayout={spot("verse")}>
              <VersePanel text={text} />
            </View>
          ) : null}
          {oogiriOn && plainPost && !pollOn && !delivery ? <OogiriPanel /> : null}
          {verticalOn && !verseOn && !pollOn && !delivery ? (
            <View onLayout={spot("vertical")}>
              <VerticalPanel text={text} />
            </View>
          ) : null}
          {pollOn && !delivery ? (
            <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]" onLayout={spot("poll")}>
              <View className="flex-row items-center gap-[6px]">
                <Icon name="poll" size={15} tone="accent" />
                <Txt round className="flex-1 text-[13px]">
                  投票（本文が問いになります）
                </Txt>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="投票をやめる"
                  hitSlop={8}
                  onPress={() => setPollOn(false)}
                >
                  <Icon name="close" size={16} tone="sub" />
                </Pressable>
              </View>
              {pollOptions.map((o, i) => (
                <View key={i} className="flex-row items-center gap-[6px]" onLayout={spot(`poll${i}`)}>
                  <View className="flex-1">
                    <TextField
                      ref={(el) => {
                        pollInputs.current[i] = el;
                      }}
                      onFocus={() => reveal("poll", `poll${i}`)}
                      value={o}
                      onChangeText={(v) =>
                        setPollOptions((list) =>
                          list.map((x, j) => (j === i ? v.slice(0, 80) : x)),
                        )
                      }
                      placeholder={`選択肢 ${i + 1}`}
                      accessibilityLabel={`選択肢 ${i + 1}`}
                      // Enter（キーボードの「次へ」）で次の選択肢へ。最後の欄なら、1 つ足して移る（6 つまで）
                      returnKeyType={i < pollOptions.length - 1 || pollOptions.length < 6 ? "next" : "done"}
                      submitBehavior="submit"
                      onSubmitEditing={() => {
                        if (i < pollOptions.length - 1) return pollInputs.current[i + 1]?.focus();
                        if (pollOptions.length >= 6 || !o.trim()) return pollInputs.current[i]?.blur();
                        focusPollAfterAdd.current = i + 1;
                        setPollOptions((l) => [...l, ""]);
                      }}
                    />
                    {pollDupes.has(i) ? (
                      <Txt tone="hot" className="px-[4px] pt-[2px] text-[11.5px]">
                        同じ選択肢がほかにもあります
                      </Txt>
                    ) : null}
                  </View>
                  {pollOptions.length > 2 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`選択肢 ${i + 1} を消す`}
                      hitSlop={6}
                      onPress={() =>
                        setPollOptions((list) => list.filter((_, j) => j !== i))
                      }
                    >
                      <Icon name="close" size={15} tone="sub" />
                    </Pressable>
                  ) : null}
                </View>
              ))}
              <View className="flex-row flex-wrap items-center gap-[6px]">
                {pollOptions.length < 6 ? (
                  <Button
                    label="選択肢を足す"
                    icon="plus"
                    size="sm"
                    variant="accent"
                    onPress={() => setPollOptions((l) => [...l, ""])}
                  />
                ) : null}
                <Button
                  label={pollMultiple ? "いくつでも選べる" : "1 つだけ選ぶ"}
                  size="sm"
                  variant="outline"
                  onPress={() => setPollMultiple((v) => !v)}
                />
              </View>
              <View className="flex-row flex-wrap items-center gap-[6px]">
                <Txt tone="sub" className="text-[12px]">
                  締め切り
                </Txt>
                {POLL_ENDS.map((c) => (
                  <Button
                    key={c.label}
                    label={c.label}
                    size="sm"
                    variant={pollEnds === c.sec ? "selected" : "outline"}
                    onPress={() => setPollEnds(c.sec)}
                  />
                ))}
              </View>
              <Txt tone="sub" className="text-[11px] leading-[16px]">
                投票（NIP-88）に対応していないクライアントでは、投票として見えないことがあります
              </Txt>
            </View>
          ) : null}
          {!delivery ? <ZapSplitPanel split={zapSplit} author={authorPubkey} /> : null}
          {!delivery && threadCount > 1 && !pollOn && !isCommunity ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: threadOn }}
              accessibilityLabel={`連投にする（${threadCount} つに分ける）`}
              onPress={() => {
                feedback.tap();
                setThreadOn((v) => !v);
              }}
              className={`mx-[12px] mb-[8px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] px-[12px] py-[9px] ${threadOn ? "bg-soft" : "bg-chip"}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
            >
              <View className="flex-row items-end gap-[2px]">
                {Array.from({ length: Math.min(threadCount, 5) }, (_, i) => (
                  <View
                    key={i}
                    className={`w-[5px] rounded-full ${threadOn ? "bg-accent" : "bg-line"}`}
                    style={{ height: 8 + i * 3 }}
                  />
                ))}
              </View>
              <View className="flex-1">
                <Txt
                  round
                  className={`text-[13px] font-bold ${threadOn ? "text-accent" : ""}`}
                >
                  {threadOn
                    ? `${threadCount} つの連投にします`
                    : `連投にする（${threadCount} つに分ける）`}
                </Txt>
                <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                  長い文を {THREAD_CHUNK}{" "}
                  文字ほどで区切り、返信でつなげて上げます。番号（1/
                  {threadCount}）が付きます
                </Txt>
              </View>
              <View
                className={`h-[22px] w-[38px] justify-center rounded-full px-[2px] ${threadOn ? "bg-accent" : "bg-line"}`}
              >
                <View
                  className={`h-[18px] w-[18px] rounded-full bg-panel ${threadOn ? "self-end" : "self-start"}`}
                />
              </View>
            </Pressable>
          ) : null}
          {!delivery && (text.trim() || att.items.length > 0) ? (
            <Txt
              tone="sub"
              className="px-[16px] pb-[6px] text-right text-[11px]"
              numberOfLines={1}
            >
              {uploading > 0
                ? `写真を置いています（${uploading}）… 先に押しても、置き終わったら一緒に上がります`
                : att.failed > 0
                  ? `置けなかった写真が ${att.failed} つ（押すと置き直します）`
                  : `${chars} 文字${media.length ? ` · 写真 ${media.length}` : ""} · 下書き保存済み`}
              {Platform.OS === "web" ? "　Ctrl + Enter で投稿" : ""}
            </Txt>
          ) : null}
    </>
  );
  // 送っている丘、または道具と送るボタン。スマホの幅では画面の下（キーボードの上）に置く
  const actionRow = (
    <>
          {delivery ? (
            <View className="border-t border-line">
              <DeliveryView
                delivery={delivery}
                done={deliveryDone}
                waitingFor={mode}
              />
            </View>
          ) : (
            <View className="border-t border-line">
              {/* 投稿の設定：名前つきの札を横に並べる（入らない分は横にすべらせる） */}
              <ScrollView
                horizontal
                scrollsToTop={false}
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0, flexShrink: 0 }}
                contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingTop: 9 }}
                accessibilityLabel="投稿の設定"
              >
                {options.map((o) => (
                  <OptionChip key={o.id} icon={o.icon} label={o.label} text={o.text} active={o.active} onPress={() => runOption(o.id)} />
                ))}
                {/* 口調を変える（関西弁・武士語・お嬢様言葉・ギャル。components/compose/ToneChip.tsx） */}
                <ToneChip text={text} setText={setText} />
                <ZapSplitChip split={zapSplit} author={authorPubkey} />
              </ScrollView>
              <View className="flex-row items-center gap-[8px] px-[12px] py-[9px]">
                <ToolButton icon="image-plus" label="画像・動画を添付" active={uploading > 0} onPress={() => void attach()} />
                <ToolButton icon="at" label="メンションを入れる" onPress={insertAt} />
                <ToolButton icon="edit" label="お絵かき" active={drawing} onPress={() => setDrawing(true)} />
                <View className="flex-1" />
                {/* 文字数の輪（X のように）。連投に分けられる長さに近づくと色が変わり、こえるとぽんと弾む */}
                {chars > 0 ? <CharRing chars={chars} parts={threadCount} /> : null}
              <Button
                label={
                  sendAt
                    ? "予約する"
                    : threaded && !pollOn && !isCommunity
                      ? `${threadCount} つ連投する`
                      : isRewrite
                        ? "書き直す"
                        : isReply
                          ? "返信する"
                          : "のろしを上げる"
                }
                icon={sendAt ? "clock" : "flame"}
                variant="primary"
                size="md"
                disabled={busy}
                onPress={() => {
                  if (!cannotPost) return void submit();
                  // 押せない理由は、押したときに知らせる
                  toast(
                    (isReply && !replyTo) || (isQuote && !quoted)
                        ? "返信先の投稿がまだ読み込めていません"
                        : isCommunity && !community
                          ? "コミュニティを読み込み中です"
                          : !pollReady
                            ? pollDupes.size > 0
                              ? "同じ選択肢が 2 つあります。どちらかを変えてください"
                              : "投票の選択肢を 2 つ以上入れてください"
                            : "本文を入れてください",
                    "error",
                  );
                }}
              />
              </View>
            </View>
          )}
    </>
  );

  return (
    <ScreenFrame>
      {/* 送っているあいだは、下へはらってシートを閉じられないようにする（閉じたあとに送り終わると、前の画面まで閉じていた） */}
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <View className="flex-1" style={{ paddingBottom: keyboardInset }}>
        <Window
          title={title}
          onClose={() => {
            if (text.trim() && !sent.current) toast("下書きを保存しました");
            goBack();
          }}
        >
          <ScrollView
            ref={scrollRef}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerStyle={{ flexGrow: 1 }}
          >
            {/* 広い画面では、入力欄と道具をまとめた 1 枚を真ん中に（横に広がりすぎない幅で） */}
            <View style={compactTools ? { flex: 1 } : { width: "100%", maxWidth: 760, alignSelf: "center", paddingBottom: 16 }}>
            {!text && !isReply && !isQuote && !isRewrite && !params.draft && (draftCount > 0 || scheduledCount > 0) ? (
              <View className="mx-[12px] mt-[10px] flex-row flex-wrap gap-[8px]">
                {draftCount > 0 ? (
                  <Squish accessibilityRole="button" accessibilityLabel={`下書き ${draftCount} 件を開く`} onPress={() => router.push("/drafts")} className="flex-1">
                    <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                      <Icon name="draft" size={15} tone="accent" />
                      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                        下書き {draftCount} 件
                      </Txt>
                      <Icon name="chevron-right" size={14} tone="accent" />
                    </View>
                  </Squish>
                ) : null}
                {scheduledCount > 0 ? (
                  <Squish accessibilityRole="button" accessibilityLabel={`予約 ${scheduledCount} 件を開く`} onPress={() => router.push("/scheduled")} className="flex-1">
                    <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                      <Icon name="clock" size={15} tone="accent" />
                      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                        予約 {scheduledCount} 件
                      </Txt>
                      <Icon name="chevron-right" size={14} tone="accent" />
                    </View>
                  </Squish>
                ) : null}
              </View>
            ) : null}
            {isRewrite ? (
              // 編集として出す（kind 1010）／消して出し直す（components/compose/RewriteMode.tsx）
              <RewriteModeChoice mode={editMode} onChange={setEditMode} canEdit={!rewriteOf || canEditAsModification(rewriteOf)} />
            ) : null}
            {fromLink ? (
              <View className="mx-[12px] mt-[10px] flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                <Icon name="link" size={14} tone="sub" />
                <Txt tone="sub" className="flex-1 text-[12px] leading-[17px]">
                  本文はリンクから入ったものです。中身を確かめてから上げてください
                </Txt>
              </View>
            ) : null}
            {isReply ? (
              <>
                <View className="bg-chip p-[12px]">
                  {replyTo ? (
                    // 開いたあとに読み込めた返信先は、ふわっと出る（「読み込み中…」からぱっと替わらない）
                    <Enter playKey={replyAtOpen ? null : replyTo.id} kind="fade">
                      <NoteBody event={replyTo} showStats={false} />
                    </Enter>
                  ) : (
                    <Txt tone="sub" className="text-[12px]">
                      {replyTo === null
                        ? "[ 返信先が見つかりません ]"
                        : "読み込み中…"}
                    </Txt>
                  )}
                </View>
                {/* 通知が届く人（返信先の人と、返信先に書いてあった人）。押すと 1 人ずつ外せる */}
                {replyTo && !delivery ? <ReplyAudienceRow parent={replyTo} me={authorPubkey} skipped={skipP} onChange={setSkipP} /> : null}
                <DashedLine />
              </>
            ) : null}
            <Pressable
              accessibilityRole={
                signingAccounts.length > 1 ? "button" : undefined
              }
              accessibilityLabel={
                signingAccounts.length > 1
                  ? "投稿するアカウントを選ぶ"
                  : undefined
              }
              disabled={signingAccounts.length < 2 || busy}
              onPress={chooseAuthor}
              className="flex-row items-center gap-[10px] px-[16px] pt-[14px]"
            >
              {authorPubkey ? <Avatar pubkey={authorPubkey} size={40} /> : null}
              <View className="flex-1">
                <Txt className="text-[15px] font-bold" numberOfLines={1}>
                  {authorPubkey ? displayName(myProfile, authorPubkey) : ""}
                </Txt>
                {/* ログインのしかた（「秘密鍵」など）は、アカウントを選べるときだけ出す。1 つだけのときに名前の下へ「秘密鍵」と出すと、
                    秘密鍵を投稿するように読める */}
                {other || signingAccounts.length > 1 ? (
                  <Txt tone={other ? "accent" : "sub"} className="text-[12px]">
                    {other ? "ほかのアカウントで投稿" : SIGNER_LABEL[mode]}
                  </Txt>
                ) : null}
              </View>
              {signingAccounts.length > 1 ? (
                // ほかのアカウントでも投稿できることを、アイコンを重ねた「切り替え」で見せる
                <View className="flex-row items-center gap-[6px] rounded-full bg-chip py-[4px] pl-[4px] pr-[10px]">
                  <View className="flex-row">
                    {signingAccounts
                      .filter((a) => a.pubkey !== authorPubkey)
                      .slice(0, 2)
                      .map((a, i) => (
                        <View
                          key={a.pubkey}
                          style={{ marginLeft: i === 0 ? 0 : -8 }}
                        >
                          <Avatar pubkey={a.pubkey} size={22} border="line" />
                        </View>
                      ))}
                  </View>
                  <Txt tone="sub" className="text-[12px] font-bold">
                    切り替え
                  </Txt>
                  <Icon name="chevron-down" size={13} tone="sub" />
                </View>
              ) : null}
            </Pressable>
            {/* 本文：枠で囲まず、下の道具の段まで広げる（入力欄と送るボタンのあいだに空きを作らない。どこを押しても打てる） */}
            <View
              className="flex-row px-[16px] pb-[10px] pt-[10px]"
              style={{ minHeight: isQuote ? 96 : compactTools ? 160 : 150, flexGrow: compactTools && !isQuote ? 1 : 0 }}
            >
              <TextInput
                underlineColorAndroid="transparent"
                ref={input}
                value={text}
                onChangeText={(next) => {
                  setCursor(cursorAfterEdit(text, next));
                  setText(next);
                }}
                selection={forcedSelection}
                onSelectionChange={(e) => {
                  setCursor(e.nativeEvent.selection.end);
                  if (forcedSelection) setForcedSelection(undefined);
                }}
                placeholder={
                  oogiriOn && plainPost && !pollOn
                    ? "お題を書く（例：こんな〇〇はいやだ）"
                    : verseOn && !pollOn
                      ? "五・七・五で（改行か空白で区切る）"
                      : isReply
                    ? "返信を書く"
                    : isQuote
                      ? "ひとこと添える"
                      : "いまどうしてる？"
                }
                placeholderTextColor={colors.sub}
                selectionColor={colors.accent}
                accessibilityLabel={isReply ? "返信の本文" : "投稿の本文"}
                multiline
                autoFocus
                textAlignVertical="top"
                style={{
                  flex: 1,
                  color: colors.fg,
                  // 設定の文字の大きさ（パソコンとブラウザだけ。iPhone・Android は 1）
                  fontSize: Math.round(17 * textScale * 10) / 10,
                  lineHeight: Math.round(27 * textScale),
                  padding: 0,
                  outlineWidth: 0,
                  outlineStyle: "none" as never,
                }}
              />
            </View>
            {isQuote ? (
              <View className="gap-[6px] px-[14px] pb-[12px]">
                <View className="flex-row items-center gap-[5px] pl-[4px]">
                  <Icon name="quote" size={13} tone="sub" />
                  <Txt tone="sub" className="text-[12px] font-bold">
                    引用する投稿
                  </Txt>
                </View>
                {params.quote ? (
                  <QuoteCard id={params.quote} depth={0} />
                ) : null}
              </View>
            ) : null}
          {compactTools ? (
            extras
          ) : (
            <>
              {suggestionList}
              {extras}
              {actionRow}
            </>
          )}
            </View>
          </ScrollView>
          {compactTools ? (
            <>
              {suggestionList}
              {actionRow}
            </>
          ) : null}
        </Window>
      </View>
      {/* お絵かき：描き終えたら PNG にして添付に足す（置き場所に上げるのは添付の道筋） */}
      <DrawPad
        visible={drawing}
        onClose={() => setDrawing(false)}
        onDone={(m) => {
          setDrawing(false);
          att.add([m]);
        }}
      />
      {/* iPhone ではこの画面がシートになるので、メニューと知らせの置き場は ScreenFrame がこの中にも置く（hostStack.ts） */}
    </ScreenFrame>
  );
}
