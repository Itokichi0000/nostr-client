import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { Enter } from "@/components/Enter";
import { MOTION, Squish, staggerDelay } from "@/components/motion";
import { ConversationAvatar, groupReactions, useConversationName, useMembers, type ReactionGroup } from "@/components/dm/DmParts";
import { TextField } from "@/components/TextField";
import { chooseSendTime, formatSendTime } from "@/components/SendTimePicker";
import { EmptyState } from "@/components/Placeholders";
import { EmojiPicker, resolveChoice, type EmojiChoice } from "@/components/EmojiPicker";
import { emojiAddItem } from "@/components/emoji/addEmojiSheet";
import { AnnouncementBar, SystemLine } from "@/components/dm/ChatExtras";
import { openConvMuteMenu } from "@/components/dm/convMuteMenu";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { closeSheet, openSheet, type SheetItem } from "@/components/overlay/ActionSheet";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { explainReadonly } from "@/components/note/noteMenu";
import { announce, feedback } from "@/lib/feedback";
import { clockTime, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { mediaFromFiles, pickMedia, type PickedMedia } from "@/lib/upload";
import { DrawPad, type DrawTarget } from "@/components/draw/DrawPad";
import { Alert } from "@/lib/alert";
import { useAccount, useCanSign } from "@/nostr/account";
import { markRead, peerUnread, prepareDm, readMark, reactDm, sendDm, sendDmMedia, useDmStore } from "@/nostr/dm/store";
import { announceMessage, editMessage, unsendMessage, votePoll } from "@/nostr/dm/chatActions";
import { chatState, isQuiet, isSystem, mentionsMe, resolveMentions, tallyOf } from "@/nostr/dm/extras";
import type { DmMessage } from "@/nostr/dm/types";
import { removeForMe, setMutedConv, setPinned, setPinnedMessage, setStarred, useConvPrefs } from "@/nostr/dm/convPrefs";
import { isGroupKey } from "@/nostr/dm/wrap";
import { scheduleDm } from "@/nostr/schedule";
import { useMutedPubkeys } from "@/nostr/mute";
import { useStrangerCheck } from "@/nostr/shield";
import { stampByShortcode } from "@/nostr/stamps";
import { canCopyImage } from "@/lib/clipboardImage";
import { canShareFile } from "@/lib/share";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { useTheme, SkinArea } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { goBack } from "@/lib/nav";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { isEnglish, t } from "@/i18n";
import { MessageRow, type BubbleActions } from "@/components/dm/chat/Bubble";
import { ChatIntro, OPENERS, PinnedBar, ScheduledNote, UnreadLine } from "@/components/dm/chat/ChatParts";
import { Composer, MAX_STAGED, QUICK_HEART, type ComposerHandle } from "@/components/dm/chat/Composer";
import { ForwardTargets } from "@/components/dm/chat/ForwardTargets";
import { MediaGrid } from "@/components/dm/chat/MediaGrid";
import { copyMessageImage, imageOf, previewText, QUICK_REACTIONS, searchMessages, shareMessageMedia, StampStrip, stampOf, TAPBACK_GROW } from "@/components/dm/chat/messageActions";

/** head・tail：同じ人が続けて送ったまとまりの最初と最後（吹き出しの角・アイコン・時刻をまとまりごとに出す） */
type Row =
  | { kind: "date"; key: string; label: string }
  | { kind: "time"; key: string; label: string }
  | { kind: "unread"; key: string }
  | { kind: "system"; key: string; m: DmMessage }
  | { kind: "msg"; key: string; m: DmMessage; head: boolean; tail: boolean };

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

const rowKey = (r: Row) => r.key;
const LIST_PADDING = { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 14 };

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

/** グループの名前を変える（次に送るメッセージから参加者に伝わる） */

/** 画面ごとの見た目（設定 → 色と投稿の見た目 → 画面ごと）。「シンプル」なら着せ替えの飾りを付けない */
export default function DmChatScreen() {
  return (
    <SkinArea area="dm">
      <DmChatScreenInner />
    </SkinArea>
  );
}
