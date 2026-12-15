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
  Keyboard,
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
import { displayName, monthDayText } from "@/lib/format";
import {
  draftVisibleTo,
  getDraft,
  newDraftId,
  removeDraft,
  readDraftOpts,
  saveDraft,
  type DraftOpts,
  useDrafts,
} from "@/lib/drafts";
import { goBack } from "@/lib/nav";
import { sendInBackground } from "@/components/compose/undoSend";
import { useComposePlays } from "@/components/compose/play/host";
import { useSimpleMode } from "@/lib/simpleMode";
import { noteComposeTime } from "@/nostr/publishTimes";
import { warmRemoteSigners } from "@/nostr/nip46";
import { checkRelaysBeforeSending } from "@/nostr/relayHealth";
// Zap を分ける（NIP-57 付録 G。Amethyst・お金）
import { useZapSplit, ZapSplitChip, ZapSplitPanel } from "@/components/compose/ZapSplit";
import { CollabPanel, CollabPickerHost, runCollabOption, useCollabOptionText, useCollabPeople } from "@/components/compose/Collab";
import { collabTags } from "@/nostr/collabTags";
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
import { BODY_MAX_SCALE } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { RewriteModeChoice } from "@/components/compose/RewriteMode";
import { usePostOptions } from "@/lib/postOptions";
import { canEditAsModification, publishEdit } from "@/nostr/edits";
import { useDraftSyncWhileComposing } from "@/nostr/draftSync";
// 落書き（docs/doodle.md）・写真として出す（NIP-68）
import { DrawPad, type DrawTarget } from "@/components/draw/DrawPad";
import { DrawPlayTools } from "@/components/compose/DrawPlayTools";
import { doodleForSha } from "@/components/draw/doodleRegistry";
import { cardBase } from "@/components/draw/noteCard";
import { parseContent, readableRefs } from "@/lib/content";
import { isMediaUrl } from "@/lib/mediaUrl";
import { publishStrokes, signStrokes, strokesRelayHint } from "@/nostr/doodle";
import { doodleRefTag } from "@/nostr/doodleSpec";
import { personColor } from "@/theme/postLook";
import { canPostAsPicture, PICTURE_KIND, pictureImages, pictureTags } from "@/nostr/mediaPosts";
// Amethyst・細かい動き（書く）：返信の「通知が届く人」・@ の候補の並び・秘密鍵を書いたまま送らない・文字の大きさ・リンクのプレビュー
import { ReplyAudienceRow } from "@/components/compose/ReplyAudience";
import { rankedMentions, recentPeople } from "@/components/compose/mentionRank";
import { ComposeLinkPreview, duplicatePollOptions } from "@/components/compose/ComposeExtras";
import { rememberMentioned } from "@/lib/mentionHistory";
import { stopIfSecret } from "@/lib/secretGuard";
import { useTextScale } from "@/lib/uxPrefs";
import { t, tc } from "@/i18n";

/** 消えるまでの時間（NIP-40） */
const EXPIRE_CHOICES: { label: string; sec: number }[] = [
  { label: "1 時間", sec: 3600 }, // i18n-ignore（出すところで t() で訳す）
  { label: "24 時間", sec: 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "7 日", sec: 7 * 86400 }, // i18n-ignore（出すところで t() で訳す）
];

/** 投票の締め切り */
const POLL_ENDS: { label: string; sec: number | null }[] = [
  { label: "1 日", sec: 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "3 日", sec: 3 * 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "7 日", sec: 7 * 86400 }, // i18n-ignore（出すところで t() で訳す）
  { label: "なし", sec: null }, // i18n-ignore（出すところで t() で訳す）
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
        <View className={`h-[32px] flex-row items-center gap-[5px] rounded-full border px-[11px] ${active ? "border-accent bg-soft" : "border-transparent bg-chip"}`}>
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

/**
 * 投稿画面の道具（写真・メンション・落書き・そのほか）。アイコンの下に短い名前を出す（何の道具かわかるように。2026-11-19 案B）。
 * 読み上げは label（長い名前）。badge は「そのほか」の中で決めてある数
 */
function LabeledTool({ icon, label, short, active, badge, onPress }: { icon: IconName; label: string; short: string; active?: boolean; badge?: number; onPress: () => void }) {
  return (
    <Squish accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active }} hitSlop={4} onPress={onPress} to={MOTION.pressIcon}>
      <View className="items-center" style={{ minWidth: 48, gap: 2 }}>
        <View>
          <Icon name={icon} size={22} tone={active ? "accent" : "fg"} weight={2.1} />
          {badge ? (
            <View className="absolute -right-[7px] -top-[5px] h-[16px] min-w-[16px] items-center justify-center rounded-full bg-accent px-[3px]">
              <Txt tone="panel" className="text-[10px] font-bold" maxFontSizeMultiplier={1}>
                {badge}
              </Txt>
            </View>
          ) : null}
        </View>
        <Txt tone={active ? "accent" : "sub"} className="text-[11px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {short}
        </Txt>
      </View>
    </Squish>
  );
}

/** 「そのほか」の行の種類。toggle：その場で欄が増える・切り替わる／pick：選ぶ画面が開く／leave：投稿画面を離れる */
type OptionKind = "toggle" | "pick" | "leave";

/**
 * 「そのほか」の中の 1 行：アイコン・名前・ひとことの説明。決めたものは右に中身。
 * 右端の印は、その場で付けるもの（toggle）は「＋」、選ぶ画面・ほかの画面へ進むものは「＞」
 */
