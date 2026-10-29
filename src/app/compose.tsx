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
import { DashedLine } from "@/components/DashedLine";
import { DeliveryView } from "@/components/Delivery";
import { EmojiPicker } from "@/components/EmojiPicker";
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
  getDraft,
  newDraftId,
  removeDraft,
  saveDraft,
  useDrafts,
} from "@/lib/drafts";
import { goBack } from "@/lib/nav";
import { sendWithUndo } from "@/components/compose/undoSend";
import { useHomeDigest } from "@/components/home/homeDigest";
import { hashtagCandidates, hashtagQuery, rememberHashtags, tagsInEvents, useUsedHashtags } from "@/lib/hashtagHistory";
import { usePrefs } from "@/lib/prefs";
import { imetaTag, pickMedia } from "@/lib/upload";
import { numberThread, splitThread, THREAD_CHUNK } from "@/lib/thread";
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
  searchDirectory,
  usePreloadProfiles,
  type DirectoryEntry,
} from "@/nostr/directory";
import { useNote } from "@/nostr/eventCache";
import { useFollowedTags, useMyLists } from "@/nostr/lists";
import { AttachmentStrip, useAttachments, useWebFileDrop } from "@/components/compose/Attachments";
import { Handle } from "@/components/Handle";
import { ensureStampUrl, STAMPS } from "@/nostr/stamps";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";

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

