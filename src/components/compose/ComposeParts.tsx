// 投稿画面（app/compose.tsx）の小さな部品：設定の札・道具のボタン・「そのほか」の一覧と行・
// @ と # の候補・連投の切り替え。どれも親から値を受け取って描くだけ（自分で読み込まない）
import type { Dispatch, SetStateAction } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import type { Attachments } from "@/components/compose/Attachments";
import { DrawPlayTools } from "@/components/compose/DrawPlayTools";
import type { ComposePlayChip } from "@/components/compose/play/host";
import { ZapSplitChip, type ZapSplitState } from "@/components/compose/ZapSplit";
import { Kick, useRiseCount } from "@/components/Flair";
import { Handle } from "@/components/Handle";
import { Icon, type IconName } from "@/components/icons/Icon";
import { MOTION, RowPress, Squish } from "@/components/motion";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { THREAD_CHUNK } from "@/lib/thread";
import type { DirectoryEntry } from "@/nostr/directory";

/** 投稿の設定の札（予約・消える・閲覧注意・投票・ライブ配信）。名前つきで、決めたものは中身を出して色を付ける */
export function OptionChip({ icon, label, text, active, onPress }: { icon: IconName; label: string; text: string; active: boolean; onPress: () => void }) {
  // 決めた（予約の時刻を選んだ・閲覧注意にした）瞬間に、札がぷにっと弾む
  const turnedOn = useRiseCount(active);
  return (
    <Squish
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={active ? text : undefined}
      accessibilityState={{ selected: active }}
      onPress={onPress}
    >
      <Kick fire={turnedOn} kind="nudge">
        <View className={`h-[32px] flex-row items-center gap-[5px] rounded-full border px-[11px] ${active ? "border-accent bg-soft" : "border-line bg-panel"}`}>
          <Icon name={icon} size={14} tone={active ? "accent" : "sub"} />
          <Txt tone={active ? "accent" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
            {text}
          </Txt>
          {active ? <Icon name="chevron-down" size={12} tone="accent" /> : null}
        </View>
      </Kick>
    </Squish>
  );
}

/**
 * 投稿画面の道具（写真・メンション・落書き・そのほか）。アイコンの下に短い名前を出す（何の道具かわかるように。2026-11-19 案B）。
 * 読み上げは label（長い名前）。badge は「そのほか」の中で決めてある数
 */
export function LabeledTool({ icon, label, short, active, badge, onPress }: { icon: IconName; label: string; short: string; active?: boolean; badge?: number; onPress: () => void }) {
  return (
    <Squish accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active }} hitSlop={4} onPress={onPress} to={MOTION.pressIcon}>
      <View className="items-center" style={{ minWidth: 48, gap: 1 }}>
        <View>
          <Icon name={icon} size={22} tone={active ? "accent" : "fg"} weight={2.1} />
          {badge ? (
            <View className="absolute -right-[7px] -top-[5px] h-[16px] min-w-[16px] items-center justify-center rounded-full bg-accent px-[3px]">
              <Txt tone="panel" className="text-[10px] font-bold" maxFontSizeMultiplier={1}>
                {badge}
              </Txt>
            </View>
          ) : null}
        </View>
        <Txt tone={active ? "accent" : "sub"} className="text-[10.5px] font-bold" numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {short}
        </Txt>
      </View>
    </Squish>
  );
}

/** 「そのほか」の中の 1 行：アイコン・名前・ひとことの説明。決めたものは右に中身 */
export function OptionRow({ icon, label, title, hint, text, active, onPress }: { icon: IconName; label: string; title: string; hint: string; text: string; active: boolean; onPress: () => void }) {
  return (
    <RowPress accessibilityRole="button" accessibilityLabel={label} accessibilityHint={active ? text : hint} accessibilityState={{ selected: active }} onPress={onPress}>
      <View className="flex-row items-center gap-[12px] px-[14px] py-[9px]">
        <View className={`h-[34px] w-[34px] items-center justify-center rounded-[10px] ${active ? "bg-soft" : "bg-chip"}`}>
          <Icon name={icon} size={18} tone={active ? "accent" : "fg"} />
        </View>
        <View className="flex-1" style={{ minWidth: 0 }}>
          <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
            {title}
          </Txt>
          <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
            {hint}
          </Txt>
        </View>
        {active ? (
          <Txt tone="accent" className="max-w-[45%] text-[12.5px] font-bold" numberOfLines={1}>
            {text}
          </Txt>
        ) : (
          <Icon name="chevron-right" size={16} tone="sub" />
        )}
      </View>
    </RowPress>
  );
}

export function Suggestion({
  entry,
  onPick,
}: {
  entry: DirectoryEntry;
  onPick: (e: DirectoryEntry) => void;
}) {
  // 一覧の行の押し心地（押すとふわっと塗られる。motion.tsx の RowPress）
  return (
    <RowPress
      accessibilityRole="button"
      accessibilityLabel={t("{name} をメンション", { name: entry.name })}
      onPress={() => onPick(entry)}
      className="flex-row items-center gap-[8px] px-[12px] py-[8px]"
    >
      <Avatar pubkey={entry.pubkey} size={24} />
      <Txt tone="accent" className="shrink text-[14px]" numberOfLines={1}>
        {entry.name}
      </Txt>
      {entry.nip05 ? <Handle pubkey={entry.pubkey} nip05={entry.nip05} /> : null}
    </RowPress>
  );
}

