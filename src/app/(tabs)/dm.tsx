import { useFollows, useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useFocusEffect, useScrollToTop } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { DashedLine } from "@/components/DashedLine";
import { NoRelayState } from "@/components/NoteList";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { Icon } from "@/components/icons/Icon";
import { MarmotEntry } from "@/components/marmot/MarmotEntry";
import { SelfMemoEntry } from "@/components/dm/SelfMemoEntry";
import { Tag } from "@/components/Tag";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useAnyRelayConnected } from "@/hooks/useRelayCount";
import { RelativeTime } from "@/components/note/TimeStamp";
import { displayName, relativeTime } from "@/lib/format";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { signerAppName } from "@/lib/deviceWords";
import { resolvePubkey } from "@/nostr/actions";
import { useCanSign } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { ConversationAvatar, useConversationName } from "@/components/dm/DmParts";
import { LoadOlderDms } from "@/components/dm/LoadOlder";
import { hideConversation, loadDraft, setMarkedUnread, setMutedConv, setPinned, useConvPrefs } from "@/nostr/dm/convPrefs";
import { openConvMuteMenu } from "@/components/dm/convMuteMenu";
import { markRead, peerUnread, readMark, retryDms, useDmStore } from "@/nostr/dm/store";
import { isQuiet, isSystem, mentionsMe } from "@/nostr/dm/extras";
import { useScrollTopSignal } from "@/lib/scrollTopSignal";
import { openSheet } from "@/components/overlay/ActionSheet";
import { feedback } from "@/lib/feedback";
import type { DmMessage } from "@/nostr/dm/types";
import { isGroupKey } from "@/nostr/dm/wrap";
import { useMutedPubkeys } from "@/nostr/mute";
import { useDmRequestCheck } from "@/nostr/shield";
import { stampByShortcode } from "@/nostr/stamps";
import { useSkin, useTheme, SkinArea } from "@/theme/ThemeProvider";
import { CountBadge, Notice, RoundIconButton, usePopCard, usePopUnreadFill } from "@/components/skin/Pop";
import { ListGuard } from "@/components/ListGuard";
import { RefreshSmoke, refreshTint } from "@/components/RefreshSmoke";
import { RowPress } from "@/components/motion";
import { SwipeRow } from "@/components/SwipeRow";
import { Handle } from "@/components/Handle";
import { readableRefs } from "@/lib/content";
import { isEnglish, t, tc } from "@/i18n";

/** リレーが応えなくても、これだけ待ったら読み込み中の影をやめる（store の ready は EOSE 待ちなので、画面側で上限を置く） */
const READY_TIMEOUT_MS = 8000;
/** 行をはらったときの地の色（既読・未読は青、ピン留めは琥珀。アクセントの色を変えても変わらない） */
const SWIPE_READ = "#3b82f6";
const SWIPE_PIN = "#f59e0b";

/** 会話の長押し：ピン留め・通知・未読・非表示（どれもこの端末の中だけ） */
function openConversationMenu(peer: string, name: string, last: DmMessage, unread: number) {
  feedback.tap();
  const prefs = useConvPrefs.getState();
  const pinned = prefs.pinned.includes(peer);
  const muted = prefs.muted.includes(peer);
  openSheet({
    title: name,
    items: [
      {
        label: pinned ? t("ピン留めを外す") : t("上にピン留め"),
        icon: "pin",
        onPress: () => setPinned(peer, !pinned),
      },
      {
        label: muted ? t("通知を入れる") : t("通知を切る"),
        icon: muted ? "bell" : "mute",
        hint: muted ? undefined : t("1 時間・8 時間・1 週間・ずっとから選べます。音を鳴らさず、未読の数にも入れません"),
        onPress: () => (muted ? setMutedConv(peer, false) : openConvMuteMenu(peer)),
      },
      unread > 0
        ? { label: t("既読にする"), icon: "check", onPress: () => markRead(peer) }
        : {
            label: t("未読にする"),
            icon: "mail",
            onPress: () => setMarkedUnread(peer, true),
          },
      {
        label: t("一覧から外す"),
        icon: "eye-off",
        hint: t("新しいメッセージが来たら、また出ます（メッセージは消えません）"),
        onPress: () => hideConversation(peer, last.createdAt),
      },
    ],
  });
}

