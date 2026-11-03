// 投稿の本文の下に出す、追加の中身：投票（NIP-88）・消える時刻（NIP-40）・コミュニティ（NIP-72）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { memo, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { useNow } from "@/lib/clock";
import { safeNaddr } from "@/lib/nip19Safe";
import { feedback } from "@/lib/feedback";
import { clearTranslation, languageName, useTranslations } from "@/lib/translate";
import { useAccount, useCanSign } from "@/nostr/account";
import { useCommunity } from "@/nostr/community";
import { parsePoll, usePollResult, vote, type Poll } from "@/nostr/polls";
import { useTheme } from "@/theme/ThemeProvider";
import { isOdai } from "@/nostr/oogiri";
import { OogiriBadge } from "./Oogiri";

/** NIP-40：消える時刻（なければ undefined） */
export function expirationOf(e: NDKEvent): number | undefined {
  const v = Number(e.tags.find((t) => t[0] === "expiration")?.[1]);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

function remain(sec: number): string {
  if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))} 分`;
  if (sec < 86400) return `${Math.round(sec / 3600)} 時間`;
  return `${Math.round(sec / 86400)} 日`;
}

function PollView({ event, poll }: { event: NDKEvent; poll: Poll }) {
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const now = useNow();
  // 投票の relay タグのリレーは、この画面で投票したあとだけ読む（出ただけではつながない）
  const [votedHere, setVotedHere] = useState(false);
  const result = usePollResult(event, poll, me, votedHere);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const closed = !!poll.endsAt && poll.endsAt <= now;
  const voted = result.mine.length > 0;
  const showResult = closed || voted;
  const total = Object.values(result.counts).reduce((a, b) => a + b, 0);

  const submit = async (ids: string[]) => {
    if (!canSign) {
      toast("投票は署名方式でログインすると使えます", "error");
      return;
    }
    setBusy(true);
    try {
      await vote(event, poll, ids);
      setVotedHere(true);
      feedback.sent();
      setPicked([]);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-[6px]" accessibilityLabel="投票">
      {poll.options.map((o) => {
        const n = result.counts[o.id] ?? 0;
        const pct = total > 0 ? Math.round((n / total) * 100) : 0;
        const mine = result.mine.includes(o.id);
        const on = picked.includes(o.id);
        return (
          <Pressable
            key={o.id}
            accessibilityRole={poll.multiple ? "checkbox" : "radio"}
            accessibilityState={{ checked: mine || on, disabled: closed || busy }}
            accessibilityLabel={`${o.label}${showResult ? `、${pct}%、${n} 票` : ""}`}
            disabled={closed || busy}
            onPress={() => {
              feedback.tap();
              if (poll.multiple) setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]));
              else void submit([o.id]);
            }}
            className="overflow-hidden rounded-[14px] bg-chip"
            style={{ borderWidth: 1.5, borderColor: mine || on ? colors.accent : "transparent" }}
          >
            {showResult ? (
              <View
                style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct}%`, backgroundColor: mine ? colors.soft : colors.line }}
              />
            ) : null}
            <View className="flex-row items-center gap-[8px] px-[12px] py-[9px]">
              {poll.multiple ? <Icon name={on || mine ? "check" : "plus"} size={14} tone={on || mine ? "accent" : "sub"} /> : null}
              <Txt className={`flex-1 text-[14px] ${mine ? "font-bold" : ""}`} numberOfLines={2}>
                {o.label}
              </Txt>
              {showResult ? (
                <Txt tone={mine ? "accent" : "sub"} className="text-[12.5px] font-bold">
                  {pct}%
                </Txt>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      {poll.multiple && picked.length > 0 && !closed ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${picked.length} つに投票する`}
          disabled={busy}
          onPress={() => void submit(picked)}
          className="self-start rounded-full bg-accent px-[14px] py-[7px]"
        >
          <Txt tone="panel" className="text-[13px] font-bold">
            {picked.length} つに投票する
          </Txt>
        </Pressable>
      ) : null}
      <Txt tone="sub" className="text-[11.5px]">
        {result.voters} 人が投票 · {poll.multiple ? "いくつでも選べる" : "1 つ選ぶ"} ·{" "}
        {closed ? "締め切りました" : poll.endsAt ? `あと ${remain(poll.endsAt - now)} で締め切り` : "締め切りなし"}
        {voted && !closed ? " · 選び直せます" : ""}
      </Txt>
    </View>
  );
}

function CommunityBadge({ coord }: { coord: string }) {
  const c = useCommunity(coord);
  const [, author, ...d] = coord.split(":");
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`コミュニティ ${c?.name ?? ""} を開く`}
      onPress={() => {
        const naddr = safeNaddr(34550, author, d.join(":"));
        if (naddr) router.push(`/community/${naddr}`);
      }}
      hitSlop={4}
      className="flex-row items-center gap-[4px] self-start rounded-full bg-soft px-[9px] py-[3px]"
    >
      <Icon name="users" size={12} tone="accent" />
      <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
        {c?.name ?? "コミュニティ"}
      </Txt>
    </Pressable>
  );
}

/** 消えるまでの時間（時刻を見るのはこの小さな部品だけ。行全体を 1 分ごとに描き直さない） */
function ExpiryBadge({ expires }: { expires: number }) {
  const now = useNow();
  if (expires <= now) return null;
  return (
    <View className="flex-row items-center gap-[4px] rounded-full bg-chip px-[9px] py-[3px]">
      <Icon name="hourglass" size={12} tone="sub" />
      <Txt tone="sub" className="text-[11.5px]">
        あと {remain(expires - now)} で消える
      </Txt>
    </View>
  );
}

/** 訳（メニューの「翻訳する」を押したときだけ） */
function Translation({ id }: { id: string }) {
  const t = useTranslations((s) => s.byId[id]);
  if (!t) return null;
  return (
    <View className="gap-[3px] rounded-[14px] bg-chip px-[11px] py-[8px]" accessibilityLabel="訳">
      <View className="flex-row items-center gap-[5px]">
        <Icon name="translate" size={12} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[11px]">
          {t.state === "done" ? `${languageName(t.from)}から訳しました（この端末の中で）` : t.state === "loading" ? "訳しています…" : "訳せませんでした"}
        </Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="訳を閉じる" hitSlop={8} onPress={() => clearTranslation(id)}>
          <Icon name="close" size={12} tone="sub" />
        </Pressable>
      </View>
      {t.state === "done" ? (
        <Txt className="text-[14.5px] leading-[22px]" selectable>
          {t.text}
        </Txt>
      ) : t.state === "error" ? (
        <Txt tone="hot" className="text-[12.5px]">
          {t.message}
        </Txt>
      ) : null}
    </View>
  );
}

/** 本文の下の、訳・投票・消える時刻・コミュニティ */
export const NoteExtras = memo(function NoteExtras({ event }: { event: NDKEvent }) {
  const poll = useMemo(() => parsePoll(event), [event]);
  const expires = expirationOf(event);
  const community = event.tags.find((t) => (t[0] === "A" || t[0] === "a") && t[1]?.startsWith("34550:"))?.[1];
  const translated = useTranslations((s) => !!s.byId[event.id]);
  // 大喜利のお題の札
  const odai = isOdai(event);
  if (!poll && !expires && !community && !translated && !odai) return null;
  return (
    <View className="gap-[6px]">
      {translated ? <Translation id={event.id} /> : null}
      {poll ? <PollView event={event} poll={poll} /> : null}
      <View className="flex-row flex-wrap items-center gap-[6px]">
        {odai ? <OogiriBadge id={event.id} /> : null}
        {community ? <CommunityBadge coord={community} /> : null}
        {expires ? <ExpiryBadge expires={expires} /> : null}
      </View>
    </View>
  );
});