/** 「#」の候補（押すとそのタグを入れる） */
export function TagSuggestions({ tags, onPick }: { tags: string[]; onPick: (tag: string) => void }) {
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      scrollsToTop={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 12, paddingVertical: 8 }}
    >
      {tags.map((tag) => (
        <Squish key={tag} accessibilityRole="button" accessibilityLabel={t("#{tag} を入れる", { tag })} onPress={() => onPick(tag)}>
          <View className="rounded-full bg-chip px-[12px] py-[6px]">
            <Txt tone="accent" className="text-[14px] font-bold">
              #{tag}
            </Txt>
          </View>
        </Squish>
      ))}
    </ScrollView>
  );
}

/** 連投にするかの切り替え（長い文を分けて、返信でつなげて上げる） */
export function ThreadToggle({
  threadOn,
  threadCount,
  setThreadOn,
}: {
  threadOn: boolean;
  threadCount: number;
  setThreadOn: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: threadOn }}
      accessibilityLabel={t("連投にする（{n} つに分ける）", { n: threadCount })}
      onPress={() => {
        feedback.tap();
        setThreadOn((v) => !v);
      }}
      className={`mx-[12px] mb-[8px] flex-row items-center gap-[10px] rounded-[16px] rounded-bl-[6px] px-[12px] py-[9px] ${threadOn ? "bg-soft" : "bg-chip"}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      <View className="flex-row items-end gap-[2px]">
        {Array.from({ length: Math.min(threadCount, 5) }, (_, i) => (
          <View
            key={i}
            className={`w-[5px] rounded-full ${threadOn ? "bg-accent" : "bg-line"}`}
            style={{ height: 8 + i * 3 }}
          />
        ))}
      </View>
      <View className="flex-1">
        <Txt
          round
          className={`text-[13px] font-bold ${threadOn ? "text-accent" : ""}`}
        >
          {threadOn
            ? t("{n} つの連投にします", { n: threadCount })
            : t("連投にする（{n} つに分ける）", { n: threadCount })}
        </Txt>
        <Txt tone="sub" className="text-[11.5px] leading-[16px]">
          {t("長い文を {chunk} 文字ほどで区切り、返信でつなげて上げます。番号（1/{n}）が付きます", { chunk: THREAD_CHUNK, n: threadCount })}
        </Txt>
      </View>
      <View
        className={`h-[22px] w-[38px] justify-center rounded-full px-[2px] ${threadOn ? "bg-accent" : "bg-line"}`}
      >
        <View
          className={`h-[18px] w-[18px] rounded-full bg-panel ${threadOn ? "self-end" : "self-start"}`}
        />
      </View>
    </Pressable>
  );
}

/** 投稿の設定の 1 つ（予約・消える・閲覧注意・投票・ライブ配信・写真として出す）。並びは投稿画面の options で決める */
export type ComposeOption<Id extends string = string> = { id: Id; icon: IconName; label: string; text: string; active: boolean; title: string; hint: string };

/** 「そのほか」：投稿の設定を、説明つきの一覧で（札を横に並べると、はみ出して切れていた。2026-11-19 案B） */
export function MoreOptionsPanel<Id extends string>({
  options,
  setMoreOpen,
  runOption,
  zapSplit,
  authorPubkey,
  att,
  playChips,
}: {
  options: ComposeOption<Id>[];
  setMoreOpen: Dispatch<SetStateAction<boolean>>;
  runOption: (id: Id) => void;
  zapSplit: ZapSplitState;
  authorPubkey: string | null | undefined;
  att: Attachments;
  playChips: ComposePlayChip[];
}) {
  return (
    <View className="pt-[4px]" accessibilityLabel={t("投稿の設定")}>
      <View className="flex-row items-center px-[14px] pb-[2px] pt-[6px]">
        <Txt className="flex-1 text-[14px] font-bold">{t("投稿のそのほか")}</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={8} onPress={() => setMoreOpen(false)}>
          <Icon name="chevron-down" size={20} tone="sub" />
        </Pressable>
      </View>
      {options.map((o) => (
        <OptionRow
          key={o.id}
          icon={o.icon}
          label={o.label}
          title={o.title}
          hint={o.hint}
          text={o.text}
          active={o.active}
          onPress={() => {
            setMoreOpen(false);
            runOption(o.id);
          }}
        />
      ))}
      <View className="flex-row flex-wrap px-[12px] pb-[4px] pt-[6px]" style={{ gap: 6 }}>
        <ZapSplitChip split={zapSplit} author={authorPubkey} />
        <DrawPlayTools place="row" att={att} owner={authorPubkey} Tool={OptionChip} />
        <DrawPlayTools place="chips" att={att} owner={authorPubkey} Tool={OptionChip} />
        {playChips.map((c) => (
          <OptionChip key={c.id} icon={c.icon} label={c.label} text={c.text} active={c.active} onPress={c.onPress} />
        ))}
      </View>
    </View>
  );
}
