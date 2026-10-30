// プロフィールの名刺の部品：よく話すこと・本人の確かめ・あなたとのつながり・のろしの記録・よくもらうスタンプ
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useMemo, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { useNow } from "@/lib/clock";
import { displayName, formatNumber } from "@/lib/format";
import { useMetAt } from "@/lib/meetings";
import { openUrl } from "@/lib/openUrl";
import { useAccount } from "@/nostr/account";
import { useConstellation } from "@/nostr/constellation";
import { useDiary } from "@/nostr/diary";
import { usePreloadProfiles } from "@/nostr/directory";
import { identityLabel, useIdentities, useIdentityCheck, type Identity } from "@/nostr/identities";
import { useInteractions } from "@/nostr/interactions";
import { useStatsStore } from "@/nostr/stats";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Loading } from "../Cursor";
import { buildGrid } from "../Diary";
import { Icon, type IconName } from "../icons/Icon";
import { ReactionGlyph } from "../note/ReactionChips";
import { Txt } from "../Txt";

/** 名刺の下に並べるカード（見出し・右の補足・中身） */
export function CardBox({ title, right, onPress, label, children }: { title?: string; right?: ReactNode; onPress?: () => void; label?: string; children: ReactNode }) {
  const body = (
    <>
      {title ? (
        <View className="flex-row items-center gap-[8px]">
          <Txt round className="flex-1 text-[13.5px]" accessibilityRole="header">
            {title}
          </Txt>
          {typeof right === "string" ? (
            <Txt tone="sub" className="text-[11.5px]">
              {right}
            </Txt>
          ) : (
            right
          )}
        </View>
      ) : null}
      {children}
    </>
  );
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label ?? title}
        onPress={onPress}
        className="gap-[10px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
      >
        {body}
      </Pressable>
    );
  return <View className="gap-[10px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]">{body}</View>;
}