/** 投稿作成の下の小さな四角いボタン */
function ToolButton({
  icon,
  label,
  short,
  active,
  onPress,
}: {
  icon: IconName;
  label: string;
  /** 広い画面で、絵の横に出す短い名前 */
  short?: string;
  active?: boolean;
  onPress: () => void;
}) {
  if (short)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: !!active }}
        onPress={onPress}
        className={`h-[34px] flex-row items-center gap-[6px] rounded-full px-[11px] ${active ? "bg-accent" : "bg-chip"}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        <Icon name={icon} size={16} tone={active ? "panel" : "fg"} />
        <Txt tone={active ? "panel" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
          {short}
        </Txt>
      </Pressable>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active }}
      hitSlop={6}
      onPress={onPress}
      // 絵だけではわかりにくいので、長押しで名前を出す
      onLongPress={() => toast(label)}
      className={`h-[38px] w-[38px] items-center justify-center rounded-full ${active ? "bg-accent" : "bg-chip"}`}
    >
      <Icon name={icon} size={19} tone={active ? "panel" : "fg"} />
    </Pressable>
  );
}

function Suggestion({
  entry,
  onPick,
}: {
  entry: DirectoryEntry;
  onPick: (e: DirectoryEntry) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.name} をメンション`}
      onPress={() => onPick(entry)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row items-center gap-[8px] px-[12px] py-[8px]"
    >
      <Avatar pubkey={entry.pubkey} size={24} />
      <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
        {entry.name}
      </Txt>
      {entry.nip05 ? <Handle pubkey={entry.pubkey} nip05={entry.nip05} /> : null}
    </Pressable>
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
        <Pressable
          key={t}
          accessibilityRole="button"
          accessibilityLabel={`#${t} を入れる`}
          onPress={() => onPick(t)}
          className="rounded-full bg-chip px-[12px] py-[6px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Txt tone="accent" className="text-[14px] font-bold">
            #{t}
          </Txt>
        </Pressable>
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

export default function ComposeScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{
    reply?: string;
    quote?: string;
    text?: string;
    community?: string;
    draft?: string;
    rewrite?: string;
  }>();
  const me = useAccount((s) => s.pubkey);
  // 署名できるアカウントがいくつかあれば、切り替えずにほかのアカウントで投稿できる
  const signingAccounts = useAccounts().filter((a) => a.mode !== "readonly");
  const signers = useNDKSessionSigners();
  const profiles = useUserProfilesStore((s) => s.profiles);
  const [asPubkey, setAsPubkey] = useState(me);
  const author =
    signingAccounts.find((a) => a.pubkey === asPubkey) ??
    signingAccounts.find((a) => a.pubkey === me);
  const authorPubkey = author?.pubkey ?? me;
  const myProfile = useProfileValue(authorPubkey ?? undefined);
  const mode = author?.mode ?? "readonly";
  const other = !!authorPubkey && authorPubkey !== me;
  const replyTo = useNote(params.reply);
  const quoted = useNote(params.quote);
  const isReply = !!params.reply;
  const isQuote = !!params.quote;
  // 書き直す（自分の投稿を消して、新しく上げ直す。Nostr には編集の仕組みがないため）
  const rewriteOf = useNote(params.rewrite);
  const isRewrite = !!params.rewrite;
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
    () => getDraft(key) ?? { text: "", mentions: [] as [string, string][], media: undefined },
  );
  const draftCount = useDrafts(
    (s) => s.drafts.filter((d) => !d.reply && !d.quote && d.id !== key).length,
  );
  // 予約した投稿・DM の数（一覧はここから開く。メニューには置いていない）
  const scheduledCount = useSchedule((s) => s.items.filter((i) => i.owner === me).length);
  // 本文がリンク（satsosnostr:// や /compose?text=）から入ったときは、そのことを出す（知らずに送らないように）
  const [fromLink] = useState(
    () => typeof params.text === "string" && params.text.length > 0,
  );
  const [text, setText] = useState(() => params.text ?? draft.text);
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
  const [cursor, setCursor] = useState(text.length);
  // 候補を入れた直後だけカーソルの位置を指定する（常に指定すると iOS で入力中にカーソルがちらつく）
  const [forcedSelection, setForcedSelection] = useState<
    { start: number; end: number } | undefined
  >();
  const [busy, setBusy] = useState(false);
  // 送っている間の、リレーごとの届き具合
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [deliveryDone, setDeliveryDone] = useState(false);
  // 絵文字の一覧を開いているか、閲覧注意（NIP-36）を付けるか（付けるときは理由。空でもよい）
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const customEmojis = useMyLists((st) => st.emojis);
  // 添付（写真・動画）。選んだらすぐ手元の絵を出し、裏で置く。本文には URL を入れない
  const mediaServer = usePrefs((st) => st.mediaServer);
  const att = useAttachments(mediaServer, draft.media ?? []);
  const uploading = att.uploading;
  const media = att.done;
  const dropping = useWebFileDrop(att.add);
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
    return () => {
      alive.current = false;
    };
  }, []);
  const leave = () => {
    if (alive.current) goBack();
  };

  const follows = useFollows();
  usePreloadProfiles(follows);
  const profileCount = useUserProfilesStore((s) => s.profiles.size);
  const query = mentionQuery(text, cursor);
  // 「#」に続けて打つと、使ったタグ・フォローしているタグ・ホームで見かけるタグを候補に出す
  const tagQuery = query === null ? hashtagQuery(text, cursor) : null;
  const usedTags = useUsedHashtags((s) => s.tags);
  const followedTags = useFollowedTags();
  const digest = useHomeDigest((s) => s.events);
  const tagging = tagQuery !== null;
  const seenTags = useMemo(() => (tagging ? tagsInEvents(digest) : []), [tagging, digest]);
  const tagSuggestions = useMemo(
    () => (tagQuery === null ? [] : hashtagCandidates(tagQuery, [usedTags, followedTags, seenTags])),
    [tagQuery, usedTags, followedTags, seenTags],
  );
  const suggestions = useMemo(
    () => (query === null ? [] : searchDirectory(query, follows, 6)),
    // 名簿が増えたら候補を出し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profileCount],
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
  useEffect(() => {
    latestMedia.current = media;
  });
  useEffect(() => {
    latest.current = text;
    const id = setTimeout(() => {
      if (!sent.current)
        saveDraft({
          id: key,
          text,
          mentions: [...mentions.current],
          media: latestMedia.current,
          ...draftMeta,
        });
    }, 400);
    return () => clearTimeout(id);
  }, [text, key, draftMeta, media.length]);
  // 閉じたときは待たずにすぐ保存する（閉じる直前に打った文も残す）
  useEffect(() => {
    const draftMentions = mentions.current;
    return () => {
      if (!sent.current)
        saveDraft({
          id: key,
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
    const next = `${before}${label} ${text.slice(cursor)}`;
    const at = before.length + label.length + 1;
    setText(next);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    feedback.tap();
    input.current?.focus();
  };

  /**
   * カーソルの位置に文字を入れる。iPhone・Android で絵文字の一覧から入れるときは入力欄に戻らない
   * （iPhone では入力欄に戻るとキーボードが出て、絵文字の一覧と重なり本文が見えなくなる）
   */
  const insertText = (add: string, focus = true) => {
    const at = cursor + add.length;
    setText(`${text.slice(0, cursor)}${add}${text.slice(cursor)}`);
    setCursor(at);
    setForcedSelection({ start: at, end: at });
    if (focus) input.current?.focus();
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
  const pollReady = !pollOn || pollLabels.length >= 2;

  const submit = async () => {
    if (busy || (!text.trim() && !isQuote && media.length === 0)) return;
    if (
      (isReply && !replyTo) ||
      (isQuote && !quoted) ||
      (isCommunity && !community)
    )
      return;
    if (!pollReady) {
      toast("投票の選択肢を 2 つ以上入れてください", "error");
      return;
    }
    setBusy(true);
    // 押した瞬間に「送った」の手ごたえと音。届いたら「届いた」の手ごたえ（feedback.sent）、届かなければ「ブブッ」
    feedback.send();
    try {
      // 添付の URL は本文の最後に足す（連投では 1 つ目に）
      const urls = media.map((m) => m.url).join("\n");
      const withMedia = (t: string) => (urls ? `${t.trimEnd()}${t.trim() ? "\n" : ""}${urls}` : t);
      const textBody = body();
      const content = withMedia(textBody);
      const tags: string[][] = [];
      // 本文に入っているカスタム絵文字（:shortcode:）の画像を NIP-30 のタグで添える
      // のろしスタンプは、本文に入っていれば画像の置き場所を用意して添える
      const emojiDone = new Set<string>();
      for (const st of STAMPS) {
        if (!content.includes(`:${st.shortcode}:`)) continue;
        tags.push(["emoji", st.shortcode, await ensureStampUrl(st)]);
        emojiDone.add(st.shortcode);
      }
      for (const e of customEmojis) {
        if (!content.includes(`:${e.shortcode}:`) || emojiDone.has(e.shortcode))
          continue;
        tags.push(["emoji", e.shortcode, e.url]);
        emojiDone.add(e.shortcode);
      }
      for (const m of media)
        if (content.includes(m.url)) tags.push(imetaTag(m));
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
      const kind = pollOn
        ? POLL_KIND
        : community
          ? NDKKind.GenericReply
          : NDKKind.Text;
      const signer = other ? signers.get(authorPubkey!) : undefined;
      // 連投：分けた投稿を、ひとつ前の投稿への返信としてつなげて上げる（投票・コミュニティは分けない）
      const parts =
        threaded && !pollOn && !community
          ? numberThread(splitThread(textBody)).map((p, i) => (i === 0 ? withMedia(p) : p))
          : [content];
      const as = other ? `${displayName(myProfile, authorPubkey!)} として` : "";

      // 使ったタグは、次から「#」の候補に出す
      rememberHashtags(content);
      if (sendAt) {
        // 予約送信：いま署名だけして、この端末に置いておく（時刻は送る時刻。連投は 1 秒ずつずらして順番を保つ）
        const events: NDKEvent[] = [];
        let prev: NDKEvent | undefined = replyTo ?? undefined;
        for (const [i, part] of parts.entries()) {
          const own =
            parts.length === 1 ? tags : tags.filter((t) => tagBelongs(t, part));
          prev = await signNote(part, prev, own, signer, sendAt + i, kind);
          events.push(prev);
        }
        scheduleNotes(authorPubkey!, events, sendAt, content);
        sent.current = true;
        removeDraft(key);
        feedback.sent();
        toast(`${as}${formatSendTime(sendAt)} に上げます`);
        leave();
        return;
      }

      // 送信の取り消し：1 つだけの投稿は、署名だけして画面を閉じ、数秒待ってから上げる（連投・書き直しはすぐ上げる）
      if (usePrefs.getState().undoSend && parts.length === 1 && !rewriteOf) {
        const event = await signNote(content, replyTo ?? undefined, tags, signer, undefined, kind);
        // 上がるまでは下書きを残す（取り消したら、そこから開き直せる）
        saveDraft({ id: key, text, mentions: [...mentions.current], media, ...draftMeta });
        sent.current = true;
        const what = pollOn ? "投票" : isReply ? "返信" : "のろし";
        sendWithUndo(event, {
          replyTo: replyTo ?? undefined,
          waiting: `${as}${what}を上げます…`,
          done: pollOn ? `${as}投票を上げました` : isReply ? `${as}返信しました` : `${as}のろしを上げました`,
          draftKey: key,
          reopen: { draft: key, ...draftMeta },
        });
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
        prev = await publishNote(part, prev, own, setDelivery, signer, kind);
      }
      sent.current = true;
      removeDraft(key);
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

  const chooseAuthor = () =>
    openSheet({
      title: "投稿するアカウント",
      items: signingAccounts.map((a) => ({
        label: displayName(profiles.get(a.pubkey), a.pubkey),
        icon:
          a.pubkey === authorPubkey ? ("check" as const) : ("user" as const),
        tone: a.pubkey === authorPubkey ? ("accent" as const) : undefined,
        hint: `${SIGNER_LABEL[a.mode]}${a.pubkey === me ? "・使用中" : ""}`,
        onPress: () => setAsPubkey(a.pubkey),
      })),
    });

  const [focused, setFocused] = useState(false);
  // 連投：長い文は、分けてつなげて上げられる
  const [threadOn, setThreadOn] = useState(false);
  const threadCount = useMemo(
    () => ([...text].length > THREAD_CHUNK ? splitThread(text).length : 1),
    [text],
  );
  const threaded = threadOn && threadCount > 1;
  const keyboardInset = useKeyboardInset();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  // スマホの幅では、道具を「のろしを上げる」と同じ段に並べると重なって隠れるので、道具の段と送る段に分ける
  const compactTools = windowWidth < 560;
  // 道具の段の幅（入るだけ並べ、入らない分は「そのほかの道具」にまとめる）
  const [toolsWidth, setToolsWidth] = useState(0);
  // スマホの幅では、投票・絵文字・閲覧注意の欄も入力欄と同じスクロールの中に置き（キーボードの下に隠れて届かなくならないように）、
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
    uploading > 0 ||
    (!text.trim() && !isQuote && media.length === 0) ||
    (isReply && !replyTo) ||
    (isQuote && !quoted) ||
    (isCommunity && !community) ||
    !pollReady;
  /** 投稿の道具。main：スマホの幅でも下に並べるもの（ほかは「そのほかの道具」にまとめる） */
  type ToolId = "attach" | "emoji" | "mention" | "poll" | "warning" | "expire" | "schedule" | "live";
  type Tool = { id: ToolId; icon: IconName; label: string; hint?: string; active?: boolean; main?: boolean };
  /** 広い画面で道具の絵の横に出す短い名前 */
  const SHORT: Record<ToolId, string> = { attach: "写真", emoji: "絵文字", mention: "メンション", poll: "投票", warning: "閲覧注意", expire: "消える", schedule: "予約", live: "ライブ" };
  const tools: Tool[] = [
    { id: "attach", icon: "image-plus", label: "画像・動画を添付", active: uploading > 0, main: true },
    { id: "emoji", icon: "smile", label: "カスタム絵文字", active: emojiOpen, main: true },
    { id: "mention", icon: "at", label: "メンションを入れる", main: true },
    ...(!isReply && !isQuote && !isCommunity && !isRewrite
      ? [{ id: "poll" as const, icon: "poll" as const, label: "投票を作る", hint: "選択肢から選んでもらう", active: pollOn }]
      : []),
    { id: "warning", icon: "eye-off", label: "閲覧注意を付ける", hint: "本文をたたんで、理由を出す", active: warning !== null },
    { id: "expire", icon: "hourglass", label: "消える投稿にする", hint: "決めた時間がたつと見えなくなる", active: !!expireSec },
    // 予約して送る・ライブ配信は、スマホの幅でも下に並べる（「そのほかの道具」の奥に入れない）
    ...(!isRewrite
      ? [{ id: "schedule" as const, icon: "clock" as const, label: "予約して送る", hint: sendAt ? "押すと予約をやめる" : "決めた時刻に送る", active: !!sendAt, main: true }]
      : []),
    ...(!isReply && !isQuote && !isCommunity && !isRewrite
      ? [{ id: "live" as const, icon: "live" as const, label: "ライブ配信", hint: "配信を Nostr で知らせる（NIP-53）", main: true }]
      : []),
  ];
  const runTool = (id: ToolId) => {
    switch (id) {
      case "attach":
        return attach();
      case "emoji":
        // 小さな画面では、キーボードと絵文字の一覧で本文が見えなくなるので、キーボードはしまう
        if (!emojiOpen) {
          Keyboard.dismiss();
          reveal("emoji");
        }
        return setEmojiOpen((v) => !v);
      case "mention":
        return insertAt();
      case "poll":
        if (!pollOn) reveal("poll");
        return setPollOn((v) => !v);
      case "warning":
        if (warning === null) reveal("warning");
        return setWarning((w) => (w === null ? "" : null));
      case "expire":
        return chooseExpire();
      case "schedule":
        return sendAt ? setSendAt(null) : chooseSendTime({}, (at) => setSendAt(at));
      case "live":
        return router.replace("/live-new");
    }
  };
  // 並べる順：main のもの → ほか。入る数は道具の段の幅から（1 つ 38 と間 6）
  const ordered = [...tools.filter((t) => t.main), ...tools.filter((t) => !t.main)];
  // 広い画面は名前つき（1 つの幅は名前の長さで変わる）、スマホの幅は絵だけ（1 つ 38 と間 6）
  const toolW = (t: Tool) => (compactTools ? 44 : 22 + 16 + 6 + [...SHORT[t.id]].length * 13 + 6);
  const fitCount = (width: number) => {
    // 全部入るなら全部。入らなければ「そのほか」（44）のぶんをあけて、入るだけ（fits - 1 個を並べる）
    if (ordered.reduce((n, t) => n + toolW(t), 0) <= width + 6) return ordered.length;
    let used = 44;
    let n = 0;
    while (n < ordered.length && used + toolW(ordered[n]) <= width + 6) used += toolW(ordered[n++]);
    return n + 1;
  };
  const fits = toolsWidth > 0 ? Math.max(2, fitCount(toolsWidth)) : compactTools ? Math.floor((windowWidth - 18) / 44) : ordered.length;
  const overflow = ordered.length > fits;
  const mainTools = overflow ? ordered.slice(0, fits - 1) : ordered;
  const moreTools = overflow ? ordered.slice(fits - 1) : [];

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

  // 下の段（候補・添付・絵文字・閲覧注意・投票・予約・連投・文字数・道具と送るボタン）。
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
  // 添付・絵文字・閲覧注意・投票・予約・連投・文字数。スマホの幅では入力欄と同じスクロールの中に置く
  const extras = (
    <>
          <AttachmentStrip att={att} />
          {dropping ? (
            <View className="absolute inset-0 items-center justify-center rounded-[20px] bg-soft" style={{ borderWidth: 2, borderStyle: "dashed", borderColor: colors.accent, opacity: 0.95 }} pointerEvents="none">
              <Icon name="image-plus" size={34} tone="accent" />
              <Txt tone="accent" className="pt-[6px] text-[15px] font-bold">
                ここに落とすと添付します
              </Txt>
            </View>
          ) : null}
          {emojiOpen ? (
            <View className="border-t border-line bg-panel pt-[8px]" onLayout={spot("emoji")}>
              <EmojiPicker
                // 絵文字を探す欄を打っているあいだは、キーボードの上に収まる高さにする
                height={keyboardInset > 0 && compactTools ? 170 : Math.min(300, Math.round(windowHeight * 0.38))}
                onPick={(c) => {
                  usePrefs
                    .getState()
                    .pushRecentEmoji({ label: c.label, url: c.custom?.url });
                  // パソコンは入力欄に戻す（キーボードが画面を覆わないので、そのまま続きを打てる）
                  insertText(c.label === "+" ? "❤️" : c.label, Platform.OS === "web");
                }}
              />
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
                      onFocus={() => reveal("poll", `poll${i}`)}
                      value={o}
                      onChangeText={(v) =>
                        setPollOptions((list) =>
                          list.map((x, j) => (j === i ? v.slice(0, 80) : x)),
                        )
                      }
                      placeholder={`選択肢 ${i + 1}`}
                      accessibilityLabel={`選択肢 ${i + 1}`}
                    />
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
          {!delivery && (sendAt || expireSec) ? (
            <View className="flex-row flex-wrap gap-[6px] px-[12px] pb-[8px]">
              {sendAt ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${formatSendTime(sendAt)} に予約。押すと予約をやめる`}
                  onPress={() => setSendAt(null)}
                  className="flex-row items-center gap-[6px] rounded-full bg-soft px-[10px] py-[5px]"
                >
                  <Icon name="clock" size={13} tone="accent" />
                  <Txt tone="accent" className="text-[12px] font-bold">
                    {formatSendTime(sendAt)}（{untilText(sendAt)}）に予約
                  </Txt>
                  <Icon name="close" size={12} tone="accent" />
                </Pressable>
              ) : null}
              {expireSec ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="消える時間を変える"
                  onPress={chooseExpire}
                  className="flex-row items-center gap-[6px] rounded-full bg-chip px-[10px] py-[5px]"
                >
                  <Icon name="hourglass" size={13} tone="fg" />
                  <Txt className="text-[12px] font-bold">
                    {EXPIRE_CHOICES.find((c) => c.sec === expireSec)?.label}
                    で消える
                  </Txt>
                </Pressable>
              ) : null}
            </View>
          ) : null}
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
                ? `写真を置いています（${uploading}）…`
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
            <View
              className={`border-t border-line py-[10px] pl-[12px] pr-[12px] ${compactTools ? "gap-[10px]" : "flex-row items-center gap-[8px]"}`}
            >
              {/* 道具は入るだけ並べ、入らない分は「そのほか」のメニューにまとめる（横にはみ出して隠れないように）。スマホでは送るボタンの上の段 */}
              <View
                className={`flex-row items-center ${compactTools ? "" : "flex-1"}`}
                style={{ gap: 6 }}
                onLayout={(e) => setToolsWidth(Math.round(e.nativeEvent.layout.width))}
              >
                {mainTools.map((t) => (
                  <ToolButton key={t.id} icon={t.icon} label={t.label} short={compactTools ? undefined : SHORT[t.id]} active={t.active} onPress={() => runTool(t.id)} />
                ))}
                {moreTools.length > 0 ? (
                  <ToolButton
                    icon="more"
                    label="そのほかの道具"
                    active={moreTools.some((t) => t.active)}
                    onPress={() =>
                      openSheet({
                        title: "そのほかの道具",
                        items: moreTools.map((t) => ({
                          label: t.label,
                          icon: t.icon,
                          hint: t.hint,
                          tone: t.active ? ("accent" as const) : undefined,
                          onPress: () => runTool(t.id),
                        })),
                      })
                    }
                  />
                ) : null}
              </View>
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
                    uploading > 0
                      ? "写真を置き終わるまで待ってください"
                      : (isReply && !replyTo) || (isQuote && !quoted)
                        ? "返信先の投稿がまだ読み込めていません"
                        : isCommunity && !community
                          ? "コミュニティを読み込み中です"
                          : !pollReady
                            ? "投票の選択肢を 2 つ以上入れてください"
                            : "本文を入れてください",
                    "error",
                  );
                }}
              />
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`下書き ${draftCount} 件を開く`}
                    onPress={() => router.push("/drafts")}
                    className="flex-1 flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]"
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  >
                    <Icon name="draft" size={15} tone="accent" />
                    <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                      下書き {draftCount} 件
                    </Txt>
                    <Icon name="chevron-right" size={14} tone="accent" />
                  </Pressable>
                ) : null}
                {scheduledCount > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`予約 ${scheduledCount} 件を開く`}
                    onPress={() => router.push("/scheduled")}
                    className="flex-1 flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]"
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  >
                    <Icon name="clock" size={15} tone="accent" />
                    <Txt tone="accent" className="flex-1 text-[12.5px] font-bold" numberOfLines={1}>
                      予約 {scheduledCount} 件
                    </Txt>
                    <Icon name="chevron-right" size={14} tone="accent" />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {isRewrite ? (
              <View className="mx-[12px] mt-[10px] flex-row items-start gap-[8px] rounded-[14px] bg-soft px-[12px] py-[8px]">
                <Icon name="edit" size={14} tone="accent" />
                <Txt className="flex-1 text-[12px] leading-[17px]">
                  Nostr
                  の投稿は直せないので、新しく上げてから元の投稿を消します（元の投稿への反応は引き継がれません）
                </Txt>
              </View>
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
                    <NoteBody event={replyTo} showStats={false} />
                  ) : (
                    <Txt tone="sub" className="text-[12px]">
                      {replyTo === null
                        ? "[ 返信先が見つかりません ]"
                        : "読み込み中…"}
                    </Txt>
                  )}
                </View>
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
                <Txt tone={other ? "accent" : "sub"} className="text-[12px]">
                  {other ? "ほかのアカウントで投稿" : SIGNER_LABEL[mode]}
                </Txt>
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
            <View
              className="mx-[14px] mb-[10px] mt-[12px] flex-row rounded-[22px] rounded-tl-[8px] px-[16px] py-[14px]"
              style={{
                minHeight: isQuote ? 110 : compactTools ? 200 : 150,
                backgroundColor: focused ? colors.panel : colors.chip,
                // 光らせず、打っているあいだだけ淡い縁を付ける
                borderWidth: 1.5,
                borderColor: focused ? withAlpha(colors.accent, 0.55) : "transparent",
              }}
            >
              <TextInput
                underlineColorAndroid="transparent"
                onFocus={() => {
                  setFocused(true);
                  // スマホの幅で本文を打ち始めたら、絵文字の一覧はたたむ（キーボードと重なって本文が見えなくなる）
                  if (compactTools) setEmojiOpen(false);
                }}
                onBlur={() => setFocused(false)}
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
                  isReply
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
                  fontSize: 17,
                  lineHeight: 27,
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
      {/* iPhone ではこの画面がシートになるので、メニューと知らせの置き場は ScreenFrame がこの中にも置く（hostStack.ts） */}
    </ScreenFrame>
  );
}
