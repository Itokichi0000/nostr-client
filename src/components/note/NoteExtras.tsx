// 投稿の本文の下に出す、追加の中身：翻訳・投票（NIP-88）・消える時刻（NIP-40）・コミュニティ（NIP-72）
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
import { clearTranslation, languageName, setTranslationHidden, translateNote, useTranslations } from "@/lib/translate";
import { useTranslatePrefs } from "@/lib/translatePrefs";
import { detectLang, type PostLang } from "@/lib/langDetect";
import { getLang, t } from "@/i18n";
import { useAccount, useCanSign } from "@/nostr/account";
import { useCommunity } from "@/nostr/community";
import { parsePoll, usePollResult, vote, type Poll } from "@/nostr/polls";
import { useTheme } from "@/theme/ThemeProvider";
import { VanishWatch } from "@/components/scene2/VanishSmoke";

/** NIP-40：消える時刻（なければ undefined） */
export function expirationOf(e: NDKEvent): number | undefined {
  const v = Number(e.tags.find((t) => t[0] === "expiration")?.[1]);
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

function remain(sec: number): string {
  if (sec < 3600) return t("{n} 分", { n: Math.max(1, Math.round(sec / 60)) });
  if (sec < 86400) return t("{n} 時間", { n: Math.round(sec / 3600) });
  return t("{n} 日", { n: Math.round(sec / 86400) });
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
      toast(t("投票は署名方式でログインすると使えます"), "error");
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
    <View className="gap-[6px]" accessibilityLabel={t("投票")}>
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
            accessibilityLabel={showResult ? t("{label}、{pct}%、{n} 票", { label: o.label, pct, n }) : o.label}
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
          accessibilityLabel={t("{n} つに投票する", { n: picked.length })}
          disabled={busy}
          onPress={() => void submit(picked)}
          className="self-start rounded-full bg-accent px-[14px] py-[7px]"
        >
          <Txt tone="panel" className="text-[13px] font-bold">
            {t("{n} つに投票する", { n: picked.length })}
          </Txt>
        </Pressable>
      ) : null}
      <Txt tone="sub" className="text-[11.5px]">
        {t("{n} 人が投票", { n: result.voters })} · {poll.multiple ? t("いくつでも選べる") : t("1 つ選ぶ")} ·{" "}
        {closed ? t("締め切りました") : poll.endsAt ? t("あと {time} で締め切り", { time: remain(poll.endsAt - now) }) : t("締め切りなし")}
        {voted && !closed ? ` · ${t("選び直せます")}` : ""}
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
      accessibilityLabel={t("コミュニティ {name} を開く", { name: c?.name ?? "" })}
      onPress={() => {
        const naddr = safeNaddr(34550, author, d.join(":"));
        if (naddr) router.push(`/community/${naddr}`);
      }}
      hitSlop={4}
      className="flex-row items-center gap-[4px] self-start rounded-full bg-soft px-[9px] py-[3px]"
    >
      <Icon name="users" size={12} tone="accent" />
      <Txt tone="accent" className="text-[11.5px] font-bold" numberOfLines={1}>
        {c?.name ?? t("コミュニティ")}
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
        {t("あと {time} で消える", { time: remain(expires - now) })}
      </Txt>
    </View>
  );
}

/** 訳（「翻訳する」を押したとき・自動で訳したとき）。「原文を表示」でしまう（訳は覚えたまま） */
function Translation({ id }: { id: string }) {
  const tr = useTranslations((s) => s.byId[id]);
  if (!tr || (tr.state === "done" && tr.hidden)) return null;
  return (
    <View className="gap-[3px] rounded-[14px] bg-chip px-[11px] py-[8px]" accessibilityLabel={t("訳")}>
      <View className="flex-row items-center gap-[5px]">
        <Icon name="translate" size={12} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[11px]" numberOfLines={2}>
          {tr.state === "done"
            ? tr.via
              ? tr.from
                ? t("{lang}から訳しました（{host}）", { lang: languageName(tr.from), host: tr.via })
                : t("訳しました（{host}）", { host: tr.via })
              : t("{lang}から訳しました（この端末の中で）", { lang: languageName(tr.from) })
            : tr.state === "loading"
              ? t("訳しています…")
              : t("訳せませんでした")}
        </Txt>
        {tr.state === "done" ? (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setTranslationHidden(id, true)}>
            <Txt tone="accent" className="text-[11px] font-bold">
              {t("原文を表示")}
            </Txt>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={t("訳を閉じる")} hitSlop={8} onPress={() => clearTranslation(id)}>
            <Icon name="close" size={12} tone="sub" />
          </Pressable>
        )}
      </View>
      {tr.state === "done" ? (
        <Txt className="text-[14.5px] leading-[22px]" selectable>
          {tr.text}
        </Txt>
      ) : tr.state === "error" ? (
        <Txt tone="hot" className="text-[12.5px]">
          {tr.message}
        </Txt>
      ) : null}
    </View>
  );
}

