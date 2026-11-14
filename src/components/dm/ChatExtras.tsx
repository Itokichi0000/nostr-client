// DM の画面の、LINE・Discord のような部品：投票のカード・真ん中の知らせ・アナウンスの帯・メンションの候補・文の書式（太字・コード・ネタバレ）
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Txt, type Tone } from "@/components/Txt";
import { displayName } from "@/lib/format";
import { MENTION_ALL, type PollTally } from "@/nostr/dm/extras";
import type { DmMessage } from "@/nostr/dm/types";
import { useTheme } from "@/theme/ThemeProvider";
import { withAlpha } from "@/theme/themes";
import { isEnglish, t } from "@/i18n";

/**
 * グループでの呼び名があれば「呼び名（プロフィールの名前）」、なければプロフィールの名前。
 * 呼び名は本人がいくらでも決められるので（ほかの参加者と同じ名前にして、なりすませる）、プロフィールの名前も並べる
 */
export function useMemberName(pubkey: string, nicks?: Map<string, string>): string {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  const nick = nicks?.get(pubkey);
  return nick && nick !== name ? t("{nick}（{name}）", { nick, name }) : name;
}

// ─── 投票 ───

/** 投票のカード（LINE の投票）。押すと答える。いくつでも選べる投票は、押すたびに付け外し */
export function PollCard({
  m,
  tally,
  mine,
  canVote,
  onVote,
  onLongPress,
}: {
  m: DmMessage;
  tally: PollTally;
  mine: boolean;
  canVote: boolean;
  onVote: (choices: number[]) => void;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const poll = m.x!.poll!;
  const total = Math.max(1, tally.counts.reduce((a, b) => a + b, 0));
  const press = (i: number) => {
    if (!canVote) return;
    const on = tally.mine.includes(i);
    if (poll.multi) onVote(on ? tally.mine.filter((c) => c !== i) : [...tally.mine, i].sort((a, b) => a - b));
    else onVote(on ? [] : [i]);
  };
  return (
    <Pressable
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityLabel={t("投票：{q}。{n} 人が答えました", { q: poll.question, n: tally.voters })}
      className="gap-[8px] rounded-[18px] border border-line bg-panel px-[13px] py-[11px]"
      style={{ width: 270, alignSelf: mine ? "flex-end" : "flex-start" }}
    >
      <View className="flex-row items-center gap-[6px]">
        <View className="h-[24px] w-[24px] items-center justify-center rounded-[8px] bg-soft">
          <Icon name="poll" size={14} tone="accent" />
        </View>
        <Txt tone="accent" className="text-[11.5px] font-bold">
          {t("投票")}
          {poll.multi ? t("（いくつでも）") : ""}
        </Txt>
      </View>
      <Txt round className="text-[15px] leading-[21px]">
        {poll.question}
      </Txt>
      {poll.options.map((o, i) => {
        const n = tally.counts[i] ?? 0;
        const chosen = tally.mine.includes(i);
        return (
          <Pressable
            key={i}
            accessibilityRole={poll.multi ? "checkbox" : "radio"}
            accessibilityState={{ checked: chosen, disabled: !canVote }}
            aria-checked={chosen}
            accessibilityLabel={t("{o}、{n} 票", { o, n }) + (chosen ? t("、選んでいます") : "")}
            onPress={() => press(i)}
            className="overflow-hidden rounded-[12px] border"
            style={({ pressed }) => ({ borderColor: chosen ? colors.accent : colors.line, opacity: pressed ? 0.7 : 1 })}
          >
            <View
              pointerEvents="none"
              style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${(n / total) * 100}%`, backgroundColor: withAlpha(colors.accent, chosen ? 0.22 : 0.1) }}
            />
            <View className="flex-row items-center gap-[8px] px-[10px] py-[8px]">
              <View
                className="h-[18px] w-[18px] items-center justify-center"
                style={{ borderRadius: poll.multi ? 5 : 9, borderWidth: 1.5, borderColor: chosen ? colors.accent : colors.sub, backgroundColor: chosen ? colors.accent : "transparent" }}
              >
                {chosen ? <Icon name="check" size={11} color={colors.panel} weight={3} /> : null}
              </View>
              <Txt className="flex-1 text-[13.5px]">{o}</Txt>
              <Txt tone={chosen ? "accent" : "sub"} className="text-[12px] font-bold">
                {n}
              </Txt>
            </View>
          </Pressable>
        );
      })}
      <Txt tone="sub" className="text-[11px]">
        {t("{n} 人が答えました", { n: tally.voters })}
        {canVote ? (poll.multi ? t(" · 押すと付け外し") : t(" · もう一度押すと取り消し")) : ""}
      </Txt>
    </Pressable>
  );
}

// ─── 真ん中の知らせ ───

/** 送信取消・アナウンス・アイコン・呼び名・退出・名前の変更を、会話の真ん中に小さく（LINE と同じ） */
export function SystemLine({ m, nicks, onPress }: { m: DmMessage; nicks: Map<string, string>; onPress?: () => void }) {
  const name = useMemberName(m.sender, nicks);
  const x = m.x!;
  // 日本語は「{name} が〜しました」の形。英語は文ごとに訳す
  const what = x.unsend
    ? t("{name} がメッセージの送信を取り消しました", { name })
    : x.announce !== undefined
      ? x.announce
        ? t("{name} がアナウンスしました", { name })
        : t("{name} がアナウンスを外しました", { name })
      : x.icon
        ? t("{name} がグループのアイコンを {icon} にしました", { name, icon: x.icon })
        : x.nick !== undefined
          ? x.nick
            ? t("{name} が呼び名を「{nick}」にしました", { name, nick: x.nick })
            : t("{name} が呼び名を元に戻しました", { name })
          : x.leave
            ? t("{name} がグループを退出しました", { name })
            : x.system === "create"
              ? t("{name} がグループを作りました", { name })
              : m.subject
                ? t("{name} がグループの名前を「{subject}」に変えました", { name, subject: m.subject })
                : t("{name} がグループの名前を変えました", { name });
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      disabled={!onPress}
      onPress={onPress}
      className="mt-[10px] self-center rounded-full bg-chip px-[12px] py-[4px]"
      style={{ maxWidth: "90%" }}
    >
      <Txt tone="sub" className="text-center text-[11.5px]" numberOfLines={2}>
        {what}
      </Txt>
    </Pressable>
  );
}

// ─── アナウンス ───

/** いまのアナウンス（全員の会話の上に出る）。押すとその場所へ、✕ で外す（全員から外れる） */
export function AnnouncementBar({ m, text, onPress, onRemove }: { m: DmMessage; text: string; onPress: () => void; onRemove?: () => void }) {
  const name = useProfileValue(m.sender);
  return (
    <View className="flex-row items-center gap-[8px] border-b border-line bg-soft py-[6px] pl-[12px] pr-[6px]">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("アナウンス：{text}。押すとその場所へ", { text })}
        onPress={onPress}
        className="flex-1 flex-row items-center gap-[8px]"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View className="h-[28px] w-[28px] items-center justify-center rounded-[9px] bg-accent">
          <Icon name="megaphone" size={14} tone="panel" />
        </View>
        <View className="flex-1">
          <Txt tone="accent" className="text-[11px] font-bold" numberOfLines={1}>
            {t("アナウンス · {name}", { name: displayName(name, m.sender) })}
          </Txt>
          <Txt className="text-[13px]" numberOfLines={1}>
            {text || t("（メッセージ）")}
          </Txt>
        </View>
      </Pressable>
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("アナウンスを外す")} onPress={onRemove} hitSlop={6} className="h-[32px] w-[32px] items-center justify-center">
          <Icon name="close" size={16} tone="sub" />
        </Pressable>
      ) : null}
    </View>
  );
}

// ─── メンションの候補 ───

/** 「@」を打ったときの候補（グループの参加者と @みんな） */
export function MentionSuggestions({
  members,
  query,
  nicks,
  onPick,
}: {
  members: string[];
  query: string;
  nicks: Map<string, string>;
  onPick: (label: string, pubkey: string | null) => void;
}) {
  const profiles = useUserProfilesStore(useShallow((s) => members.map((p) => s.profiles.get(p))));
  const list = useMemo(() => {
    const q = query.toLowerCase();
    const people = members
      .map((p, i) => {
        const real = displayName(profiles[i], p);
        const nick = nicks.get(p);
        // 呼び名のときは、下にプロフィールの名前も出す（なりすましに気づけるように）
        return { pubkey: p, name: nick ?? real, real: nick && nick !== real ? real : undefined };
      })
      .filter((x) => !q || x.name.toLowerCase().includes(q) || !!x.real?.toLowerCase().includes(q));
    return people.slice(0, 8);
  }, [members, profiles, nicks, query]);
  const all = !query || "みんなalleveryone".includes(query.toLowerCase()); // i18n-ignore（打った言葉と比べる）
  // 英語の画面では @everyone を入れる（受け取る側の extras.ts は @みんな・@all・@everyone のどれも読む）
  const allLabel = isEnglish() ? "@everyone" : MENTION_ALL;
  if (list.length === 0 && !all) return null;
  return (
    <View className="mx-[10px] mb-[4px] overflow-hidden rounded-[16px] border border-line bg-panel" accessibilityLabel={t("メンションの候補")}>
      <ScrollView keyboardShouldPersistTaps="always" style={{ maxHeight: 200 }}>
        {all ? (
          <Suggest label={allLabel} sub={t("参加者みんなに知らせる")} onPress={() => onPick(allLabel, null)} icon={<Icon name="users" size={18} tone="accent" />} />
        ) : null}
        {list.map((x) => (
          <Suggest key={x.pubkey} label={`@${x.name}`} sub={x.real} onPress={() => onPick(`@${x.name}`, x.pubkey)} icon={<Avatar pubkey={x.pubkey} size={28} />} />
        ))}
      </ScrollView>
    </View>
  );
}

function Suggest({ label, sub, icon, onPress }: { label: string; sub?: string; icon: ReactNode; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{label} を入れる", { label })}
      onPress={onPress}
      className="flex-row items-center gap-[10px] px-[12px] py-[7px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View className="h-[28px] w-[28px] items-center justify-center rounded-full bg-soft">{icon}</View>
      <View className="flex-1">
        <Txt className="text-[14px] font-bold" numberOfLines={1}>
          {label}
        </Txt>
        {sub ? (
          <Txt tone="sub" className="text-[11px]">
            {sub}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

// ─── 文の書式（Discord と同じ書き方） ───

type Piece = { kind: "plain" | "bold" | "code" | "spoiler"; text: string };

const MARKS: { open: string; close: string; kind: Piece["kind"] }[] = [
  { open: "||", close: "||", kind: "spoiler" },
  { open: "**", close: "**", kind: "bold" },
  { open: "`", close: "`", kind: "code" },
];

/** **太字**・`コード`・||ネタバレ|| を切り分ける（入れ子は読まない。正規表現を使わず前から順に探す） */
export function splitFormat(text: string): Piece[] {
  if (!text.includes("*") && !text.includes("`") && !text.includes("||")) return [{ kind: "plain", text }];
  const out: Piece[] = [];
  let i = 0;
  let plain = "";
  while (i < text.length) {
    let matched = false;
    for (const mk of MARKS) {
      if (!text.startsWith(mk.open, i)) continue;
      const end = text.indexOf(mk.close, i + mk.open.length);
      // 中が空・改行をまたぐものは書式にしない
      if (end <= i + mk.open.length) continue;
      const inner = text.slice(i + mk.open.length, end);
      if (inner.includes("\n") && mk.kind !== "code") continue;
      if (plain) out.push({ kind: "plain", text: plain });
      plain = "";
      out.push({ kind: mk.kind, text: inner });
      i = end + mk.close.length;
      matched = true;
      break;
    }
    if (!matched) {
      plain += text[i];
      i += 1;
    }
  }
  if (plain) out.push({ kind: "plain", text: plain });
  return out;
}

/** 書式つきの文（吹き出しの中の文のかたまりに使う） */
export function FormattedText({ text, tone }: { text: string; tone: Tone }) {
  const pieces = useMemo(() => splitFormat(text), [text]);
  if (pieces.length === 1 && pieces[0].kind === "plain") return <>{text}</>;
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === "plain" ? (
          p.text
        ) : p.kind === "bold" ? (
          <Txt key={i} inherit className="font-bold">
            {p.text}
          </Txt>
        ) : p.kind === "code" ? (
          <Txt key={i} inherit style={{ fontFamily: "monospace", backgroundColor: "rgba(127,127,127,0.18)" }}>
            {` ${p.text} `}
          </Txt>
        ) : (
          <Spoiler key={i} text={p.text} tone={tone} />
        ),
      )}
    </>
  );
}

/** ネタバレ（押すまで塗りつぶす） */
function Spoiler({ text, tone }: { text: string; tone: Tone }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const fill = tone === "panel" ? colors.deep : colors.sub;
  return (
    <Txt
      inherit
      accessibilityRole="button"
      accessibilityLabel={open ? text : t("ネタバレ。押すと見える")}
      onPress={() => setOpen(true)}
      style={open ? { backgroundColor: withAlpha(fill, 0.18) } : { backgroundColor: fill, color: fill }}
    >
      {text}
    </Txt>
  );
}
