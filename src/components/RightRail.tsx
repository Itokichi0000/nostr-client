// 広い画面（パソコン）の右の列。タイムラインを読むときに役に立つものだけを置く：
//   - いまの話題：ホームに読み込んだフォローの人の投稿のうち、この 24 時間で反応の多いもの（新しく購読しない）
//   - よく見るタグ：同じ投稿に付いているハッシュタグ
//   - おすすめの人：フォローの人がたくさんフォローしている人（開いて少し待ってから、一度だけ調べる）
//   - いちばん下に、リレーとブロック高・キーボードの操作を 1 行ずつ
import { getReplyTag, NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { useActiveRelayCount } from "@/hooks/useRelayCount";
import { useBlockTip } from "@/lib/blocks";
import { useMinuteNow } from "@/lib/clock";
import { displayName, formatNumber, snippet } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { countRender } from "@/nostr/diagnostics";
import { useFriendsOfFriends } from "@/nostr/discover";
import { useMuteFilter } from "@/nostr/mute";
import { heat, useNoteStats, useStatsStore, watchStats } from "@/nostr/stats";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { Avatar } from "./Avatar";
import { useHomeDigest } from "./home/homeDigest";
import { Icon, type IconName } from "./icons/Icon";
import { FollowButton, PersonRow } from "./PersonRow";
import { openRelayStatus } from "./relayStatus";
import { Txt } from "./Txt";
import { useRecentOdai } from "@/nostr/oogiri";
import { t } from "@/i18n";

const DAY = 24 * 60 * 60;
/** いまの話題に出す数と、そのために確かめる上位の数（偽物で減っても 5 件出せるように少し多めに） */
const TRENDING = 5;
const TRENDING_CHECK = 8;

function Card({ title, icon, more, children }: { title: string; icon: IconName; more?: { label: string; path: string }; children: ReactNode }) {
  return (
    <View className="overflow-hidden rounded-[20px] border border-line bg-panel">
      <View className="flex-row items-center gap-[8px] px-[14px] pb-[6px] pt-[12px]">
        <Icon name={icon} size={17} tone="accent" weight={2.2} />
        <Txt round className="flex-1 text-[15px]">
          {title}
        </Txt>
        {more ? (
          <Pressable accessibilityRole="link" accessibilityLabel={t("{title}：{label}", { title, label: more.label })} hitSlop={6} onPress={() => router.push(more.path as never)}>
            <Txt tone="accent" className="text-[12px] font-bold">
              {more.label} ›
            </Txt>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** ほかの人への返信は話題に出さない（自分への返信＝連投は残す） */
const isRoot = (e: NDKEvent) => e.kind === NDKKind.Text && (!getReplyTag(e) || e.tags.filter((t) => t[0] === "p" && t[1]).every((t) => t[1] === e.pubkey));

const TopNote = memo(function TopNote({ event, rank }: { event: NDKEvent; rank: number }) {
  const profile = useProfileValue(event.pubkey);
  const stats = useNoteStats(event.id);
  const name = displayName(profile, event.pubkey);
  const text = snippet(event.content, 70) || t("（画像・リンク）");
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{rank} 位：{name}「{text}」", { rank, name, text })}
      onPress={() => router.push(`/thread/${event.id}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className="flex-row gap-[10px] px-[14px] py-[8px]"
    >
      <Avatar pubkey={event.pubkey} size={30} />
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[12.5px] font-bold" numberOfLines={1}>
          {name}
        </Txt>
        <Txt className="text-[12.5px] leading-[18px]" numberOfLines={2}>
          {text}
        </Txt>
        <View className="flex-row items-center gap-[10px] pt-[1px]">
          {stats.likes > 0 ? <Stat icon="heart" n={stats.likes} /> : null}
          {stats.reposts > 0 ? <Stat icon="repost" n={stats.reposts} /> : null}
          {stats.replies > 0 ? <Stat icon="reply" n={stats.replies} /> : null}
          {stats.zapSats > 0 ? <Stat icon="zap" n={stats.zapSats} /> : null}
        </View>
      </View>
    </Pressable>
  );
});

function Stat({ icon, n }: { icon: IconName; n: number }) {
  return (
    <View className="flex-row items-center gap-[3px]">
      <Icon name={icon} size={11} tone="sub" />
      <Txt tone="sub" className="text-[11px]">
        {formatNumber(n)}
      </Txt>
    </View>
  );
}

/** いまの話題（ホームのタイムラインから） */
function Trending() {
  const events = useHomeDigest((s) => s.events);
  // 分にそろえた「いま」（描くたびに候補を作り直して、確かめ・反応の数の問い合わせをやり直さないように）
  const now = useMinuteNow();
  const visible = useMuteFilter();
  const candidates = useMemo(() => events.filter((e) => (e.created_at ?? 0) >= now - DAY && isRoot(e) && visible(e)), [events, now, visible]);
  // 反応の数で並べるので、この 24 時間の投稿は全部の数を聞く（ホームの一覧は、見えている行の分しか聞かない）
  const me = useAccount((s) => s.pubkey);
  useEffect(() => {
    if (candidates.length > 0) watchStats(candidates.map((e) => e.id), me);
  }, [candidates, me]);
  // 反応が届くたびに並びを作り直すと重いので、上位の id がかわったときだけ描き直す
  const key = useStatsStore((s) =>
    candidates
      .map((e) => ({ id: e.id, score: heat(s.byId[e.id]) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, TRENDING_CHECK)
      .map((x) => x.id)
      .join(","),
  );
  const ranked = useMemo(() => (key ? key.split(",").map((id) => candidates.find((e) => e.id === id)).filter((e): e is NDKEvent => !!e) : []), [key, candidates]);
  // ホームの投稿は、出すときに確かめる（verifyShown.ts）。名前と一緒に出すので、上位のものだけを確かめてから出す
  const checked = useVerifiedOnly(ranked);
  const top = useMemo(() => checked.slice(0, TRENDING), [checked]);
  return (
    <Card title={t("いまの話題")} icon="trending" more={{ label: t("もっと見る"), path: "/highlights" }}>
      {top.length === 0 ? (
        <Txt tone="sub" className="px-[14px] pb-[14px] text-[12px] leading-[18px]">
          {t("フォローの人の投稿に反応が集まると、ここに並びます")}
        </Txt>
      ) : (
        <View className="pb-[6px]">
          {top.map((e, i) => (
            <TopNote key={e.id} event={e} rank={i + 1} />
          ))}
        </View>
      )}
    </Card>
  );
}

/** よく見るタグ（ホームのタイムラインのこの 24 時間の投稿に付いているもの） */
function Tags() {
  const events = useHomeDigest((s) => s.events);
  // 分にそろえた「いま」（描くたびに数え直さない）
  const now = useMinuteNow();
  const tags = useMemo(() => {
    const count = new Map<string, { label: string; n: number }>();
    for (const e of events) {
      if ((e.created_at ?? 0) < now - DAY) continue;
      const seen = new Set<string>();
      for (const t of e.tags) {
        if (t[0] !== "t" || !t[1]) continue;
        const k = t[1].toLowerCase();
        if (seen.has(k) || k.length > 30) continue;
        seen.add(k);
        const c = count.get(k) ?? { label: t[1], n: 0 };
        c.n += 1;
        count.set(k, c);
      }
    }
    return [...count.values()].filter((c) => c.n >= 2).sort((a, b) => b.n - a.n).slice(0, 10);
  }, [events, now]);
  if (tags.length === 0) return null;
  return (
    <Card title={t("よく見るタグ")} icon="hash">
      <View className="flex-row flex-wrap gap-[6px] px-[14px] pb-[14px] pt-[2px]">
        {tags.map((tag) => (
          <Pressable
            key={tag.label}
            accessibilityRole="link"
            accessibilityLabel={t("#{tag}（{n} 件）", { tag: tag.label, n: tag.n })}
            onPress={() => router.push(`/tag/${encodeURIComponent(tag.label)}`)}
            className="flex-row items-center gap-[4px] rounded-full bg-chip px-[10px] py-[4px]"
          >
            <Txt className="text-[12.5px] font-bold">#{tag.label}</Txt>
            <Txt tone="sub" className="text-[11px]">
              {tag.n}
            </Txt>
          </Pressable>
        ))}
      </View>
    </Card>
  );
}

/** おすすめの人。開いてすぐは調べない（ホームの読み込みとぶつからないように） */
function Suggestions() {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 8000);
    return () => clearTimeout(timer);
  }, []);
  const { list } = useFriendsOfFriends(me, follows, 4, { enabled: ready, sample: 150 });
  if (list.length === 0) return null;
  return (
    <Card title={t("おすすめの人")} icon="user-plus" more={{ label: t("もっと見る"), path: "/discover" }}>
      <View className="pb-[4px]">
        {list.map((s) => (
          <PersonRow
            key={s.pubkey}
            pubkey={s.pubkey}
            sub={
              <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
                {t("フォローの {n} 人がフォロー", { n: s.count })}
              </Txt>
            }
            right={<FollowButton pubkey={s.pubkey} />}
          />
        ))}
      </View>
    </Card>
  );
}

/** いまのお題（大喜利）。開いて少し待ってから、最近 7 日のお題を 1 回だけ取る */
function OdaiRow({ event }: { event: NDKEvent }) {
  const profile = useProfileValue(event.pubkey);
  const stats = useNoteStats(event.id);
  const name = displayName(profile, event.pubkey);
  const text = snippet(event.content, 60) || t("（お題）");
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("{name} のお題「{text}」。回答 {n} 件", { name, text, n: stats.replies })}
      onPress={() => router.push(`/thread/${event.id}`)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className="flex-row gap-[10px] px-[14px] py-[8px]"
    >
      <Avatar pubkey={event.pubkey} size={26} />
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[12.5px] leading-[18px]" numberOfLines={2}>
          {text}
        </Txt>
        <Txt tone="sub" className="text-[11px]" numberOfLines={1}>
          {t("{name} · 回答 {n}", { name, n: formatNumber(stats.replies) })}
        </Txt>
      </View>
    </Pressable>
  );
}

function Odai() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 6000);
    return () => clearTimeout(timer);
  }, []);
  const list = useRecentOdai(ready, 3);
  const me = useAccount((s) => s.pubkey);
  // 回答の数（返信の数）を数える
  useEffect(() => {
    if (list && list.length > 0) watchStats(list.map((e) => e.id), me);
  }, [list, me]);
  if (!list || list.length === 0) return null;
  return (
    <Card title={t("いまのお題")} icon="smile" more={{ label: t("大喜利"), path: "/oogiri" }}>
      <View className="pb-[6px]">
        {list.map((e) => (
          <OdaiRow key={e.id} event={e} />
        ))}
      </View>
    </Card>
  );
}

/** いちばん下の小さな行：リレー・ブロック高と、キーボードの操作 */
function Footer() {
  const relays = useActiveRelayCount();
  const lit = relays.lit;
  const total = Math.max(relays.total, 1);
  const block = useBlockTip((s) => s.height);
  return (
    <View className="gap-[6px] px-[6px]">
      <Pressable accessibilityRole="button" accessibilityLabel={t("リレー {total} 個中 {lit} 個につながっています。押すとリレーごとの状態", { total, lit })} onPress={openRelayStatus} className="flex-row items-center gap-[6px]">
        <View className={`h-[7px] w-[7px] rounded-full ${lit > 0 ? "bg-accent" : "bg-hot"}`} />
        <Txt tone="sub" className="text-[11.5px]">
          {t("{lit}/{total} リレー", { lit, total })}
          {block ? t(" · ブロック #{n}", { n: formatNumber(block) }) : ""}
        </Txt>
      </Pressable>
      <Txt tone="sub" className="text-[11px] leading-[17px]">
        {t("キーボード：N 新しい投稿 · J / K 次・前 · Esc 戻る")}
      </Txt>
    </View>
  );
}

export function RightRail({ width = 320 }: { width?: number }) {
  countRender("RightRail");
  return (
    <ScrollView style={{ width, flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 14, padding: 18 }} showsVerticalScrollIndicator={false}>
      <Trending />
      <Tags />
      <Suggestions />
      <Odai />
      <Footer />
    </ScrollView>
  );
}