/** 読んでいないメッセージに、自分へのメンションがあるか */
function hasUnreadMention(list: DmMessage[], peer: string, owner: string | null): boolean {
  if (!owner) return false;
  const read = readMark(peer);
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.createdAt <= read) break;
    if (m.sender !== owner && !isQuiet(m) && mentionsMe(m.content, owner)) return true;
  }
  return false;
}

/** 一覧の 1 行分の会話 */
type ConvItem = { peer: string; last: DmMessage; latest: number; unread: number; mentioned: boolean; pinned: number; request: boolean };

/** 前に作った行（会話の配列ごと）。中身が同じなら同じものを渡す（一覧が、変わっていない行まで描き直さない） */
const convItems = new WeakMap<DmMessage[], ConvItem>();
function convItem(list: DmMessage[], fresh: ConvItem): ConvItem {
  const old = convItems.get(list);
  if (
    old &&
    old.peer === fresh.peer &&
    old.last === fresh.last &&
    old.unread === fresh.unread &&
    old.mentioned === fresh.mentioned &&
    old.pinned === fresh.pinned &&
    old.request === fresh.request
  )
    return old;
  convItems.set(list, fresh);
  return fresh;
}
const convKey = (c: ConvItem) => c.peer;

/** いちばん新しい、一覧に出すメッセージ（リアクション・自分の画面から消したものは飛ばす。新しい方から探す） */
function lastShown(list: DmMessage[], removed: Set<string>, muted: ReadonlySet<string>): DmMessage {
  // ミュートした人のメッセージ（グループの中）は、最後の行にも出さない
  for (let i = list.length - 1; i >= 0; i--) if (!isQuiet(list[i]) && !removed.has(list[i].id) && !muted.has(list[i].sender)) return list[i];
  return list[list.length - 1];
}

