import { NDKKind, getEventReplyId, getRootEventId, nip19, type NDKEvent } from "@nostr-dev-kit/ndk";
import { isHex64, safeNevent } from "@/lib/nip19Safe";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

import { Loading } from "@/components/Cursor";
import { Enter } from "@/components/Enter";
import { Vanish } from "@/components/Vanish";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteRow } from "@/components/note/NoteRow";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNote } from "@/nostr/eventCache";
import { watchStats } from "@/nostr/stats";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { useDeleted } from "@/nostr/hidden";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { useTheme } from "@/theme/ThemeProvider";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { ListGuard } from "@/components/ListGuard";
import { RefreshSmoke, refreshTint } from "@/components/RefreshSmoke";
import { FeedTabs } from "@/components/home/FeedTabs";
import { ZabutonBar } from "@/components/note/Oogiri";
import { isCardKind } from "@/components/note/RichKindCards";
import { isOdai, useZabuton } from "@/nostr/oogiri";
// 細かい動き：返信のかたまりをたたむ・深い返信でも線を通す・先頭へ戻るボタン・たたむときに投稿の頭へ戻る
import { FoldChip, MAX_LINES, ThreadLines, ThreadPathContext, ThreadSeparator, threadIndent } from "@/components/thread/ThreadLines";
import { SCROLL_TOP_AFTER, ScrollTopButton } from "@/components/ScrollTopButton";
import { RevealTopContext } from "@/components/note/listScroll";
// 動き：あとから届いた返信は下からふわっと浮かび、消した返信は少し縮みながら薄くなってから外れる
import { createThreadEntrance, planEnter } from "@/components/thread/threadEnter";
import { t } from "@/i18n";

function idFromParam(param: string): string | null {
  const s = param.replace(/^nostr:/, "");
  if (/^[0-9a-f]{64}$/i.test(s)) return s.toLowerCase();
  try {
    const d = nip19.decode(s);
    if (d.type === "note") return d.data;
    if (d.type === "nevent") return d.data.id;
  } catch {
    // 読めない形式
  }
  return null;
}

/**
 * path：深さ 1 から親までの祖先の id（線の色に使う。線は MAX_LINES 本までなので、それより先の祖先は持たない）。
 * parent：木の中の親（根・開いた投稿を足したものは null）
 */
type Row = { event: NDKEvent; depth: number; path: string[]; parent: string | null };

/**
 * 返信ツリーを、深さ付きの 1 列に並べる（古い順。親のすぐ下に子を並べる）。
 * 前は返信ごとに祖先の並びを全部写していて、長く続く返信（返信への返信への…）では 返信の数 × 深さ の手間とメモリを使っていた
 */
function flattenThread(root: NDKEvent | null, replies: NDKEvent[], rootId: string): Row[] {
  const byId = new Map<string, NDKEvent>();
  if (root) byId.set(root.id, root);
  for (const e of replies) byId.set(e.id, e);

  const children = new Map<string, NDKEvent[]>();
  for (const e of byId.values()) {
    if (e.id === rootId) continue;
    const parent = getEventReplyId(e);
    // 親が見つからない返信は根に付ける
    const key = parent && byId.has(parent) ? parent : rootId;
    const list = children.get(key) ?? [];
    list.push(e);
    children.set(key, list);
  }

  const rows: Row[] = [];
  const walk = (id: string, depth: number, path: string[]) => {
    const kids = (children.get(id) ?? []).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
    for (const k of kids) {
      rows.push({ event: k, depth, path, parent: id });
      // 深さ 1 からの祖先を足していく（線を引く MAX_LINES 本を超えた先は、同じ並びをそのまま渡す）
      walk(k.id, depth + 1, depth > 0 && path.length < MAX_LINES ? [...path, k.id] : path);
    }
  };
  if (root) rows.push({ event: root, depth: 0, path: [], parent: null });
  walk(rootId, root ? 1 : 0, []);
  return rows;
}

