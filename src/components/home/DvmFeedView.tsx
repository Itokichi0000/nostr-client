// おすすめのフィード（NIP-90 DVM）の一覧。ホームのタブと、ためしに見る画面（app/dvm-feed/[pubkey].tsx）で使う。
// 一覧は NoteList に、DVM の並び順のまま渡す（ミュート・安全の設定・たたむ・枠はいつもの一覧と同じ）
import { router } from "expo-router";
import { useEffect, useMemo } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { NoteList } from "@/components/NoteList";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { relativeTime } from "@/lib/format";
import { useAccount, useCanSign } from "@/nostr/account";
import { requestDvmFeed, runKey, useDvmChoices, useDvmInfo, useDvmNotes, useDvmRuns, type DvmRun } from "@/nostr/dvmFeeds";
import type { NoteFeed } from "@/nostr/useNoteFeed";
import { t } from "@/i18n";

const NOOP = () => {};
const NO_IDS: string[] = [];
const NO_HINTS: Record<string, string> = {};

/** DVM の返事を、いつもの一覧（NoteFeed）の形にする */
export function useDvmFeed(pubkey: string | null): { feed: NoteFeed; run: DvmRun | undefined; name: string; canSign: boolean } {
  const me = useAccount((s) => s.pubkey);
  // 開き直した直後は、署名者（ブラウザ拡張・署名アプリなど）の用意が少し遅れる。用意ができてから頼む
  const canSign = useCanSign();
  const key = pubkey ? runKey(me, pubkey) : "";
  const run = useDvmRuns((s) => (key ? s.runs[key] : undefined));
  const info = useDvmInfo(pubkey);
  const choice = useDvmChoices((s) => s.list.find((c) => c.pubkey === pubkey));
  useEffect(() => {
    if (pubkey && canSign) void requestDvmFeed(pubkey);
  }, [pubkey, me, canSign]);
  const notes = useDvmNotes(run?.ids ?? NO_IDS, run?.hints ?? NO_HINTS);
  const busy = run?.status === "asking" || run?.status === "waiting" || run?.status === "processing";
  const feed = useMemo<NoteFeed>(
    () => ({
      key: `dvm:${key}:${run?.at ?? 0}`,
      events: notes.events,
      pending: [],
      eose: !!run && !busy && !notes.loading,
      loadMore: NOOP,
      loadingMore: false,
      exhausted: true,
      // 引っぱって更新：DVM に選び直してもらう
      refreshing: busy && (run?.ids.length ?? 0) > 0,
      trims: 0,
      refresh: () => {
        if (pubkey) void requestDvmFeed(pubkey, true);
      },
      showPending: NOOP,
      setFrozen: NOOP,
      // 反応の数は NoteList が見えている行だけ聞く（この一覧は全部を聞かない）
      statsByView: () => NOOP,
    }),
    [key, run, busy, notes.events, notes.loading, pubkey],
  );
  return { feed, run, name: info?.name ?? choice?.name ?? t("おすすめ"), canSign };
}

const WAITING: Record<string, string> = {
  // 出すところで t() を通す
  asking: "DVM に頼んでいます（署名の確認が出ることがあります）…", // i18n-ignore
  waiting: "DVM の返事を待っています…", // i18n-ignore
  processing: "DVM が投稿を選んでいます…", // i18n-ignore
};

function StatusBar({ name, run, count }: { name: string; run: DvmRun | undefined; count: number }) {
  const now = useNow();
  const busy = run && WAITING[run.status];
  return (
    <View className="flex-row items-center gap-[8px] border-b border-line px-[16px] py-[9px]">
      <Icon name="compass" size={15} tone="accent" />
      <Txt tone="sub" className="flex-1 text-[12px] leading-[17px]" numberOfLines={2}>
        {busy
          ? t(WAITING[run.status])
          : run?.at
            ? t("{name} が選んだ投稿 {n} 件 · {time} · 引っぱると選び直します", { name, n: count, time: relativeTime(Math.floor(run.at / 1000), now) })
            : t("{name} が選んだ投稿 {n} 件 · 引っぱると選び直します", { name, n: count })}
      </Txt>
    </View>
  );
}

export function DvmFeedView({ pubkey }: { pubkey: string }) {
  const { feed, run, name, canSign } = useDvmFeed(pubkey);
  const status = run?.status;
  const retry = () => void requestDvmFeed(pubkey, true);

  if (!canSign && !(run?.ids.length ?? 0))
    return (
      <EmptyState title={t("署名方式でログインすると見られます")} body={t("おすすめのフィードは、あなたの鍵で署名した頼みを DVM に送って選んでもらいます")}>
        <Button label={t("わけとログインのしかた")} icon="key" onPress={explainReadonly} />
      </EmptyState>
    );
  if (status === "paid")
    return (
      <EmptyState title={t("この DVM はお金が要ります")} body={t("{name} は、選ぶのにお金を求めました。Noroshi では、お金の要るフィードは使いません（払いません）。", { name }) + (run?.message ? `\n「${run.message}」` : "")}>
        <Button label={t("ほかのフィードを選ぶ")} icon="compass" onPress={() => router.push("/dvm-feeds")} />
      </EmptyState>
    );
  if ((status === "error" || status === "timeout") && feed.events.length === 0)
    return (
      <EmptyState
        title={status === "timeout" ? t("DVM から返事がありませんでした") : t("DVM がうまく選べませんでした")}
        body={status === "timeout" ? t("{name} がいま動いていないか、リレーに届いていないかもしれません", { name }) : run?.message}
      >
        <Button label={t("もう一度")} icon="repost" onPress={retry} />
      </EmptyState>
    );
  if (!run || ((status === "asking" || status === "waiting" || status === "processing") && run.ids.length === 0))
    return (
      <View className="flex-1">
        <StatusBar name={name} run={run} count={0} />
        <SkeletonRows count={4} />
      </View>
    );
  return (
    <NoteList
      feed={feed}
      header={<StatusBar name={name} run={run} count={feed.events.length} />}
      emptyText={t("{name} は投稿を選びませんでした", { name })}
      emptyAction={{ label: t("もう一度"), icon: "repost", onPress: retry }}
    />
  );
}