/** 3 よく話すこと：最近の投稿のタグから 4 つ。押すと、その人のそのタグの投稿 */
export function TopicTags({ pubkey, events }: { pubkey: string; events: NDKEvent[] }) {
  const tags = useMemo(() => {
    const count = new Map<string, { n: number; shown: string }>();
    for (const e of events) {
      if (e.kind !== NDKKind.Text || e.pubkey !== pubkey) continue;
      // 1 つの投稿の同じタグは 1 回だけ数える
      const seen = new Set<string>();
      for (const t of e.tags) {
        if (t[0] !== "t" || typeof t[1] !== "string") continue;
        const shown = t[1].replace(/^#/, "").trim();
        const key = shown.toLowerCase();
        if (!shown || shown.length > 30 || seen.has(key)) continue;
        seen.add(key);
        const cur = count.get(key);
        count.set(key, { n: (cur?.n ?? 0) + 1, shown: cur?.shown ?? shown });
      }
    }
    return [...count.values()]
      .filter((x) => x.n >= 2)
      .sort((a, b) => b.n - a.n)
      .slice(0, 4);
  }, [events, pubkey]);
  if (tags.length === 0) return null;
  return (
    <View className="flex-row flex-wrap justify-center gap-[6px]" accessibilityLabel="よく話すこと">
      {tags.map((t) => (
        <Pressable
          key={t.shown}
          accessibilityRole="link"
          accessibilityLabel={`よく話すこと #${t.shown}（${t.n} 件）。この人の #${t.shown} の投稿を見る`}
          hitSlop={4}
          onPress={() => router.push({ pathname: "/tag/[tag]", params: { tag: t.shown, author: pubkey } })}
          className="rounded-full bg-soft px-[11px] py-[5px]"
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Txt tone="accent" className="text-[12.5px] font-bold" numberOfLines={1}>
            #{t.shown}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** 本人の確認が取れた印の色（アクセントの色を変えても変えない） */
const VERIFIED_GREEN = "#1f9d55";

function IdentityChip({ identity, pubkey }: { identity: Identity; pubkey: string }) {
  const check = useIdentityCheck(identity, pubkey);
  const { name, service, url } = identityLabel(identity);
  // 確かめて合わなかったものは出さない（なりすましの申告を、本人のものに見せない）
  if (check === "failed") return null;
  const ok = check === "ok";
  return (
    <Pressable
      accessibilityRole={url ? "link" : undefined}
      accessibilityLabel={`${service} ${name}${ok ? "、本人の確認済み" : check === "checking" ? "、確かめています" : "、本人の申告（確かめられません）"}`}
      disabled={!url}
      onPress={url ? () => openUrl(url) : undefined}
      hitSlop={4}
      className="max-w-full flex-row items-center gap-[4px] rounded-full bg-chip px-[9px] py-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {ok ? <Icon name="check" size={12} color={VERIFIED_GREEN} weight={3} /> : null}
      <Txt tone="sub" className="text-[11.5px] font-bold">
        {service}
      </Txt>
      <Txt className="shrink text-[11.5px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
    </Pressable>
  );
}

/** 2 本人の確かめ（NIP-39）。確かめられたものに ✓、確かめようのないものは申告として */
export function Identities({ pubkey }: { pubkey: string }) {
  const list = useIdentities(pubkey);
  if (!list || list.length === 0) return null;
  return (
    <View className="flex-row flex-wrap justify-center gap-[6px]" accessibilityLabel="ほかのサービスのアカウント">
      {list.map((i) => (
        <IdentityChip key={`${i.platform}:${i.identity}`} identity={i} pubkey={pubkey} />
      ))}
    </View>
  );
}

const dateText = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
};
const monthText = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
};

function Line({ icon, children }: { icon: IconName | ReactNode; children: ReactNode }) {
  return (
    <View className="flex-row items-center gap-[9px]">
      {typeof icon === "string" ? <Icon name={icon as IconName} size={15} tone="sub" /> : icon}
      <Txt className="flex-1 text-[12.5px] leading-[18px]">{children}</Txt>
    </View>
  );
}

/** 5 あなたとのつながり：フォローの関係・会った日・はじめてのやりとり・星座での近さ・どちらもフォローしている人 */
export function Connection({ pubkey, following }: { pubkey: string; following: string[] | null }) {
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const metAt = useMetAt(me, pubkey);
  const talks = useInteractions(me ?? null, pubkey);
  const { stars } = useConstellation(me ?? null);
  const rank = stars.findIndex((s) => s.pubkey === pubkey);
  const both = useMemo(() => (following ? following.filter((p) => p !== me && p !== pubkey && follows.has(p)) : []), [following, follows, me, pubkey]);
  const shown = both.slice(0, 3);
  usePreloadProfiles(shown);
  // 名前を出す 2 人の分だけを見る（全員の名簿を見ると、だれかのプロフィールが届くたびに描き直していた）
  const nameProfiles = useUserProfilesStore(useShallow((s) => both.slice(0, 2).map((p) => s.profiles.get(p))));
  if (!me || me === pubkey) return null;
  const iFollow = follows.has(pubkey);
  const theyFollow = !!following?.includes(me);
  const relation = iFollow && theyFollow ? "相互フォロー" : theyFollow ? "フォローされています" : iFollow ? "あなたがフォロー中" : "";
  const names = both.slice(0, 2).map((p, i) => displayName(nameProfiles[i], p));
  const total = talks ? talks.mine + talks.theirs : 0;
  return (
    <CardBox title="あなたとのつながり" right={relation}>
      <View className="gap-[8px]">
        {metAt ? (
          <Line icon="users">
            名刺を交換した日 <Txt className="text-[12.5px] font-bold">{dateText(metAt)}</Txt>
          </Line>
        ) : null}
        {talks === null ? (
          <Loading label="やりとりを数えています" className="text-[11px]" />
        ) : talks.first ? (
          <Line icon="calendar">
            はじめてのやりとり{" "}
            <Txt className="text-[12.5px] font-bold">
              {talks.earlier ? `${monthText(talks.first)}より前` : monthText(talks.first)}
            </Txt>
            {`　やりとり ${formatNumber(total)}${talks.earlier ? "+" : ""} 回`}
          </Line>
        ) : (
          <Line icon="calendar">まだやりとりはありません</Line>
        )}
        {rank >= 0 ? (
          <Line icon="heart">
            よく反応しあう仲　<Txt className="text-[12.5px] font-bold">あなたの星座で {rank + 1} 番目</Txt>
          </Line>
        ) : null}
        {both.length > 0 ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`${names.join("、")}${both.length > 2 ? ` ほか ${both.length - 2} 人` : ""}をどちらもフォローしています`}
            onPress={() => router.push({ pathname: "/follows/[pubkey]", params: { pubkey, mode: "following" } })}
            className="flex-row items-center gap-[9px]"
          >
            <View className="flex-row" style={{ width: 22 + (shown.length - 1) * 14 }}>
              {shown.map((p, i) => (
                <View key={p} className="absolute rounded-full border-2 border-panel" style={{ left: i * 14 }}>
                  <Avatar pubkey={p} size={22} />
                </View>
              ))}
              <View style={{ height: 26 }} />
            </View>
            <Txt className="flex-1 text-[12.5px] leading-[18px]" numberOfLines={2}>
              <Txt className="text-[12.5px] font-bold">{names.join("、")}</Txt>
              {both.length > 2 ? ` ほか ${formatNumber(both.length - 2)} 人` : ""}をどちらもフォロー
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </CardBox>
  );
}

/** のろしの記録で見せる週の数（名刺の幅に収まる分） */
const RECORD_WEEKS = 20;
const CELL_GAP = 3;

/** 7 のろしの記録：この 20 週ほどの投稿をマス目で。押すと「日記」のタブ（1 年ぶん） */
export function NoroshiRecord({ pubkey, onOpen }: { pubkey: string; onOpen: () => void }) {
  const { colors } = useTheme();
  const now = useNow();
  // 名刺の分は短く・少なく取る（開くたびに 1 年ぶんを取りに行かない）
  const { counts, loading } = useDiary(pubkey, RECORD_WEEKS * 7, 3);
  const weeks = useMemo(() => buildGrid(counts, now, RECORD_WEEKS), [counts, now]);
  const total = useMemo(() => weeks.flat().reduce((n, c) => n + c.count, 0), [weeks]);
  const max = Math.max(1, ...weeks.flat().map((c) => c.count));
  const shade = (n: number) => {
    if (n === 0) return colors.chip;
    const r = n / max;
    if (r <= 0.25) return `${colors.accent}55`;
    if (r <= 0.5) return `${colors.accent}99`;
    if (r <= 0.75) return colors.accent;
    return colors.deep;
  };
  return (
    <CardBox
      title="のろしの記録"
      right={loading ? <Loading label="数えています" className="text-[11px]" /> : `この ${RECORD_WEEKS} 週で ${formatNumber(total)} 投稿`}
      onPress={onOpen}
      label={`のろしの記録：この ${RECORD_WEEKS} 週で ${total} 投稿。押すと 1 年ぶんの日記`}
    >
      <View className="flex-row" style={{ gap: CELL_GAP }}>
        {weeks.map((col, w) => (
          <View key={w} className="flex-1" style={{ gap: CELL_GAP }}>
            {col.map((c) => (
              <View key={c.key} style={{ aspectRatio: 1, borderRadius: 3, backgroundColor: c.future ? "transparent" : shade(c.count) }} />
            ))}
          </View>
        ))}
      </View>
      <Txt tone="sub" className="text-[11px]">
        押すと、1 年ぶんの日記が開きます
      </Txt>
    </CardBox>
  );
}

/** 9 よくもらうスタンプ（読み込んだ投稿の分を数える）。数つきの札で大きく */
export function StampShelf({ ids }: { ids: string[] }) {
  // この人の投稿の分だけを見る（全部の投稿の数を見ると、0.2 秒ごとの数の書き込みのたびに数え直していた）
  const stats = useStatsStore(useShallow((s) => ids.map((id) => s.byId[id])));
  const top = useMemo(() => {
    const count: Record<string, number> = {};
    const urls: Record<string, string> = {};
    for (const st of stats) {
      if (!st) continue;
      for (const [label, n] of Object.entries(st.emojis)) count[label] = (Object.hasOwn(count, label) ? count[label] : 0) + n;
      Object.assign(urls, st.emojiUrls);
    }
    return Object.entries(count)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, n]) => ({ label, n, url: Object.hasOwn(urls, label) ? urls[label] : undefined }));
  }, [stats]);
  if (top.length === 0) return null;
  return (
    <CardBox title="よくもらうスタンプ">
      <View className="flex-row flex-wrap gap-[8px]">
        {top.map((r) => (
          <View
            key={r.label}
            className="flex-row items-center gap-[6px] rounded-[14px] bg-chip px-[10px] py-[6px]"
            accessibilityLabel={`${r.label === "+" || r.label === "♥" ? "いいね" : r.label} ${r.n} 回`}
          >
            <ReactionGlyph label={r.label === "♥" ? "❤️" : r.label} url={r.url} size={22} />
            <Txt tone="sub" className="text-[12px] font-bold">
              {formatNumber(r.n)}
            </Txt>
          </View>
        ))}
      </View>
    </CardBox>
  );
}