/**
 * それぞれの返信の下にある、出している返信の数（たたむ札に出す）。行は親のすぐ下に子を並べた順なので、
 * うしろから 1 回なめて子の数を親へ足していけば数えられる（祖先の並びをたどらない）。数えるのは深さ 1 からの返信の下だけ（前と同じ）
 */
function countBelow(tree: Row[], shown: ReadonlySet<string>): Map<string, number> {
  const below = new Map<string, number>();
  for (let i = tree.length - 1; i >= 0; i--) {
    const r = tree[i];
    if (!r.parent) continue;
    const own = (below.get(r.event.id) ?? 0) + (shown.has(r.event.id) ? 1 : 0);
    if (own > 0) below.set(r.parent, (below.get(r.parent) ?? 0) + own);
  }
  return below;
}

/** たたんだ返信の下にある行（深さ 1 からの祖先のどれかがたたんであれば、隠す）。前から 1 回なめる */
function underFolded(tree: Row[], folded: ReadonlySet<string>): Set<string> {
  const hidden = new Set<string>();
  const depthOf = new Map<string, number>();
  for (const r of tree) {
    depthOf.set(r.event.id, r.depth);
    const p = r.parent;
    if (!p) continue;
    if (hidden.has(p) || ((depthOf.get(p) ?? 0) > 0 && folded.has(p))) hidden.add(r.event.id);
  }
  return hidden;
}

/** 一番下の「返信を書く」欄（押すと投稿作成へ）。読み取り専用のときは、押したら理由を知らせる */
function ReplyBar({ targetId, canSign, label }: { targetId: string; canSign: boolean; label?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? t("この投稿に返信する")}
      accessibilityHint={canSign ? undefined : t("署名方式でログインすると使えます")}
      onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: targetId } }) : explainReadonly}
      className="border-t border-line p-[10px]"
      style={canSign ? undefined : { opacity: 0.6 }}
    >
      <View className="h-[44px] flex-row items-center gap-[8px] rounded-full bg-chip px-[14px]">
        <Icon name="reply" size={18} tone="accent" />
        <Txt tone="sub" className="text-[14px]">
          {label ?? t("返信する")}
        </Txt>
      </View>
    </Pressable>
  );
}

