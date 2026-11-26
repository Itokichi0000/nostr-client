import { NDKKind, NDKSubscriptionCacheUsage, type NDKEvent } from "@nostr-dev-kit/ndk";
import { FlashList } from "@shopify/flash-list";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { DashedLine } from "@/components/DashedLine";
import { Icon } from "@/components/icons/Icon";
import { NoteRow, ReactionGlyph } from "@/components/note/NoteRow";
import { PersonRow } from "@/components/PersonRow";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { formatNumber } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { genuineGate } from "@/nostr/genuineCopies";
import { subscribeRole } from "@/nostr/relayUse";
import { reactionLabel } from "@/nostr/stats";
import { isMediaUrl } from "@/lib/mediaUrl";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { ListGuard } from "@/components/ListGuard";
import { readZapReceipt } from "@/nostr/zapReceipt";
import { useNote } from "@/nostr/eventCache";
import { zapReceiptVerdict } from "@/nostr/zapProvider";
import { zapRecipientsOf, type ZapVerdict } from "@/nostr/zapRecipients";
import { useTheme } from "@/theme/ThemeProvider";
import { openAddEmojiSheet } from "@/components/emoji/addEmojiSheet";
import { t } from "@/i18n";

type Tab = "like" | "repost" | "quote" | "zap";
type Row = { key: string; pubkey: string; at: number; label?: string; url?: string; sats?: number; comment?: string; event?: NDKEvent; unverified?: boolean };