/** 本文を読む投稿の種類（短文・話題・コメント・写真の説明） */
const TEXT_KINDS = new Set([1, 11, 20, 1111]);

/**
 * 画面の言葉と違う言葉で書かれていれば、その言葉（「翻訳する」を出すか・自動で訳すか）。
 * 自分の投稿・閲覧注意の投稿・訳さないと決めた言葉は null
 */
export function foreignLangOf(event: NDKEvent, me: string | null | undefined, never: PostLang[]): PostLang | null {
  if (!TEXT_KINDS.has(event.kind ?? -1) || event.pubkey === me || !event.content.trim()) return null;
  if (event.tags.some((tag) => tag[0] === "content-warning")) return null;
  const lang = detectLang(event.content, event.tags);
  if (!lang || lang === "other" || lang === getLang() || never.includes(lang)) return null;
  return lang;
}

/** 本文の下の「翻訳する」（X の「ポストを翻訳」と同じ）。押したときだけ訳す・Google 翻訳を開く */
function TranslateLink({ event, from }: { event: NDKEvent; from: PostLang }) {
  const loading = useTranslations((s) => s.byId[event.id]?.state === "loading");
  return (
    <Pressable
      accessibilityRole="button"
      disabled={loading}
      hitSlop={6}
      onPress={() => {
        feedback.tap();
        void translateNote(event.id, event.content, from);
      }}
      className="flex-row items-center gap-[4px] self-start"
      style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
    >
      <Icon name="translate" size={12} tone="accent" />
      <Txt tone="accent" className="text-[12.5px] font-bold">
        {loading ? t("訳しています…") : t("翻訳する")}
      </Txt>
    </Pressable>
  );
}

/** 本文の下の、訳・投票・消える時刻・コミュニティ */
export const NoteExtras = memo(function NoteExtras({ event }: { event: NDKEvent }) {
  const poll = useMemo(() => parsePoll(event), [event]);
  const expires = expirationOf(event);
  const community = event.tags.find((t) => (t[0] === "A" || t[0] === "a") && t[1]?.startsWith("34550:"))?.[1];
  const translated = useTranslations((s) => !!s.byId[event.id]);
  // 訳を出していない（しまった）ときだけ、本文の下に「翻訳する」
  const showingTranslation = useTranslations((s) => {
    const e = s.byId[event.id];
    return !!e && !(e.state === "done" && e.hidden);
  });
  const me = useAccount((s) => s.pubkey);
  const showLink = useTranslatePrefs((s) => s.showLink);
  const never = useTranslatePrefs((s) => s.never);
  const from = useMemo(() => (showLink ? foreignLangOf(event, me, never) : null), [event, me, never, showLink]);
  const link = !!from && !showingTranslation;
  if (!poll && !expires && !community && !translated && !link) return null;
  return (
    <View className="gap-[6px]">
      {link ? <TranslateLink event={event} from={from} /> : null}
      {translated ? <Translation id={event.id} /> : null}
      {poll ? <PollView event={event} poll={poll} /> : null}
      <View className="flex-row flex-wrap items-center gap-[6px]">
        {community ? <CommunityBadge coord={community} /> : null}
        {expires ? <ExpiryBadge expires={expires} /> : null}
        {/* 遊び機能（初期オン）：見ているあいだに消えるとき、煙を上げる */}
        {expires ? <VanishWatch id={event.id} expires={expires} /> : null}
      </View>
    </View>
  );
});