/** 会話の 1 行（中身が同じなら描き直さない。時刻の文字だけが 1 分ごとに変わる） */
const ConversationRow = memo(function ConversationRow({
  peer,
  last,
  unread,
  owner,
  mentioned,
}: {
  peer: string;
  last: DmMessage;
  unread: number;
  owner: string;
  mentioned?: boolean;
  /** 一覧に戻るたびに変わる（下書きを読み直す） */
  draftTick?: number;
}) {
  const pinned = useConvPrefs((s) => s.pinned.includes(peer));
  // ポップ：1 行ずつ、太い線とずらした影のカード（未読は淡い黄の地）
  const { pop, skin, chipLine } = useSkin();
  const unreadFill = usePopUnreadFill();
  const card = usePopCard({ fill: unread > 0 ? unreadFill : undefined });
  // 書きかけの下書きがあれば、最後のメッセージの代わりに「下書き：…」と出す（端末の中の下書き。一覧に戻るたびに読み直す。
  // 読むのはメモリの写し：convPrefs.ts）
  const draft = loadDraft(peer).replace(/\s+/g, " ").trim();
  const muted = useConvPrefs((s) => s.muted.includes(peer));
  const name = useConversationName(peer);
  const group = isGroupKey(peer);
  const sender = useProfileValue(group && last.sender !== owner ? last.sender : undefined);
  const mine = last.sender === owner;
  const prefix =
    last.status === "failed"
      ? t("送れませんでした: ")
      : last.status === "sending"
        ? t("送信中… ")
        : mine
          ? t("あなた: ")
          : group
            ? `${displayName(sender, last.sender)}: `
            : "";

  return (
    // 右へはらうと既読・未読（iPhone のメールと同じ向き）、左へはらうとピン留め
    <SwipeRow
      left={
        unread > 0
          ? { icon: "check", label: t("既読"), color: SWIPE_READ, onAction: () => markRead(peer) }
          : { icon: "mail", label: t("未読"), color: SWIPE_READ, onAction: () => setMarkedUnread(peer, true) }
      }
      right={{ icon: "pin", label: pinned ? tc("unpin", "外す") : t("ピン留め"), color: SWIPE_PIN, onAction: () => setPinned(peer, !pinned) }}
    >
    <RowPress
      onPress={() => router.push(`/dm/${peer}`)}
      onLongPress={() => openConversationMenu(peer, name, last, unread)}
      delayLongPress={400}
      accessibilityHint={t("長押しで、ピン留め・通知・未読・一覧から外す。右へはらうと既読・未読、左へはらうとピン留め")}
      className={`flex-row items-center gap-[12px] ${pop ? "px-[12px] py-[10px]" : "px-[16px] py-[9px]"}`}
      style={card ?? undefined}
      radius={card ? (card.borderRadius as number) : undefined}
      accessibilityRole="button"
      accessibilityLabel={t("{name}{unread}{mention}。{text}。{time}", { name, unread: unread > 0 ? t("、未読 {n}件", { n: unread }) : "", mention: mentioned ? t("、あなたへのメンションあり") : "", text: draft ? t("下書き：{text}", { text: draft.slice(0, 60) }) : `${prefix}${lastText(last).slice(0, 60)}`, time: relativeTime(last.createdAt) })}
    >
      {/* Messenger と同じく、大きなアイコン・名前・最後のひとことと時刻を 1 行に。未読は太字と右の印 */}
      <ConversationAvatar conv={peer} size={pop ? 52 : 56} border={unread > 0 ? "accent" : "line"} />
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[5px]">
          {group ? <Icon name="users" size={13} tone="sub" /> : null}
          <Txt className={`shrink text-[16px] ${unread > 0 ? "font-bold" : ""}`} numberOfLines={1}>
            {name}
          </Txt>
          {muted ? <Icon name="mute" size={12} tone="sub" /> : null}
          {pinned ? <Icon name="pin" size={12} tone="accent" /> : null}
        </View>
        <View className="flex-row items-center gap-[4px]">
          {last.proto === "nip04" ? <Tag kind="legacy" label={t("NIP-04 旧形式")} size={10} /> : null}
          {last.status === "failed" && !draft ? <Icon name="flag" size={13} tone="hot" /> : null}
          {draft ? (
            <Txt tone="sub" className="shrink text-[14px]" numberOfLines={1}>
              <Txt tone="accent" className="text-[14px] font-bold">
                {t("下書き：")}
              </Txt>
              {readableRefs(draft)}
            </Txt>
          ) : (
          <Txt
            tone={last.status === "failed" ? "hot" : unread > 0 ? "fg" : "sub"}
            className={`shrink text-[14px] ${unread > 0 ? "font-bold" : ""}`}
            numberOfLines={1}
          >
            {prefix}
            {lastText(last)}
          </Txt>
          )}
          <RelativeTime at={last.createdAt} prefix=" · " tone={unread > 0 && !muted ? "fg" : "sub"} className={`shrink-0 text-[14px] ${unread > 0 ? "font-bold" : ""}`} />
        </View>
      </View>
      {mentioned ? (
        // 通知を切った会話でも、メンションの印は目立たせる
        pop ? (
          <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: skin.hi.reply, borderWidth: chipLine, borderColor: skin.ink }}>
            <Icon name="at" size={13} color={skin.hi.hiText} weight={2.8} />
          </View>
        ) : (
          <View className="h-[22px] w-[22px] items-center justify-center rounded-full bg-accent">
            <Icon name="at" size={13} tone="panel" weight={2.6} />
          </View>
        )
      ) : null}
      {unread > 0 ? <CountBadge n={unread} muted={muted} /> : null}
    </RowPress>
    </SwipeRow>
  );
});

/** 一覧に出す 1 行分。スタンプだけのメッセージは「スタンプ」と出す */
/** 一覧に出す最後のメッセージ。写真・動画は種類を出す */
function lastText(m: DmMessage) {
  const mime = m.file?.mime ?? m.local?.mime;
  // 英語の画面では、グループの知らせ・投票の日本語の本文（ほかのアプリ向けの文）を出さない（日本語の画面はいままでどおり本文）
  if (isEnglish() && isSystem(m)) return t("グループの知らせ");
  if (isEnglish() && m.x?.poll) return `📊 ${m.x.poll.question}`;
  if (mime) return mime.startsWith("image/") ? t("📷 写真") : mime.startsWith("video/") ? t("🎬 動画") : t("📎 ファイル");
  return preview(m.content);
}