function OptionRow({ icon, label, title, hint, text, active, kind, onPress }: { icon: IconName; label: string; title: string; hint: string; text: string; active: boolean; kind: OptionKind; onPress: () => void }) {
  return (
    <RowPress accessibilityRole="button" accessibilityLabel={label} accessibilityHint={active ? text : hint} accessibilityState={{ selected: active }} onPress={onPress}>
      <View className="flex-row items-center gap-[12px] px-[16px] py-[9px]">
        <View className={`h-[34px] w-[34px] items-center justify-center rounded-[10px] ${active ? "bg-soft" : "bg-chip"}`}>
          <Icon name={icon} size={18} tone={active ? "accent" : "fg"} />
        </View>
        <View className="flex-1" style={{ minWidth: 0 }}>
          <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
            {title}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {hint}
          </Txt>
        </View>
        {active ? (
          <Txt tone="accent" className="max-w-[45%] text-[12.5px] font-bold" numberOfLines={1}>
            {text}
          </Txt>
        ) : (
          // 押したときの塗り（absolute）の上に出すので、アイコンは View で包む
          <View>
            <Icon name={kind === "toggle" ? "plus" : "chevron-right"} size={16} tone="sub" />
          </View>
        )}
      </View>
    </RowPress>
  );
}

/** 「そのほか」の中の、ほかの画面へ進む行（下書き・予約の一覧） */
function MoreLink({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <RowPress accessibilityRole="button" accessibilityLabel={t("{label}を見る", { label })} onPress={onPress}>
      <View className="flex-row items-center gap-[12px] px-[16px] py-[9px]">
        <View className="h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-chip">
          <Icon name={icon} size={18} tone="fg" />
        </View>
        <Txt className="flex-1 text-[14.5px] font-bold" numberOfLines={1}>
          {label}
        </Txt>
        <View>
          <Icon name="chevron-right" size={16} tone="sub" />
        </View>
      </View>
    </RowPress>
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
      accessibilityLabel={t("{name} をメンション", { name: entry.name })}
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
      {tags.map((tag) => (
        <Squish key={tag} accessibilityRole="button" accessibilityLabel={t("#{tag} を入れる", { tag })} onPress={() => onPick(tag)}>
          <View className="rounded-full bg-chip px-[12px] py-[6px]">
            <Txt tone="accent" className="text-[14px] font-bold">
              #{tag}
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
  const { colors, light } = useTheme();
  const params = useLocalSearchParams<{
    reply?: string;
    quote?: string;
    text?: string;
    community?: string;
    draft?: string;
    rewrite?: string;
    /** 落書きで返信：開いたらすぐキャンバスを出す（reply と一緒に渡す） */
    doodle?: string;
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
  // いっしょに書いた人（共同投稿。components/compose/Collab.tsx）
  const collab = useCollabPeople();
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
    () => getDraft(key, authorPubkey) ?? { text: "", mentions: [] as [string, string][], media: undefined, opts: undefined },
  );
  // 下書きに残してあった投稿の設定（閲覧注意・消える・投票・予約の時刻）。過ぎた予約の時刻は外して、そのことを知らせる
  const [saved] = useState(() => {
    const o = readDraftOpts(draft.opts);
    const plain = !params.reply && !params.quote && !params.community && !params.rewrite;
    const lapsed = !!o.sendAt && o.sendAt <= Date.now() / 1000 + 60;
    return {
      warning: o.warning ?? null,
      expireSec: o.expireSec && EXPIRE_CHOICES.some((c) => c.sec === o.expireSec) ? o.expireSec : null,
      // 投票はふつうの投稿だけ
      poll: plain ? o.poll : undefined,
      sendAt: o.sendAt && !lapsed && !params.rewrite ? o.sendAt : null,
      lapsed: lapsed && !params.rewrite,
    };
  });
  useEffect(() => {
    if (saved.lapsed) toast(t("予約の時刻を過ぎていたので外しました"));
  }, [saved.lapsed]);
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
  const [sendAt, setSendAt] = useState<number | null>(saved.sendAt);
  const [expireSec, setExpireSec] = useState<number | null>(saved.expireSec);
  const [pollOn, setPollOn] = useState(!!saved.poll);
  const [pollOptions, setPollOptions] = useState<string[]>(saved.poll?.options ?? ["", ""]);
  const [pollMultiple, setPollMultiple] = useState(saved.poll?.multiple ?? false);
  const [pollEnds, setPollEnds] = useState<number | null>(
    saved.poll && (saved.poll.ends === null || POLL_ENDS.some((c) => c.sec === saved.poll?.ends)) ? saved.poll.ends : 86400,
  );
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
  const [warning, setWarning] = useState<string | null>(saved.warning);
  const customEmojis = useMyLists((st) => st.emojis);
  // 添付（写真・動画）。選んだらすぐ手元の絵を出し、裏で置く。本文には URL を入れない
  const mediaServer = usePrefs((st) => st.mediaServer);
  // 置くときの認可（Blossom の kind 24242）には、投稿するアカウントで署名する（サーバーに、だれが置いたかが残るため）
  const att = useAttachments(mediaServer, draft.media ?? [], () => (other ? signers.get(authorPubkey!) : ndk.signer));
  const uploading = att.uploading;
  const media = att.done;
  // 遊びの札（スクラッチ・手紙・サイコロなど。components/compose/play）。オンにした遊び機能の分だけ、投稿の設定の並びに出る
  const plays = useComposePlays({
    text,
    setText,
    plain: !isReply && !isQuote && !isCommunity && !isRewrite,
    isReply,
    isQuote,
    author: authorPubkey ?? undefined,
    mediaCount: media.length + uploading,
  });
  const dropping = useWebFileDrop(att.add);
  // 落書き（components/draw）と、写真として出す（NIP-68 kind 20。添付が画像だけのとき）
  const [drawing, setDrawing] = useState(false);
  // 落書きで返信（投稿の「返信」の長押しから）：返信先が読めたら、キャンバスを 1 回だけ開く
  const [doodleAsked, setDoodleAsked] = useState(() => params.doodle === "1" && isReply);
  const [doodleReply, setDoodleReply] = useState(false);
  if (doodleAsked && replyTo && mode !== "readonly") {
    setDoodleAsked(false);
    setDoodleReply(true);
    setDrawing(true);
  }
  const replyProfile = useProfileValue(doodleReply ? replyTo?.pubkey : undefined);
  // 下に敷けるもの：返信先の画像（本文の画像と、写真の投稿の画像）と、返信先をカードにしたもの
  const drawTarget = useMemo<DrawTarget>(() => {
    if (!doodleReply || !replyTo) return { kind: "post" };
    const meta = new Map<string, string | undefined>();
    for (const seg of parseContent(replyTo.content, replyTo.tags)) if (seg.type === "image" && isMediaUrl(seg.url)) meta.set(seg.url, seg.meta?.x);
    for (const img of pictureImages(replyTo)) if (!meta.has(img.url)) meta.set(img.url, undefined);
    const images = [...meta].slice(0, 8).map(([url, x]) => (x && /^[0-9a-f]{64}$/.test(x) ? { url, x } : { url }));
    // カードの文：画像の URL は外し、nostr: の長い参照は短い言葉にする
    let body = readableRefs(replyTo.content);
    for (const url of meta.keys()) body = body.split(url).join("");
    const card = cardBase({
      name: displayName(replyProfile, replyTo.pubkey),
      text: body.trim() || (images.length > 0 ? t("（画像の投稿）") : ""),
      date: monthDayText(new Date((replyTo.created_at ?? 0) * 1000), true),
      tint: personColor(replyTo.pubkey),
    });
    return { kind: "reply", source: { id: replyTo.id, card, images } };
  }, [doodleReply, replyTo, replyProfile]);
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
  // 投稿の設定も下書きに残す（開き直すと、閲覧注意・投票の選択肢・消える設定・予約の時刻が消えていた）
  const draftOpts = useMemo<DraftOpts | undefined>(() => {
    const o: DraftOpts = {};
    if (warning !== null) o.warning = warning;
    if (expireSec) o.expireSec = expireSec;
    if (pollOn) o.poll = { options: pollOptions, multiple: pollMultiple, ends: pollEnds };
    if (sendAt) o.sendAt = sendAt;
    return Object.keys(o).length > 0 ? o : undefined;
  }, [warning, expireSec, pollOn, pollOptions, pollMultiple, pollEnds, sendAt]);
  const latestOpts = useRef(draftOpts);
  const latestMedia = useRef(media);
  // 下書きは投稿するアカウントのもの（アカウントを変えたら、変えた先のアカウントの下書きにする）
  const draftOwner = authorPubkey ?? undefined;
  const latestOwner = useRef(draftOwner);
  useEffect(() => {
    latestMedia.current = media;
    latestOwner.current = draftOwner;
    latestOpts.current = draftOpts;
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
          opts: draftOpts,
          ...draftMeta,
        });
    }, 400);
    return () => clearTimeout(id);
  }, [text, key, draftMeta, media.length, draftOwner, draftOpts]);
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
          opts: latestOpts.current,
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
      toast(pollDupes.size > 0 ? t("同じ選択肢が 2 つあります。どちらかを変えてください") : t("投票の選択肢を 2 つ以上入れてください"), "error");
      return;
    }
    // 秘密鍵（nsec1…・ncryptsec1…）が入っていたら送らずに、わけを出す（打った文は残す。lib/secretGuard.ts）
    // 画像の説明（ALT）も見る（imeta タグに入って公開される）
    if (stopIfSecret(text, warning, ...(pollOn ? pollOptions : []), ...att.items.map((a) => a.alt), ...plays.secrets())) return;
    // 遊びの札の確かめ（21 文字をこえている・合言葉が空・計算問題など）
    if (!(await plays.check())) return;
    // 書き手と署名者は押したときに決める（連投・予約の途中でアカウントを切り替えても、残りを別のアカウントで出さない）
    const signer = other ? signers.get(authorPubkey!) : ndk.signer;
    const author = authorPubkey ?? undefined;
    // 選んだアカウントの署名者がない（ログアウトした）ときは、使用中のアカウントで代わりに署名・アップロードしない
    if (other && !signer) {
      feedback.error();
      toast(t("このアカウントでは署名できません。投稿するアカウントを選び直してください"), "error");
      return;
    }
    // 返信した相手は、次から @ の候補で先に出す
    if (replyTo) rememberMentioned(authorPubkey, [replyTo.pubkey]);
    setBusy(true);
    // 押した瞬間に「送った」の手ごたえと音。届いたら「届いた」の手ごたえ（feedback.sent）、届かなければ「ブブッ」
    feedback.send();
    try {
      // 遊びの札：本文とタグを変える（独自のタグを足す・合言葉で包むなど）
      const played = await plays.apply({ text: body(), tags: [] });
      const textBody = played.text;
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
      const threadParts = threaded && !pollOn && !community && !asPicture && !plays.noThread ? numberThread(splitThread(textBody)) : null;
      const as = other ? t("{name} として", { name: displayName(myProfile, authorPubkey!) }) : "";
      // 本文とタグを組み立てる。写真の URL・imeta が要るので、写真が置き終わってから呼ぶ（投稿画面を閉じたあとのこともある）
      // strokes：落書きの描き順のイベント（kind 2773）も作る（予約・編集では作らない。画像だけを出す）
      const build = async (media: UploadedMedia[], strokes = true) => {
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
        // 落書き：説明（alt）がなければ「落書き」と付け、描き順のイベントを署名して、投稿から独自のタグで指す。
        // 線のデータが大きすぎる・署名できなかったときは、画像だけを出す（signStrokes が null を返す）
        const doodleTags: string[][] = [];
        const companions: NDKEvent[] = [];
        for (const m of media) {
          if (!asPicture && !content.includes(m.url)) continue;
          const doc = doodleForSha(m.sha256);
          tags.push(imetaTag(doc && !m.alt?.trim() ? { ...m, alt: doc.base ? t("落書きの返信") : t("落書き") } : m));
          if (!doc || !strokes) continue;
          const ev = await signStrokes(doc, m, signer, author);
          if (!ev) continue;
          doodleTags.push(doodleRefTag({ id: ev.id, relay: strokesRelayHint(), x: m.sha256 }));
          companions.push(ev);
        }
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
        // Zap を分ける（["zap", 公開鍵, リレー, 重み]）
        tags.push(...zapSplit.tags());
        // 遊びの札のタグ
        tags.push(...played.tags);
        const parts = threadParts ? threadParts.map((p, i) => (i === 0 ? withMedia(p) : p)) : [content];
        // 共同投稿（いっしょに書いた人の p と noroshi-collab）。kind 1 だけ、連投なら 1 つ目にだけ付ける
        const collabT = kind === NDKKind.Text ? collabTags(collab.people, author) : [];
        // firstTags（落書きの描き順・共同投稿）は 1 つ目の投稿にだけ付ける。companions は投稿と一緒に上げる
        return { content, tags, parts, firstTags: [...doodleTags, ...collabT], companions };
      };

      // 使ったタグは、次から「#」の候補に出す
      rememberHashtags(textBody);

      // 1 つだけの投稿は、押したらすぐ投稿画面を閉じて、裏で送る（写真が置き終わるのを待つ・署名する・上げる）。
      // リモート署名では署名アプリの返事を、写真では置き終わるのを待つあいだ、前は投稿画面が閉じなかった
      if (!sendAt && !rewriteOf && (!threadParts || threadParts.length === 1)) {
        const draftBase = { id: key, owner: author, text, mentions: [...mentions.current], opts: draftOpts, ...draftMeta };
        // 上がるまでは下書きを残す（取り消したら・失敗したら、そこから開き直せる）
        saveDraft({ ...draftBase, media });
        sent.current = true;
        let leaveMs = 0;
        let companions: NDKEvent[] = [];
        sendInBackground({
          media: att.slots(),
          sign: async (list) => {
            const b = await build(list);
            companions = b.companions;
            return signNote(b.content, replyTo ?? undefined, [...b.tags, ...b.firstTags], signer, undefined, kind, { skipP, author });
          },
          companions: () => companions,
          undo: usePrefs.getState().undoSend,
          pressedAt,
          replyTo: replyTo ?? undefined,
          waiting: as + (pollOn ? t("投票を上げます…") : isReply ? t("返信を上げます…") : t("のろしを上げます…")),
          done: as + (pollOn ? t("投票を上げました") : isReply ? t("返信しました") : t("のろしを上げました")),
          draft: { key, owner: author, save: (list) => saveDraft({ ...draftBase, media: list }) },
          reopen: { draft: key, ...draftMeta },
          onSigned: () => noteComposeTime({ at: pressedAt, signedMs: Date.now() - pressedAt, leaveMs }),
        });
        leaveMs = Date.now() - pressedAt;
        plays.sent();
        leave();
        return;
      }

      // 予約・連投・書き直しは、置いている途中の写真が終わるのを待ってから組み立てる
      // 予約と「編集として出す」は、描き順のイベントを作らない（あとで上げる・元の投稿を差し替えるので、画像だけにする）
      const editing = !!rewriteOf && editMode === "edit" && canEditAsModification(rewriteOf);
      const { content, tags, parts, firstTags, companions } = await build(uploading > 0 ? await att.settle() : media, !sendAt && !editing);
      if (sendAt) {
        // 予約送信：いま署名だけして、この端末に置いておく（時刻は送る時刻。連投は 1 秒ずつずらして順番を保つ）
        const events: NDKEvent[] = [];
        let prev: NDKEvent | undefined = replyTo ?? undefined;
        for (const [i, part] of parts.entries()) {
          const own =
            parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
          prev = await signNote(part, prev, i === 0 ? [...own, ...firstTags] : own, signer, sendAt + i, kind, { skipP, author });
          events.push(prev);
        }
        scheduleNotes(authorPubkey!, events, sendAt, content);
        sent.current = true;
        removeDraft(key, author);
        feedback.sent();
        toast(as + t("{time} に上げます", { time: formatSendTime(sendAt) }), "ok", { action: { label: t("予約を見る"), onPress: () => router.push("/scheduled") }, ms: 6000 });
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
        toast(t("編集しました"));
        leave();
        return;
      }


      setDelivery({ targets: [], ok: [], failed: [] });
      setDeliveryDone(false);
      let prev = replyTo ?? undefined;
      // 落書きの描き順のイベントは、投稿より先に上げはじめる（投稿を見た人が、すぐ再生できるように）
      void publishStrokes(companions);
      for (const [i, part] of parts.entries()) {
        // 絵文字・画像のタグは、その投稿の本文に入っているものだけを付ける
        const own =
          parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
        prev = await publishNote(part, prev, i === 0 ? [...own, ...firstTags] : own, setDelivery, signer, kind, { skipP, author });
      }
      sent.current = true;
      removeDraft(key, author);
      setDeliveryDone(true);
      feedback.sent();
      // 書き直し：新しい投稿が上がったら、元の投稿を消す
      if (rewriteOf)
        await deleteNote(rewriteOf).catch(() =>
          toast(
            t("元の投稿を消せませんでした。メニューから消してください"),
            "error",
          ),
        );
      // 1 つ目のリレーに届いた時点で返ってくる。丘に火が灯ったところを少しだけ見せてから閉じる（残りは裏で送り続ける）
      await new Promise((r) => setTimeout(r, 550));
      plays.sent();
      toast(
        parts.length > 1
          ? as + t("{n} つ連投しました", { n: parts.length })
          : rewriteOf
            ? t("書き直しました")
            : pollOn
              ? as + t("投票を上げました")
              : isReply
                ? as + t("返信しました")
                : as + t("のろしを上げました"),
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
      title: t("消える投稿"),
      header: (
        <Txt
          tone="sub"
          className="px-[12px] pb-[6px] text-[12.5px] leading-[19px]"
        >
          {t("選んだ時間がたつと、対応しているリレーとクライアントから消えます（NIP-40）。すべてのリレーで消えるとは限りません")}
        </Txt>
      ),
      items: [
        ...EXPIRE_CHOICES.map((c) => ({
          label: t("{time}で消える", { time: t(c.label) }),
          icon: "hourglass" as const,
          tone: expireSec === c.sec ? ("accent" as const) : undefined,
          onPress: () => setExpireSec(c.sec),
        })),
        ...(expireSec
          ? [
              {
                label: t("消えないようにする"),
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
      toast(t("写真・動画を付けているあいだは、投稿するアカウントを変えられません。外してから変えてください"), "error");
      return;
    }
    openSheet({
      title: t("投稿するアカウント"),
      items: signingAccounts.map((a) => ({
        label: displayName(useUserProfilesStore.getState().profiles.get(a.pubkey), a.pubkey),
        icon:
          a.pubkey === authorPubkey ? ("check" as const) : ("user" as const),
        tone: a.pubkey === authorPubkey ? ("accent" as const) : undefined,
        hint: `${t(SIGNER_LABEL[a.mode])}${a.pubkey === me ? t("・使用中") : ""}`,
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
  // 「そのほか」（投稿の設定の一覧）を開いているか
  const [moreOpen, setMoreOpen] = useState(false);
  // かんたん表示のあいだは「かざる・あそぶ」をたたむ（選んでいる札があれば出す）
  const simple = useSimpleMode();
  const [showPlay, setShowPlay] = useState(false);
  const playOpen = !simple || showPlay || plays.chips.some((c) => c.active);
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
    ? t("書き直す")
    : isReply
      ? t("返信")
      : isQuote
        ? t("引用して投稿")
        : community
          ? t("{name} に投稿", { name: community.name })
          : t("新しいのろし");
  const chars = [...text].length;
  const cannotPost =
    busy ||
    (!text.trim() && !isQuote && media.length + uploading === 0) ||
    (isReply && !replyTo) ||
    (isQuote && !quoted) ||
    (isCommunity && !community) ||
    !pollReady;
  /** 投稿の設定（予約・消える・閲覧注意・投票・ライブ配信）。名前つきの札で、送るボタンのすぐ上に並べる */
  type OptionId = "schedule" | "expire" | "warning" | "poll" | "live" | "picture" | "collab";
  type Option = { id: OptionId; icon: IconName; label: string; text: string; active: boolean; title: string; hint: string; kind: OptionKind };
  const plainPost = !isReply && !isQuote && !isCommunity && !isRewrite;
  // 写真として出せるのは、ふつうの投稿で、添付が画像だけのとき（投票・連投・動画は出せない）
  const canPicture = plainPost && canPostAsPicture(att.items);
  const pictureChoosable = canPicture && !pollOn;
  const expireLabelJa = EXPIRE_CHOICES.find((c) => c.sec === expireSec)?.label;
  // 共同投稿は kind 1 の投稿だけ（返信・引用・コミュニティ・投票・写真の投稿・書き直しでは使えない）
  const collabUsable = plainPost && !pollOn && !(pictureOn && canPicture);
  const collabText = useCollabOptionText(collab.people);
  const expireLabel = expireLabelJa ? t(expireLabelJa) : undefined;
  const options: Option[] = [
    // 写真として出す（NIP-68）：画像を添付したときだけ（いちばん前に出す）。Olas などで写真として見える
    ...(pictureChoosable
      ? [{ id: "picture" as const, icon: "image" as const, label: t("写真として出す"), text: t("写真として出す"), active: pictureOn, title: t("写真として出す"), hint: t("写真の投稿にする（Olas などで写真として見える）"), kind: "toggle" as const }]
      : []),
    ...(!isRewrite
      ? [
          {
            id: "schedule" as const,
            icon: "clock" as const,
            label: t("予約して送る"),
            text: sendAt ? t("{time}（{until}）に予約", { time: formatSendTime(sendAt), until: untilText(sendAt) }) : t("予約"),
            active: !!sendAt,
            title: t("予約して送る"),
            hint: t("決めた時刻に上げる"),
            kind: "pick" as const,
          },
        ]
      : []),
    { id: "expire", icon: "hourglass", label: t("消える投稿にする"), text: expireLabel ? t("{time}で消える", { time: expireLabel }) : t("消える"), active: !!expireSec, title: t("消える投稿"), hint: t("時間がたつと消える"), kind: "pick" },
    { id: "warning", icon: "eye-off", label: t("閲覧注意を付ける"), text: t("閲覧注意"), active: warning !== null, title: t("閲覧注意"), hint: t("押すまで中身を隠す"), kind: "toggle" },
    ...(plainPost ? [{ id: "poll" as const, icon: "poll" as const, label: t("投票を作る"), text: t("投票"), active: pollOn, title: t("投票"), hint: t("選択肢をつけて聞く"), kind: "toggle" as const }] : []),
    ...(collabUsable ? [{ id: "collab" as const, icon: "users" as const, label: t("いっしょに書いた人"), text: collabText, active: collab.people.length > 0, title: t("いっしょに書いた人"), hint: t("共同投稿にする（相手が承認すると名前が並ぶ）"), kind: "pick" as const }] : []),
    ...(plainPost ? [{ id: "live" as const, icon: "live" as const, label: t("ライブ配信"), text: t("ライブ配信"), active: false, title: t("ライブ配信のお知らせ"), hint: t("この画面を離れます（下書きは残ります）"), kind: "leave" as const }] : []),
  ];
  const activeOptions = options.filter((o) => o.active);
  const sendLabel = sendAt
    ? t("予約する")
    : threaded && !pollOn && !isCommunity
      ? t("{n} つ連投する", { n: threadCount })
      : isRewrite
        ? t("書き直す")
        : isReply
          ? t("返信する")
          : t("のろしを上げる");
  const runOption = (id: OptionId) => {
    switch (id) {
      case "schedule":
        if (!sendAt) return chooseSendTime({}, (at) => setSendAt(at));
        // 予約してあるときは、時刻を変えるか、やめるか
        return openSheet({
          title: t("{time} に予約しています", { time: formatSendTime(sendAt) }),
          items: [
            { label: t("時刻を変える"), icon: "clock", onPress: () => chooseSendTime({ initial: sendAt }, (at) => setSendAt(at)) },
            { label: t("予約をやめる（すぐ送る）"), icon: "close", tone: "hot", onPress: () => setSendAt(null) },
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
      case "picture":
        feedback.tap();
        return setPictureOn((v) => !v);
      case "collab":
        return runCollabOption(collab);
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
          {plays.panels ? <View className="px-[14px] pb-[8px]">{plays.panels}</View> : null}
          {/* 本文の最初のリンクのプレビュー（写真・引用・投票のないとき。設定の「リンクのプレビュー」に従う） */}
          {!delivery && !isQuote && !pollOn && att.items.length === 0 ? <ComposeLinkPreview text={text} /> : null}
          {dropping ? (
            <View className="absolute inset-0 items-center justify-center rounded-[20px] bg-soft" style={{ borderWidth: 2, borderStyle: "dashed", borderColor: colors.accent, opacity: 0.95 }} pointerEvents="none">
              <Icon name="image-plus" size={34} tone="accent" />
              <Txt tone="accent" className="pt-[6px] text-[15px] font-bold">
                {t("ここに落とすと添付します")}
              </Txt>
            </View>
          ) : null}
          {warning !== null ? (
            <View className="gap-[6px] border-t border-line bg-soft p-[12px]" onLayout={spot("warning")}>
              <Txt tone="hot" className="text-[12px]">
                {t("閲覧注意を付けて投稿します（タップするまで本文が隠れます）")}
              </Txt>
              <TextField
                value={warning}
                onChangeText={setWarning}
                placeholder={t("理由（なくてもよい）")}
                accessibilityLabel={t("閲覧注意の理由")}
                onFocus={() => reveal("warning")}
              />
            </View>
          ) : null}
          {pollOn && !delivery ? (
            <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]" onLayout={spot("poll")}>
              <View className="flex-row items-center gap-[6px]">
                <Icon name="poll" size={15} tone="accent" />
                <Txt round className="flex-1 text-[13px]">
                  {t("投票（本文が問いになります）")}
                </Txt>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("投票をやめる")}
                  hitSlop={12}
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
                      placeholder={t("選択肢 {n}", { n: i + 1 })}
                      accessibilityLabel={t("選択肢 {n}", { n: i + 1 })}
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
                        {t("同じ選択肢がほかにもあります")}
                      </Txt>
                    ) : null}
                  </View>
                  {pollOptions.length > 2 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("選択肢 {n} を消す", { n: i + 1 })}
                      hitSlop={12}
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
                    label={t("選択肢を足す")}
                    icon="plus"
                    size="sm"
                    variant="accent"
                    onPress={() => setPollOptions((l) => [...l, ""])}
                  />
                ) : null}
                <Button
                  label={pollMultiple ? t("いくつでも選べる") : t("1 つだけ選ぶ")}
                  size="sm"
                  variant="outline"
                  onPress={() => setPollMultiple((v) => !v)}
                />
              </View>
              <View className="flex-row flex-wrap items-center gap-[6px]">
                <Txt tone="sub" className="text-[12px]">
                  {t("締め切り")}
                </Txt>
                {POLL_ENDS.map((c) => (
                  <Button
                    key={c.label}
                    label={t(c.label)}
                    size="sm"
                    variant={pollEnds === c.sec ? "selected" : "outline"}
                    onPress={() => setPollEnds(c.sec)}
                  />
                ))}
              </View>
              <Txt tone="sub" className="text-[11px] leading-[16px]">
                {t("投票（NIP-88）に対応していないクライアントでは、投票として見えないことがあります")}
              </Txt>
            </View>
          ) : null}
          {!delivery ? <ZapSplitPanel split={zapSplit} author={authorPubkey} /> : null}
          {!delivery ? <CollabPanel state={collab} usable={collabUsable} /> : null}
          {!delivery && threadCount > 1 && !pollOn && !isCommunity ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: threadOn }}
              accessibilityLabel={t("連投にする（{n} つに分ける）", { n: threadCount })}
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
                    ? t("{n} つの連投にします", { n: threadCount })
                    : t("連投にする（{n} つに分ける）", { n: threadCount })}
                </Txt>
                <Txt tone="sub" className="text-[11.5px] leading-[16px]">
                  {t("長い文を {chunk} 文字ほどで区切り、返信でつなげて上げます。番号（1/{n}）が付きます", { chunk: THREAD_CHUNK, n: threadCount })}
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
          {/* 写真の進み具合・失敗は、切れないよう別の行で（文字数の行に混ぜると、スマホの幅で肝心のところが切れていた） */}
          {!delivery && (uploading > 0 || att.failed > 0) ? (
            <Txt tone={uploading > 0 ? "sub" : "hot"} className="px-[16px] pb-[4px] text-right text-[12.5px] leading-[18px]">
              {uploading > 0
                ? t("写真を置いています（{n}）… 先に押しても、置き終わったら一緒に上がります", { n: uploading })
                : t("置けなかった写真が {n} つ（押すと置き直します）", { n: att.failed })}
            </Txt>
          ) : null}
          {!delivery && (text.trim() || media.length > 0) ? (
            <Txt
              tone="sub"
              className="px-[16px] pb-[6px] text-right text-[11px]"
              numberOfLines={1}
            >
              {/* 「下書き保存済み」は、本文か置き終わった添付があるとき（＝本当に残るとき）だけ */}
              {t("{n} 文字", { n: chars }) + (media.length ? t(" · 写真 {n}", { n: media.length }) : "") + t(" · 下書き保存済み")}
              {/* キーボードの案内は、パソコンの幅のときだけ（スマホのブラウザでも出ていた） */}
              {Platform.OS === "web" && !compactTools ? t("　Ctrl + Enter で投稿") : ""}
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
              {/* 決めた設定（予約・消える・閲覧注意・投票など）だけを札で出す。押すと変える・やめる */}
              {activeOptions.length > 0 && !moreOpen ? (
                <View className="flex-row flex-wrap px-[16px] pt-[9px]" style={{ gap: 6 }}>
                  {activeOptions.map((o) => (
                    <OptionChip key={o.id} icon={o.icon} label={o.label} text={o.text} active onPress={() => runOption(o.id)} />
                  ))}
                </View>
              ) : null}
              {/* 「そのほか」：投稿の設定を、説明つきの一覧で（札を横に並べると、はみ出して切れていた。2026-11-19 案B） */}
              {moreOpen ? (
                <View className="pt-[4px]" accessibilityLabel={t("投稿の設定")}>
                  {/* 見出しは「かざる・あそぶ」と同じ形（小さな sub の太字）。左端は本文・行のアイコンと同じ 16 */}
                  <View className="flex-row items-center px-[16px] pb-[2px] pt-[6px]">
                    <Txt testID="compose-more-title" tone="sub" accessibilityRole="header" className="flex-1 text-[13px] font-bold">{t("投稿の設定")}</Txt>
                    <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={12} onPress={() => setMoreOpen(false)}>
                      <Icon name="chevron-down" size={20} tone="sub" />
                    </Pressable>
                  </View>
                  {options.map((o) => (
                    <OptionRow
                      key={o.id}
                      icon={o.icon}
                      label={o.label}
                      title={o.title}
                      hint={o.hint}
                      text={o.text}
                      active={o.active}
                      kind={o.kind}
                      onPress={() => {
                        setMoreOpen(false);
                        runOption(o.id);
                      }}
                    />
                  ))}
                  {/* 下書き・予約の一覧へ（上の札は本文が空のときしか出ないので、打ちはじめたあともここから開ける） */}
                  {draftCount > 0 ? (
                    <MoreLink
                      icon="draft"
                      label={t("下書き {n} 件", { n: draftCount })}
                      onPress={() => {
                        setMoreOpen(false);
                        // 書きかけのまま一覧を重ねると、同じ下書きを 2 つの画面で開けてしまい、
                        // あとで閉じたほうが古い中身で上書きする。いまの画面は閉じて（閉じるときに保存される）一覧へ
                        router.replace("/drafts");
                      }}
                    />
                  ) : null}
                  {scheduledCount > 0 ? (
                    <MoreLink
                      icon="clock"
                      label={t("予約 {n} 件", { n: scheduledCount })}
                      onPress={() => {
                        setMoreOpen(false);
                        router.push("/scheduled");
                      }}
                    />
                  ) : null}
                  {playOpen ? (
                    <>
                      <Txt tone="sub" accessibilityRole="header" className="px-[16px] pt-[10px] text-[13px] font-bold">
                        {t("かざる・あそぶ")}
                      </Txt>
                      <View className="flex-row flex-wrap px-[16px] pb-[4px] pt-[6px]" style={{ gap: 6 }}>
                        <ZapSplitChip split={zapSplit} author={authorPubkey} />
                        <DrawPlayTools place="row" att={att} owner={authorPubkey} Tool={OptionChip} />
                        <DrawPlayTools place="chips" att={att} owner={authorPubkey} Tool={OptionChip} />
                        {plays.chips.map((c) => (
                          <OptionChip key={c.id} icon={c.icon} label={c.label} text={c.text} active={c.active} onPress={c.onPress} />
                        ))}
                      </View>
                    </>
                  ) : (
                    <MoreLink icon="smile" label={t("かざる・あそぶ")} onPress={() => setShowPlay(true)} />
                  )}
                </View>
              ) : null}
              <View className="flex-row items-center gap-[2px] py-[8px] pl-[6px] pr-[10px]">
                <LabeledTool icon="image-plus" label={t("画像・動画を添付")} short={t("写真")} active={uploading > 0} onPress={() => void attach()} />
                <LabeledTool icon="at" label={t("メンションを入れる")} short={t("メンション")} onPress={insertAt} />
                <LabeledTool icon="pencil" label={t("落書き")} short={t("落書き")} active={drawing} onPress={() => setDrawing(true)} />
                <LabeledTool
                  icon="sliders"
                  label={t("そのほかの道具")}
                  short={t("そのほか")}
                  active={moreOpen}
                  badge={activeOptions.length || undefined}
                  onPress={() => {
                    feedback.tap();
                    // 開くときはキーボードをしまう（キーボードの上に一覧を出すと、小さな iPhone では入りきらない）
                    if (!moreOpen) Keyboard.dismiss();
                    setMoreOpen((v) => !v);
                  }}
                />
                <View className="flex-1" />
                {/* 文字数の輪（X のように）。連投に分けられる長さに近づくと色が変わり、こえるとぽんと弾む */}
                {/* 送るボタンとくっつかないよう、輪の右に少しあける */}
                {chars > 0 ? (
                  <View style={{ marginRight: 6 }}>
                    <CharRing chars={chars} parts={threadCount} />
                  </View>
                ) : null}
              <Button
                // 見える名前は短く（道具の名前と並べても 375 の幅に収まるように）、読み上げは今までの名前
                accessibilityLabel={sendLabel}
                label={sendLabel === t("のろしを上げる") ? tc("send", "投稿する") : sendLabel}
                icon={sendAt ? "clock" : "flame"}
                variant="primary"
                size="md"
                disabled={busy}
                // ダークでは半透明のオレンジに暗いシートが透けて濁るので、少し濃く残す（地と暗い文字の差を保つ）
                style={cannotPost && !busy ? { opacity: light ? 0.5 : 0.62 } : undefined}
                onPress={() => {
                  if (!cannotPost) return void submit();
                  // 押せない理由は、押したときに知らせる
                  toast(
                    (isReply && !replyTo) || (isQuote && !quoted)
                        ? t("返信先の投稿がまだ読み込めていません")
                        : isCommunity && !community
                          ? t("コミュニティを読み込み中です")
                          : !pollReady
                            ? pollDupes.size > 0
                              ? t("同じ選択肢が 2 つあります。どちらかを変えてください")
                              : t("投票の選択肢を 2 つ以上入れてください")
                            : t("本文を入れてください"),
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
          // iPhone ではシート（下へはらって閉じる画面）なので、左上は「×」（重ねて開いた画面の「＜」と見分ける）
          closeIcon="close"
          onClose={() => {
            // 写真だけでも下書きに残る。知らせから一覧へ行ける
            if ((text.trim() || media.length > 0) && !sent.current)
              toast(t("下書きを保存しました"), "ok", { action: { label: t("下書きを見る"), onPress: () => router.push("/drafts") } });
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
                  <Squish accessibilityRole="button" accessibilityLabel={t("下書き {n} 件を開く", { n: draftCount })} onPress={() => router.push("/drafts")} className="flex-1">
                    <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                      <Icon name="draft" size={15} tone="accent" />
                      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                        {t("下書き {n} 件", { n: draftCount })}
                      </Txt>
                      <Icon name="chevron-right" size={14} tone="accent" />
                    </View>
                  </Squish>
                ) : null}
                {scheduledCount > 0 ? (
                  <Squish accessibilityRole="button" accessibilityLabel={t("予約 {n} 件を開く", { n: scheduledCount })} onPress={() => router.push("/scheduled")} className="flex-1">
                    <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
                      <Icon name="clock" size={15} tone="accent" />
                      <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                        {t("予約 {n} 件", { n: scheduledCount })}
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
                  {t("本文はリンクから入ったものです。中身を確かめてから上げてください")}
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
                        ? t("[ 返信先が見つかりません ]")
                        : t("読み込み中…")}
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
                  ? t("投稿するアカウントを選ぶ")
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
                    {other ? t("ほかのアカウントで投稿") : t(SIGNER_LABEL[mode])}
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
                    {t("切り替え")}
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
                onChangeText={(typed) => {
                  // 遊びの札が、打てる文字をしぼることがある（絵文字だけ・21 文字まで）
                  const next = plays.filter(typed, text);
                  setCursor(cursorAfterEdit(text, next));
                  setText(next);
                }}
                selection={forcedSelection}
                onSelectionChange={(e) => {
                  setCursor(e.nativeEvent.selection.end);
                  if (forcedSelection) setForcedSelection(undefined);
                }}
                placeholder={
                  isReply
                    ? t("返信を書く")
                    : isQuote
                      ? t("ひとこと添える")
                      : t("いまどうしてる？")
                }
                placeholderTextColor={colors.sub}
                selectionColor={colors.accent}
                // アプリをダークにして端末がライトのとき、キーボードだけ白く浮かないように
                keyboardAppearance={light ? "light" : "dark"}
                // 本文の文字（BodyText）と同じ上限まで（入力だけ大きくなりすぎない）
                maxFontSizeMultiplier={BODY_MAX_SCALE}
                accessibilityLabel={isReply ? t("返信の本文") : t("投稿の本文")}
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
                    {t("引用する投稿")}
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
      {/* 落書き：描き終えたら PNG にして添付に足す（置き場所に上げるのは添付の道筋）。返信では、返信先の画像かカードの上に描ける */}
      <DrawPad
        visible={drawing}
        target={drawTarget}
        owner={authorPubkey}
        onClose={() => setDrawing(false)}
        onDone={(m) => {
          setDrawing(false);
          att.add([m]);
        }}
      />
      {/* いっしょに書いた人を選ぶ画面（共同投稿） */}
      <CollabPickerHost state={collab} author={authorPubkey} />
      {/* iPhone ではこの画面がシートになるので、メニューと知らせの置き場は ScreenFrame がこの中にも置く（hostStack.ts） */}
    </ScreenFrame>
  );
}