export default function ThreadScreen() {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const visible = useMuteFilter();
  const listRef = useRef<FlashListRef<Row>>(null);
  const scrolledTo = useRef<string | null>(null);
  const params = useLocalSearchParams<{ id: string }>();
  const focusId = idFromParam(params.id ?? "");
  // nevent1… で開いたときは、中のリレーの手がかりも使って取る
  const focusRef = focusId && /^(nostr:)?nevent1/.test(params.id ?? "") ? params.id!.replace(/^nostr:/, "") : focusId;
  // 「もう一度」で取り直す（key を変えて useNote を作り直す）
  const [retry, setRetry] = useState(0);
  const focus = useNote(focusId, focusRef ?? undefined, retry);
  // ハイライト・記事・話題・予定（KindCards）は、それ自体がスレッドの元（e タグはもとの記事などで、返信先ではない）
  // root の e タグは他人が書いたもの。16 進数の id でなければ使わない（返信の購読の条件にすると NDK が投げる）
  const tagRoot = focus && !isCardKind(focus) ? getRootEventId(focus) : undefined;
  const rootId = focus ? (isHex64(tagRoot) ? tagRoot.toLowerCase() : focus.id) : null;
  // 根の投稿は、root の e タグにあるリレーの手がかりと作者も使って取る
  const rootTag = focus?.tags.find((t) => t[0] === "e" && t[1] === rootId);
  const rootRef =
    rootId && rootTag && (rootTag[2] || rootTag[4])
      ? (safeNevent(rootId, [rootTag[2]], rootTag[4]) ?? rootId)
      : rootId;
  const root = useNote(rootId && rootId !== focus?.id ? rootId : null, rootRef ?? undefined);
  const rootEvent = rootId === focus?.id ? (focus ?? null) : (root ?? null);
  const me = useAccount((s) => s.pubkey);
  // 開いた投稿と根の投稿の反応の数（返信の分は一覧が数える）
  useEffect(() => {
    const ids = [focus?.id, rootEvent?.id].filter((x): x is string => !!x);
    if (ids.length > 0) watchStats(ids, me);
  }, [focus?.id, rootEvent?.id, me]);

  // 返信は時刻でさかのぼる一覧ではないので、まとめて取って全部出す
  const replies = useNoteFeed(rootId ? { kinds: [NDKKind.Text, NDKKind.GenericReply], "#e": [rootId] } : null, rootId ?? "none", undefined, {
    paged: false,
    limit: 500,
  });
  // 返信は、署名を確かめたものだけを人の名前の下に出す（NDK は確かめる前に渡してくる。偽物は確かめたあとも一覧に残っていた）。
  // 開いた投稿と根は useNote が確かめたもの
  const verifiedReplies = useVerifiedOnly(replies.events);
  // 自分で消したもの・偽物とわかったもの・通報したもの（タイムラインと同じ）
  const deleted = useDeleted((s) => s.ids);
  // 消えた返信は、少し縮みながら薄くなってから外す（Vanish。消し終わったあと。ぱっと消えない）。開いた投稿は今までどおり出したまま
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const [seenDeleted, setSeenDeleted] = useState(deleted);
  // 木の全部（ミュート・安全の設定で隠すものも。たたむ・数えるときに、隠した返信の下の返信もたどるため）
  const tree = useMemo((): Row[] => {
    if (!rootId) return focus ? [{ event: focus, depth: 0, path: [], parent: null }] : [];
    const list = flattenThread(rootEvent, verifiedReplies, rootId);
    // 根がまだ届いていなくても、開いた投稿は必ず出す
    if (focus && !list.some((r) => r.event.id === focus.id)) list.unshift({ event: focus, depth: 0, path: [], parent: null });
    return list;
  }, [focus, rootEvent, verifiedReplies, rootId]);
  if (seenDeleted !== deleted) {
    setSeenDeleted(deleted);
    const gone = Object.keys(deleted).filter((id) => !seenDeleted[id] && id !== focusId && tree.some((r) => r.event.id === id));
    if (gone.length > 0) setLeaving(new Set([...leaving, ...gone]));
  }
  const [dropLeaving] = useState(() => (id: string) =>
    setLeaving((l) => {
      const next = new Set(l);
      next.delete(id);
      return next;
    }),
  );
  // ミュートした人の返信・隠した投稿は出さない（開いた投稿そのものは出す）
  const rows = useMemo(
    () => tree.filter((r) => r.event.id === focusId || (visible(r.event) && (!deleted[r.event.id] || leaving.has(r.event.id)))),
    [tree, focusId, visible, deleted, leaving],
  );
  // 安全の設定：知らない人・スパムらしい返信はたたむ（「出さない」のものは数だけ）。開いた投稿と根は出す
  const shield = useShield("reply");
  const [showFolded, setShowFolded] = useState(false);
  const { rows: shownRows, folded, dropped } = useMemo(() => {
    let foldedN = 0;
    let droppedN = 0;
    const out = rows.filter((r) => {
      if (r.event.id === focusId || r.event.id === rootId) return true;
      const v = shield(r.event);
      if (!v) return true;
      if (v.mode === "hide") {
        droppedN++;
        return false;
      }
      foldedN++;
      return showFolded;
    });
    return { rows: out, folded: foldedN, dropped: droppedN };
  }, [rows, shield, showFolded, focusId, rootId]);

  // 返信のかたまりをたたむ（「＋N 件の返信」で開く）。開いた投稿とその祖先は、たたまない
  const [foldedIds, setFoldedIds] = useState<ReadonlySet<string>>(() => new Set());
  // 開いた投稿と、深さ 1 からのその祖先（親をたどる。線は MAX_LINES 本までしか持たないので、path では足りない）
  const onPath = useMemo(() => {
    if (!focusId) return new Set<string>();
    const byId = new Map(tree.map((r) => [r.event.id, r]));
    const out = new Set<string>([focusId]);
    const focusRow = byId.get(focusId);
    if (!focusRow || !shownRows.some((r) => r.event.id === focusId)) return out;
    for (let r = focusRow.parent ? byId.get(focusRow.parent) : undefined; r; r = r.parent ? byId.get(r.parent) : undefined) {
      if (r.depth > 0) out.add(r.event.id);
    }
    return out;
  }, [tree, shownRows, focusId]);
  const below = useMemo(() => countBelow(tree, new Set(shownRows.map((r) => r.event.id))), [tree, shownRows]);
  const visibleRows = useMemo(() => {
    if (foldedIds.size === 0) return shownRows;
    const hidden = underFolded(tree, foldedIds);
    return shownRows.filter((r) => !hidden.has(r.event.id));
  }, [tree, shownRows, foldedIds]);
  // 行の出し方（開いたときに見えていたものは動かさない・あとから届いたものは浮かぶ）。開いたときに何も出ていなかったか
  const [entrance] = useState(createThreadEntrance);
  const [waited] = useState(() => visibleRows.length === 0);
  const toggleFold = (id: string) =>
    setFoldedIds((f) => {
      const next = new Set(f);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // 先頭へ戻るボタン（ある程度下まで読んだら出す）と、長い返信を「閉じる」でたたむときに頭まで戻す
  const [showTop, setShowTop] = useState(false);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    if (e.nativeEvent.layoutMeasurement.height <= 0) return;
    setShowTop(y > e.nativeEvent.layoutMeasurement.height * SCROLL_TOP_AFTER);
  };
  const rowsRef = useRef(visibleRows);
  useEffect(() => {
    rowsRef.current = visibleRows;
  });
  const [revealTop] = useState(() => (id: string) => {
    const list = listRef.current;
    const index = rowsRef.current.findIndex((r) => r.event.id === id);
    if (!list || index < 0) return;
    const layout = list.getLayout(index);
    if (layout && layout.y + list.getFirstItemOffset() >= list.getAbsoluteLastScrollOffset() - 1) return;
    void list.scrollToIndex({ index, animated: false, viewPosition: 0 });
  });

  // 大喜利のお題：「回答」のタブでは、お題への返信（回答）を座布団の多い順に並べる
  const odai = !!rootEvent && isOdai(rootEvent);
  const [tab, setTab] = useState<"thread" | "answers">("thread");
  const answers = useMemo(
    // 大喜利は知らない人の回答も並べる（お題はみんなに出すもの）。安全の設定で「出さない」ものだけ除く
    () =>
      odai && rootEvent
        ? rows.filter((r) => r.event.id !== rootEvent.id && getEventReplyId(r.event) === rootEvent.id && shield(r.event)?.mode !== "hide")
        : [],
    [odai, rootEvent, rows, shield],
  );
  const zabuton = useZabuton(useMemo(() => answers.map((r) => r.event.id), [answers]));
  const ranked = useMemo(
    () =>
      [...answers].sort(
        (a, b) => (zabuton.counts.get(b.event.id) ?? 0) - (zabuton.counts.get(a.event.id) ?? 0) || (a.event.created_at ?? 0) - (b.event.created_at ?? 0),
      ),
    [answers, zabuton.counts],
  );
  const showAnswers = odai && tab === "answers";

  // 返信を開いたときは、その投稿の位置までスクロールする（1 回だけ）
  const focusIndex = visibleRows.findIndex((r) => r.event.id === focusId);
  useEffect(() => {
    if (!focusId || focusIndex <= 0 || scrolledTo.current === focusId) return;
    scrolledTo.current = focusId;
    const id = setTimeout(() => listRef.current?.scrollToIndex({ index: focusIndex, animated: false, viewPosition: 0.1 }), 120);
    return () => clearTimeout(id);
  }, [focusId, focusIndex]);

  return (
    <ScreenFrame>
      <Window
        title={t("スレッド")}
        onClose={goBack}
        right={
          focusId && rows.length > 2 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("会話マップで見る")} hitSlop={8} onPress={() => router.push(`/map/${focusId}`)} className="p-[4px]">
              <Icon name="map" size={20} tone="accent" />
            </Pressable>
          ) : undefined
        }
      >
        {odai ? (
          <FeedTabs
            homeFeeds={false}
            tabs={[
              { id: "thread", label: t("スレッド"), icon: "reply" },
              { id: "answers", label: t("回答（{n}）", { n: answers.length }), icon: "smile" },
            ]}
            current={tab}
            onSelect={setTab}
          />
        ) : null}
        <View className="flex-1">
          <ListGuard>
            {showAnswers ? (
              <FlashList
                key="answers"
                maxItemsInRecyclePool={RECYCLE_POOL}
                data={ranked}
                keyExtractor={(r) => r.event.id}
                ItemSeparatorComponent={DashedLine}
                ListHeaderComponent={
                  <View className="gap-[6px] border-b border-line px-[16px] pb-[10px] pt-[12px]">
                    <View className="self-start rounded-[6px] bg-accent px-[8px] py-[2px]">
                      <Txt tone="panel" className="text-[11.5px] font-bold">
                        {t("お題")}
                      </Txt>
                    </View>
                    <Txt round className="text-[17px] leading-[25px]" numberOfLines={4}>
                      {rootEvent?.content}
                    </Txt>
                    <Txt tone="sub" className="text-[12px] leading-[18px]">
                      {t("座布団の多い順。おもしろい回答に「座布団一枚！」を贈れます（1 人 1 枚）")}
                    </Txt>
                  </View>
                }
                renderItem={({ item, index }) => (
                  <View>
                    <NoteRow event={item.event} hideReplyContext />
                    <ZabutonBar answer={item.event} count={zabuton.counts.get(item.event.id) ?? 0} mine={zabuton.mine.has(item.event.id)} rank={index + 1} />
                  </View>
                )}
                ListEmptyComponent={<EmptyState title={t("まだ回答がありません")} body={t("お題に返信すると、それが回答になります")} />}
              />
            ) : (
            <RevealTopContext.Provider value={revealTop}>
            <ThreadPathContext.Provider value={onPath}>
            <FlashList
              maxItemsInRecyclePool={RECYCLE_POOL}
              ref={listRef}
              data={visibleRows}
              keyExtractor={(r) => r.event.id}
              // 区切りでも線を切らない（深さの線を通し、横の線は下の行の字下げから）
              ItemSeparatorComponent={ThreadSeparator}
              extraData={`${foldedIds.size}:${onPath.size}:${leaving.size}`}
              onScroll={onScroll}
              scrollEventThrottle={100}
              maintainVisibleContentPosition={{ disabled: true }}
              onEndReached={replies.loadMore}
              refreshControl={
                <RefreshControl
                  refreshing={replies.refreshing}
                  onRefresh={() => {
                    feedback.refresh();
                    replies.refresh();
                  }}
                  tintColor={refreshTint(colors.accent)}
                />
              }
              renderItem={({ item }) => {
                const isFocus = item.event.id === focusId;
                const n = below.get(item.event.id) ?? 0;
                // 子のある返信だけ、たたむ・開くの札（根・開いた投稿とその祖先は、たたまない）
                const foldable = item.depth > 0 && n > 0 && !onPath.has(item.event.id);
                const plan = planEnter(entrance, visibleRows, item.event.id, item.depth === 0, waited);
                return (
                  <Vanish gone={leaving.has(item.event.id)} onGone={() => dropLeaving(item.event.id)}>
                    <Enter playKey={plan?.key ?? null} delay={plan?.delay ?? 0}>
                      <View style={{ paddingLeft: threadIndent(item.depth) }}>
                        <ThreadLines depth={item.depth} path={item.path} self={item.event.id} onPath={onPath} />
                        <NoteRow event={item.event} highlight={isFocus} focus={isFocus} hideReplyContext={item.depth > 0} />
                        {foldable ? <FoldChip count={n} folded={foldedIds.has(item.event.id)} onToggle={() => toggleFold(item.event.id)} /> : null}
                      </View>
                    </Enter>
                  </Vanish>
                );
              }}
              ListEmptyComponent={
                // 読み込み中の印から「見つかりません」に替わるときは、ふわっと入れ替える（読み込み中の印は待たせずに出す）
                <Enter playKey={focusId === null ? "bad" : focus === null ? `missing${retry}` : null} kind="fade">
                  {focusId === null ? (
                    <EmptyState title={t("投稿が見つかりません")} body={t("リンクの形が読み取れませんでした")} />
                  ) : focus === null ? (
                    <EmptyState
                      title={t("投稿が見つかりません")}
                      body={t("つないでいるリレーにこの投稿がないか、まだ届いていないのかもしれません")}
                      action={{ label: t("もう一度"), icon: "repost", onPress: () => setRetry((n) => n + 1) }}
                    />
                  ) : (
                    <View className="p-[12px]">
                      <Loading />
                    </View>
                  )}
                </Enter>
              }
              ListFooterComponent={
                <>
                  {folded > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showFolded ? t("たたんだ返信 {n} 件を隠す", { n: folded }) : t("知らない人・スパムらしい返信 {n} 件を見る", { n: folded })}
                      onPress={() => {
                        feedback.tap();
                        setShowFolded(!showFolded);
                      }}
                      className="m-[12px] flex-row items-center gap-[10px] rounded-[14px] bg-chip px-[14px] py-[11px]"
                      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
                    >
                      <Icon name="shield" size={16} tone="sub" />
                      <Txt tone="sub" className="flex-1 text-[12.5px] font-bold">
                        {showFolded ? t("たたんだ返信 {n} 件を隠す", { n: folded }) : t("知らない人・スパムらしい返信 {n} 件をたたんでいます", { n: folded })}
                      </Txt>
                      <Txt tone="accent" className="text-[12.5px] font-bold">
                        {showFolded ? t("隠す") : t("見る")}
                      </Txt>
                    </Pressable>
                  ) : null}
                  {dropped > 0 ? (
                    <Txt tone="sub" className="px-[16px] pb-[12px] text-[11.5px]">
                      {t("安全の設定で、{n} 件の返信を出していません", { n: dropped })}
                    </Txt>
                  ) : null}
                  {rows.length > 0 && replies.eose && rows.length === 1 ? (
                    <View className="p-[12px]">
                      <Txt tone="sub" className="text-[12px]">
                        {t("返信はまだありません")}
                      </Txt>
                    </View>
                  ) : null}
                </>
              }
            />
            </ThreadPathContext.Provider>
            </RevealTopContext.Provider>
            )}
          </ListGuard>
          <RefreshSmoke refreshing={replies.refreshing} />
          <ScrollTopButton visible={showTop && !showAnswers} onPress={() => listRef.current?.scrollToOffset({ offset: 0, animated: true })} />
        </View>
        {focusId ? <ReplyBar targetId={showAnswers && rootEvent ? rootEvent.id : focusId} canSign={canSign} label={showAnswers ? t("お題に回答する") : undefined} /> : null}
      </Window>
    </ScreenFrame>
  );
}