function preview(content: string) {
  const code = content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  if (code) return stampByShortcode(code) ? t("のろしスタンプ「{name}」", { name: t(stampByShortcode(code)!.label) }) : t("スタンプ");
  return readableRefs(content);
}

/** 新しい会話の宛先の候補（フォロー中の人から名前で探す） */
function RecipientRow({ pubkey, name, nip05 }: { pubkey: string; name: string; nip05?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} にメッセージ", { name })}
      onPress={() => router.push(`/dm/${pubkey}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="flex-row items-center gap-[10px] py-[6px]"
    >
      <Avatar pubkey={pubkey} size={28} />
      <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
        {name}
      </Txt>
      <Handle pubkey={pubkey} nip05={nip05} />
    </Pressable>
  );
}

function DmListScreenInner() {
  const canSign = useCanSign();
  // 一覧に要るものだけを見る（相手の DM 用リレー・開いている会話などが変わるたびに描き直さない）
  const state = useDmStore(
    useShallow((s) => ({ ready: s.ready, owner: s.owner, byPeer: s.byPeer, lastRead: s.lastRead, pending: s.pending, failed: s.failed })),
  );
  const muted = useMutedPubkeys();
  const relayCount = useAnyRelayConnected() ? 1 : 0;
  const { colors } = useTheme();
  const { pop, skin, chipLine } = useSkin();
  // 引っぱって更新したあいだだけくるくるを出す
  const [pulled, setPulled] = useState(false);
  // 読み込み中の影をいつまでも出さない（リレーにつながっていないと ready にならない）。アカウントごとに待つ
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  useEffect(() => {
    if (state.ready || !state.owner) return;
    const owner = state.owner;
    const id = setTimeout(() => setWaitedFor(owner), READY_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [state.ready, state.owner]);
  const settled = state.ready || (waitedFor !== null && waitedFor === state.owner);
  const [composing, setComposing] = useState(false);
  const listRef = useRef<FlashListRef<ConvItem>>(null);
  useScrollToTop(listRef);
  // 会話から戻ってきたら、書きかけの下書きを読み直す（一覧の「下書き：…」）
  const [draftTick, setDraftTick] = useState(0);
  useFocusEffect(useCallback(() => setDraftTick((t) => t + 1), []));
  // パソコンの左のメニューで「DM」をもう一度押したら先頭へ
  useScrollTopSignal(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }));
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const follows = useFollows();
  usePreloadProfiles(composing ? follows : []);
  // 宛先を探しているときだけ、名簿の人数を見る（ふだんは名前が届くたびに一覧ごと描き直さない）
  const profileCount = useUserProfilesStore((st) => (composing && target.trim() ? st.profiles.size : 0));
  const candidates = useMemo(
    () => (composing && target.trim() ? searchDirectory(target, follows, 6) : []),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [composing, target, follows, profileCount],
  );

  const conv = useConvPrefs();
  const [search, setSearch] = useState("");
  // 知らない人からの DM（リクエスト）は別の箱に（安全の設定）
  const isRequest = useDmRequestCheck();
  const [box, setBox] = useState<"main" | "requests">("main");
  const profilesForSearch = useUserProfilesStore((st) => (search.trim() ? st.profiles : null));
  const groupsForSearch = useDmStore((st) => (search.trim() ? st.groups : null));
  // 一覧は、会話・既読の位置・持ち主が変わったときだけ作り直す（読み込み中の数が変わるたびに作り直さない）
  const { byPeer, lastRead, owner } = state;
  const conversations = useMemo(() => {
    const removed = new Set(conv.removed);
    const q = search.trim().toLowerCase();
    const counted = { byPeer, lastRead, owner };
    return (
      Object.entries(byPeer)
        // ミュートした人との会話は出さない。グループは、ミュートした人しか話していないものを出さない
        // （ミュートされた人が、宛先にほかの人を足した「グループ」にして受信箱に入り込めないように）
        .filter(([peer, list]) => list.length > 0 && !muted.has(peer) && !(isGroupKey(peer) && list.every((m) => muted.has(m.sender))))
        .map(([peer, list]) => {
          const u = peerUnread(counted, peer, muted);
          return convItem(list, {
            peer,
            // 最後の行に出すのは、リアクションでも、自分の画面から消したものでもない、いちばん新しいもの
            last: lastShown(list, removed, muted),
            latest: list[list.length - 1].createdAt,
            unread: u.n,
            // 読んでいないメッセージに、自分へのメンション（@みんなを含む）があるか（LINE・Discord の「@」の印）
            mentioned: isGroupKey(peer) && hasUnreadMention(list, peer, owner),
            pinned: conv.pinned.indexOf(peer),
            request: isRequest(peer, !!owner && u.mine, list),
          });
        })
        // 一覧から外した会話は、そのあと新しいメッセージが来るまで出さない（探しているときは出す）
        .filter((c) => q || (conv.hidden[c.peer] ?? -1) < c.latest)
        .filter((c) => {
          if (!q) return true;
          const name = isGroupKey(c.peer) ? (groupsForSearch?.[c.peer]?.subject ?? "") : displayName(profilesForSearch?.get(c.peer), c.peer);
          return name.toLowerCase().includes(q) || c.last.content.toLowerCase().includes(q);
        })
        // ピン留めした会話を上に（あとから留めたものほど上）、ほかは新しい順
        .sort((a, b) => (a.pinned >= 0 || b.pinned >= 0 ? b.pinned - a.pinned : b.last.createdAt - a.last.createdAt))
    );
  }, [byPeer, lastRead, owner, muted, conv, search, profilesForSearch, groupsForSearch, isRequest]);
  const requests = useMemo(() => conversations.filter((c) => c.request), [conversations]);
  const renderItem = useCallback(
    ({ item }: { item: ConvItem }) => (
      <ConversationRow peer={item.peer} last={item.last} unread={item.unread} owner={owner ?? ""} mentioned={item.mentioned} draftTick={draftTick} />
    ),
    [owner, draftTick],
  );
  // 探しているときは両方から出す
  const shown = useMemo(
    () => (search.trim() ? conversations : conversations.filter((c) => (box === "requests" ? c.request : !c.request))),
    [conversations, box, search],
  );

  const openNew = async () => {
    setError(null);
    const pubkey = await resolvePubkey(target);
    if (!pubkey) {
      // npub や name@domain の形で打たれたものは、名前の一致で別の人を開かない（なりすまし対策）
      const looksLikeId = /^(nostr:)?(npub1|nprofile1)|^[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(target.trim());
      if (candidates[0] && !looksLikeId) {
        setComposing(false);
        setTarget("");
        router.push(`/dm/${candidates[0].pubkey}`);
        return;
      }
      setError(t("宛先が見つかりませんでした（名前・npub・name@domain で探せます）"));
      return;
    }
    setComposing(false);
    setTarget("");
    router.push(`/dm/${pubkey}`);
  };

  return (
    <View className="flex-1">
      <Window
        title={t("メッセージ")}
        right={
          canSign ? (
            pop ? (
              <View className="flex-row items-center gap-[10px] pr-[4px]">
                <RoundIconButton icon="award" label={t("スター付きのメッセージ")} onPress={() => router.push("/dm-starred")} size={34} />
                <RoundIconButton
                  icon={composing ? "close" : "edit"}
                  label={t("新しいメッセージ")}
                  onPress={() => setComposing((v) => !v)}
                  size={34}
                  style={composing ? { backgroundColor: skin.hi.tab } : undefined}
                />
              </View>
            ) : (
            <View className="flex-row items-center gap-[2px]">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("スター付きのメッセージ")}
              hitSlop={8}
              onPress={() => router.push("/dm-starred")}
              className="h-[36px] w-[36px] items-center justify-center rounded-full"
            >
              <Icon name="award" size={20} tone="accent" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("新しいメッセージ")}
              accessibilityState={{ expanded: composing }}
              hitSlop={8}
              onPress={() => setComposing((v) => !v)}
              className={`h-[36px] w-[36px] items-center justify-center rounded-full ${composing ? "bg-soft" : ""}`}
            >
              <Icon name={composing ? "close" : "edit"} size={21} tone="accent" />
            </Pressable>
            </View>
            )
          ) : undefined
        }
      >
        <View className="flex-row items-center gap-[6px] px-[16px] pb-[8px] pt-[10px]">
          <Icon name="lock" size={13} tone="sub" />
          <Txt tone="sub" className="flex-1 text-[12px] leading-[18px]">
            {canSign
              ? t("暗号化されています。本文はこの端末の中でだけ読めます") + (state.pending > 0 ? t("（読み込み中 {n}件）", { n: state.pending }) : "")
              : t("DM は署名方式（リモート署名・アプリ内保存）でログインすると使えます")}
          </Txt>
        </View>
        {canSign && state.failed > 0 ? (
          <Notice
            right={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("読めなかったメッセージをもう一度読む")}
              onPress={retryDms}
              hitSlop={6}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              className="rounded-full bg-accent px-[12px] py-[6px]"
            >
              <Txt tone="panel" className="text-[12.5px] font-bold">
                {t("もう一度読む")}
              </Txt>
            </Pressable>
            }
          >
            <Txt className="text-[12.5px] leading-[18px]">
              {t("{n}件のメッセージを読めませんでした。署名アプリ（{app} など）を開いてから、もう一度お試しください", { n: state.failed, app: signerAppName })}
            </Txt>
          </Notice>
        ) : null}
        <MarmotEntry />
        <SelfMemoEntry />
        {composing ? (
          <View className="gap-[6px] px-[16px] pb-[10px]">
            <TextField
              value={target}
              onChangeText={setTarget}
              placeholder={t("名前 / npub1… / name@domain")}
              accessibilityLabel={t("送り先（名前・npub・NIP-05）")}
              returnKeyType="go"
              onSubmitEditing={openNew}
              autoFocus
            />
            {candidates.map((c) => (
              <RecipientRow key={c.pubkey} pubkey={c.pubkey} name={c.name} nip05={c.nip05} />
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("グループを作る")}
              onPress={() => {
                setComposing(false);
                router.push("/dm/new-group");
              }}
              className="flex-row items-center gap-[10px] py-[6px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
                <Icon name="users" size={15} tone="accent" />
              </View>
              <Txt tone="accent" className="text-[14px] font-bold">
                {t("グループを作る")}
              </Txt>
              <Txt tone="sub" className="shrink text-[11px]" numberOfLines={1}>
                {t("暗号化したまま数人で話す")}
              </Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("グループチャットを開く")}
              onPress={() => {
                setComposing(false);
                router.push("/marmot");
              }}
              className="flex-row items-center gap-[10px] py-[6px]"
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">
                <Icon name="shield" size={15} tone="accent" />
              </View>
              <Txt tone="accent" className="text-[14px] font-bold">
                {t("グループチャット")}
              </Txt>
              <Txt tone="sub" className="shrink text-[11px]" numberOfLines={1}>
                {t("MLS で暗号化（相手も対応アプリが要る）")}
              </Txt>
            </Pressable>
            {error ? (
              <Txt tone="hot" className="text-[12px]">
                {error}
              </Txt>
            ) : null}
          </View>
        ) : null}
        {!composing && Object.keys(state.byPeer).length > 0 ? (
          <View className="px-[16px] pb-[10px]">
            <TextField
              value={search}
              onChangeText={setSearch}
              placeholder={t("検索（名前・メッセージ）")}
              accessibilityLabel={t("会話を探す")}
              returnKeyType="search"
            />
          </View>
        ) : null}
        {requests.length > 0 || box === "requests" ? (
          <View className="flex-row gap-[8px] px-[16px] pb-[10px]" accessibilityRole="tablist">
            {(
              [
                { id: "main", label: t("メッセージ") },
                { id: "requests", label: t("リクエスト {n}", { n: requests.length }) },
              ] as const
            ).map((b) => {
              const on = box === b.id;
              return (
                <Pressable
                  key={b.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={b.id === "requests" ? t("知らない人からのリクエスト {n} 件", { n: requests.length }) : t("メッセージ")}
                  onPress={() => {
                    feedback.tap();
                    setBox(b.id);
                  }}
                  className={`rounded-full px-[14px] py-[6px] ${pop ? "" : on ? "bg-accent" : "bg-chip"}`}
                  style={pop ? { backgroundColor: on ? skin.hi.tab : colors.panel, borderWidth: chipLine, borderColor: skin.ink, boxShadow: on ? `2px 2px 0 ${skin.ink}` : undefined } : undefined}
                >
                  <Txt tone={pop ? "fg" : on ? "panel" : "sub"} className="text-[13px] font-bold" style={pop && on ? { color: skin.hi.hiText } : undefined}>
                    {b.label}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {box === "requests" && !search.trim() ? (
          <Notice icon="shield">
            <Txt className="text-[12px] leading-[17px]">
              {t("フォローのフォローより遠い人からの DM です。開いても相手には伝わりません。返信すると、ふつうのメッセージに移ります")}
            </Txt>
          </Notice>
        ) : null}
        {pop ? null : <DashedLine />}
        {/* ポップは 1 件ずつのカードなので、うしろは画面の地の色 */}
        <View className={pop ? "flex-1 bg-page" : "flex-1"}>
          <ListGuard>
            <FlashList
              maxItemsInRecyclePool={RECYCLE_POOL}
              ref={listRef}
              data={shown}
              maintainVisibleContentPosition={{ disabled: true }}
              // 会話を探しているときも、1 回で会話を開けるように。すべらせるとキーボードをしまう
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              refreshControl={
                canSign ? (
                  <RefreshControl
                    refreshing={pulled}
                    onRefresh={() => {
                      feedback.refresh();
                      // 読めなかった DM を読み直す。くるくるは短く出して戻す（読み直しの終わりは store が知らせないため）
                      setPulled(true);
                      retryDms();
                      setTimeout(() => setPulled(false), 1200);
                    }}
                    tintColor={refreshTint(colors.accent)}
                    colors={[colors.accent]}
                    progressBackgroundColor={colors.panel}
                  />
                ) : undefined
              }
              keyExtractor={convKey}
              renderItem={renderItem}
              extraData={draftTick}
              ListFooterComponent={<LoadOlderDms />}
              ListEmptyComponent={
                canSign ? (
                  settled ? (
                    relayCount === 0 ? (
                      <NoRelayState />
                    ) : search.trim() ? (
                      <EmptyState title={t("見つかりませんでした")} body={t("名前か、最後のメッセージの言葉で探せます")} />
                    ) : box === "requests" ? (
                      <EmptyState title={t("リクエストはありません")} body={t("知らない人からの DM は、ここに分けて置きます")} />
                    ) : (
                      <EmptyState
                        title={t("メッセージはまだありません")}
                        body={t("相手を名前・npub で選んで始められます。メッセージは暗号化され、相手にしか読めません")}
                        action={composing ? undefined : { label: t("メッセージを書く"), icon: "edit", onPress: () => setComposing(true) }}
                      />
                    )
                  ) : (
                    <SkeletonRows count={5} />
                  )
                ) : (
                  <EmptyState
                    title={t("DM は署名方式でログインすると使えます")}
                    body={t("読み取り専用のログインでは、暗号化されたメッセージを読み書きできません")}
                    action={{ label: t("アカウントを追加"), icon: "user-plus", onPress: () => router.push("/account-add") }}
                  />
                )
              }
            />
          </ListGuard>
          <RefreshSmoke refreshing={pulled} />
        </View>
      </Window>
    </View>
  );
}

/** 画面ごとの見た目（設定 → 色と投稿の見た目 → 画面ごと）。「シンプル」なら着せ替えの飾りを付けない */
export default function DmListScreen() {
  return (
    <SkinArea area="dm">
      <DmListScreenInner />
    </SkinArea>
  );
}