/** 投稿に反応した人（いいね・リポスト・引用・Zap）の一覧。引用は X の「引用」のように、引用した投稿ごと出す */
export default function ReactionsScreen() {
  const { colors } = useTheme();
  const { id, tab: firstTab } = useLocalSearchParams<{ id: string; tab?: string }>();
  // スレッドの主役の数（「リポスト 3」など）から来たときは、そのタブを開く
  const [tab, setTab] = useState<Tab>(() => (["like", "repost", "quote", "zap"].includes(firstTab ?? "") ? (firstTab as Tab) : "like"));
  const [events, setEvents] = useState<NDKEvent[]>([]);
  const [eose, setEose] = useState(false);
  /** Zap の受領（確かめる前） */
  const [zapEvents, setZapEvents] = useState<NDKEvent[]>([]);
  /** Zap の受領（id）ごとの確かめの答え */
  const [verdicts, setVerdicts] = useState<Record<string, ZapVerdict>>({});
  /** 確かめを始めた受領 */
  const asked = useRef(new Set<string>());
  // 受け取った人が、この投稿の作者か zap タグの人かを確かめるため、投稿そのもの（署名を確かめた本物）を読む
  const post = useNote(id);

  useEffect(() => {
    if (!id) return;
    const map = new Map<string, NDKEvent>();
    const zaps = new Map<string, NDKEvent>();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let zapTimer: ReturnType<typeof setTimeout> | null = null;
    // 人の名前で並べるので、署名を確かめてから（NDK は確かめる前に渡してくる。偽の写しが先に届いても、本物の写しを通す）
    const take = (e: NDKEvent) => {
      if (stopped || map.has(e.id)) return;
      map.set(e.id, e);
      if (!timer) timer = setTimeout(() => ((timer = null), setEvents([...map.values()])), 100);
    };
    const gate = genuineGate((e) => {
      if (e.kind !== NDKKind.Zap) return take(e);
      // Zap の受領は、投稿が届いてから確かめる（下の effect）
      if (stopped || zaps.has(e.id)) return;
      zaps.set(e.id, e);
      if (!zapTimer) zapTimer = setTimeout(() => ((zapTimer = null), setZapEvents([...zaps.values()])), 100);
    });
    // 書き手のない問い合わせなので、ふだん読むリレーにだけ聞く（反応の数と同じ。NDK に任せると DM 用リレー・部屋・検索のリレーにも送っていた）。
    // 反応のとても多い投稿でも受け取りすぎないよう、1 つのリレーから 1000 件まで
    const sub = subscribeRole(
      { kinds: [NDKKind.Reaction, NDKKind.Repost, NDKKind.GenericRepost, NDKKind.Zap], "#e": [id], limit: 1000 },
      {
        closeOnEose: false,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: gate.event,
        onEventDup: (e, relay) => gate.dup(e, relay),
        onEose: () => setEose(true),
      },
      "general",
    );
    return () => {
      stopped = true;
      sub.stop();
      if (timer) clearTimeout(timer);
      if (zapTimer) clearTimeout(zapTimer);
    };
  }, [id]);

  // Zap の受領を確かめる：受け取った人（p タグ）が、この投稿の作者か zap タグの人で（自分宛ての受領に、ほかの人の投稿の
  // e タグを付けて額を出させない）、書いたのが受け取った人の Zap のサーバーのものだけ（だれでも書ける偽の受領で、大きな額で
  // 一覧の上に出させない）。サーバーに聞けないものは額を出さず「?」にする
  useEffect(() => {
    if (!post || post.id !== id) return;
    const recipients = zapRecipientsOf(post);
    for (const e of zapEvents) {
      if (asked.current.has(e.id)) continue;
      asked.current.add(e.id);
      void zapReceiptVerdict(e, recipients).then((v) => setVerdicts((s) => ({ ...s, [e.id]: v })));
    }
  }, [post, id, zapEvents]);

  // 引用（q タグでこの投稿を指す kind 1。NIP-18）。投稿の中身を出すので、署名を確かめてから並べる
  const [quotes, setQuotes] = useState<NDKEvent[]>([]);
  useEffect(() => {
    if (!id) return;
    const map = new Map<string, NDKEvent>();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const gate = genuineGate((e) => {
      if (stopped || map.has(e.id)) return;
      map.set(e.id, e);
      if (!timer) timer = setTimeout(() => ((timer = null), setQuotes([...map.values()])), 100);
    });
    const sub = subscribeRole(
      { kinds: [NDKKind.Text], "#q": [id], limit: 200 },
      {
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.PARALLEL,
        onEvent: (e) => {
          if (e.tags.some((t) => t[0] === "q" && t[1] === id)) gate.event(e);
        },
        onEventDup: (e, relay) => gate.dup(e, relay),
      },
      "general",
    );
    return () => {
      stopped = true;
      sub.stop();
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  const rows = useMemo(() => {
    const out: Record<Tab, Row[]> = { like: [], repost: [], quote: [], zap: [] };
    for (const e of zapEvents) {
      const v = Object.hasOwn(verdicts, e.id) ? verdicts[e.id] : undefined;
      if (v !== "ok" && v !== "unknown") continue;
      const zap = readZapReceipt(e);
      if (!zap || zap.eventId !== id) continue;
      // 確かめられないものは額を出さない（だれでも書ける受領の額なので）
      out.zap.push({ key: e.id, pubkey: zap.sender, at: e.created_at ?? 0, sats: v === "ok" ? zap.sats : undefined, comment: zap.comment, unverified: v !== "ok" });
    }
    for (const e of [...quotes].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)))
      out.quote.push({ key: e.id, pubkey: e.pubkey, at: e.created_at ?? 0, event: e });
    const seen = new Set<string>();
    for (const e of [...events].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))) {
      // 返信へのいいねは、返信先（スレッドの元）の e タグも持っている。反応した先は最後の e タグ（NIP-25）
      if (e.kind !== NDKKind.Zap && e.tags.filter((t) => t[0] === "e").pop()?.[1] !== id) continue;
      const at = e.created_at ?? 0;
      if (e.kind === NDKKind.Reaction) {
        if (e.content === "-" || seen.has(`l:${e.pubkey}`)) continue;
        seen.add(`l:${e.pubkey}`);
        const label = reactionLabel(e.content);
        const emojiUrl = e.tags.find((t) => t[0] === "emoji" && `:${t[1]}:` === label)?.[2];
        const url = isMediaUrl(emojiUrl) ? emojiUrl : undefined;
        out.like.push({ key: e.id, pubkey: e.pubkey, at, label, url });
      } else if (e.kind === NDKKind.Zap) {
        continue;
      } else {
        if (seen.has(`r:${e.pubkey}`)) continue;
        seen.add(`r:${e.pubkey}`);
        out.repost.push({ key: e.id, pubkey: e.pubkey, at });
      }
    }
    out.zap.sort((a, b) => (b.sats ?? 0) - (a.sats ?? 0));
    return out;
  }, [events, quotes, id, zapEvents, verdicts]);

  const total = rows.zap.reduce((n, r) => n + (r.sats ?? 0), 0);
  const tabs: { id: Tab; label: string }[] = [
    { id: "like", label: t("いいね {n}", { n: rows.like.length }) },
    { id: "repost", label: t("リポスト {n}", { n: rows.repost.length }) },
    { id: "quote", label: t("引用 {n}", { n: rows.quote.length }) },
    // 人数で並べる（金額の合計は見出しに出す）
    { id: "zap", label: `Zap ${rows.zap.length}` },
  ];

  return (
    <ScreenFrame>
      <Window title={total > 0 ? t("反応した人 · ⚡ {sats} sats", { sats: formatNumber(total) }) : t("反応した人")} onClose={goBack}>
        <View className="flex-row border-b border-line">
          {tabs.map((t, i) => {
            const selected = tab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => setTab(t.id)}
                className={`h-[40px] flex-1 items-center justify-center ${selected ? "bg-accent" : ""} ${
                  i > 0 && !selected ? "border-l border-line" : ""
                }`}
              >
                <Txt tone={selected ? "panel" : "fg"} className="text-[12px]" numberOfLines={1}>
                  {t.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <ListGuard>
          <FlashList
            maxItemsInRecyclePool={RECYCLE_POOL}
            data={rows[tab]}
            keyExtractor={(r) => r.key}
            ItemSeparatorComponent={DashedLine}
            getItemType={() => tab}
            renderItem={({ item }) =>
              item.event ? (
                <NoteRow event={item.event} />
              ) : (
                <PersonRow
                  pubkey={item.pubkey}
                  sub={
                    item.comment ? (
                      <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
                        「{item.comment}」
                      </Txt>
                    ) : undefined
                  }
                  right={
                    tab === "like" && item.label && item.url && /^:[A-Za-z0-9_-]{1,64}:$/.test(item.label) ? (
                      // カスタム絵文字は、押すと自分のスタンプに足せる
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("{code} を自分のスタンプに足す", { code: item.label })}
                        hitSlop={8}
                        onPress={() => item.url && openAddEmojiSheet([{ shortcode: (item.label ?? "").slice(1, -1), url: item.url }])}
                      >
                        <ReactionGlyph label={item.label} url={item.url} size={20} />
                      </Pressable>
                    ) : tab === "like" && item.label ? (
                      <ReactionGlyph label={item.label} url={item.url} size={20} />
                    ) : tab === "zap" ? (
                      <View className="flex-row items-center gap-[4px]">
                        <Icon name="zap-filled" size={16} tone="accent" />
                        <Txt
                          round
                          tone="accent"
                          className="text-[24px]"
                          style={{
                            textShadowColor: colors.deep,
                            textShadowOffset: { width: 2, height: 2 },
                            textShadowRadius: 0,
                          }}
                        >
                          {item.unverified ? "?" : formatNumber(item.sats ?? 0)}
                        </Txt>
                      </View>
                    ) : (
                      <Icon name="repost" size={16} tone="sub" />
                    )
                  }
                />
              )
            }
            ListEmptyComponent={
              <View className="p-[12px]">
                {eose ? (
                  <Txt tone="sub" className="text-[12px]">
                    {t("まだありません")}
                  </Txt>
                ) : (
                  <Loading />
                )}
              </View>
            }
          />
        </ListGuard>
      </Window>
    </ScreenFrame>
  );
}
