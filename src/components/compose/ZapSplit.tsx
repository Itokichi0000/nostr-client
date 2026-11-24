// 投稿画面の設定の札「Zap を分ける」：この投稿への Zap を、何人かで分けて受け取る（NIP-57 付録 G の zap タグ）。
// ["zap", 公開鍵, リレー, 重み] を付ける。分ける割合は重み（1〜10）で決め、％で見せる。
// 分けたあとの Zap は、付けた人全員の財布に直接届く（Noroshi はお金をあずからない）
import { useProfileValue } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { Squish } from "@/components/motion";
import { openSheet } from "@/components/overlay/ActionSheet";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { ndk } from "@/nostr/ndk";
import { MAX_ZAP_SPLITS } from "@/nostr/wallet";
import { t } from "@/i18n";

export type SplitPerson = { pubkey: string; weight: number };

const MAX_WEIGHT = 10;

/** 投稿画面が持つ「分ける人」。tags() で投稿に付ける zap タグを作る */
export function useZapSplit() {
  const [people, setPeople] = useState<SplitPerson[]>([]);
  const tags = (): string[][] => {
    // リレーの欄は、その人のプロフィールを読めるリレーの手がかり（アプリのリレー）
    const relay = (ndk.explicitRelayUrls ?? [])[0] ?? "";
    return people.filter((p) => p.weight > 0).map((p) => ["zap", p.pubkey, relay, String(p.weight)]);
  };
  return { people, setPeople, tags };
}
export type ZapSplitState = ReturnType<typeof useZapSplit>;

/** 設定の札。押すと分ける人を選ぶ（フォローしている人から）。選んであるときは、選び直す・やめる */
export function ZapSplitChip({ split, author }: { split: ZapSplitState; author: string | null | undefined }) {
  const [picking, setPicking] = useState(false);
  const active = split.people.length > 0;
  const others = useMemo(() => split.people.filter((p) => p.pubkey !== author).map((p) => p.pubkey), [split.people, author]);
  const onPress = () => {
    if (!active) return setPicking(true);
    openSheet({
      title: t("Zap を {n} 人で分けます", { n: split.people.length }),
      items: [
        { label: t("分ける人を選び直す"), icon: "users", onPress: () => setPicking(true) },
        { label: t("分けるのをやめる"), icon: "close", tone: "hot", onPress: () => split.setPeople([]) },
      ],
    });
  };
  const done = (picked: string[]) => {
    setPicking(false);
    const chosen = picked.filter((pk) => pk !== author).slice(0, MAX_ZAP_SPLITS - 1);
    if (chosen.length === 0) return split.setPeople([]);
    feedback.tap();
    split.setPeople((prev) => {
      const weightOf = (pk: string) => prev.find((p) => p.pubkey === pk)?.weight ?? 1;
      // 自分（投稿する人）も、はじめは同じ割合で入れる（外せる）
      const mine = author ? [{ pubkey: author, weight: prev.length > 0 ? (prev.find((p) => p.pubkey === author)?.weight ?? 0) : 1 }] : [];
      return [...mine.filter((p) => p.weight > 0), ...chosen.map((pk) => ({ pubkey: pk, weight: weightOf(pk) }))];
    });
  };
  return (
    <>
      {/* ほかの設定の札と同じ押し心地（押すと沈み、ばねで戻る） */}
      <Squish
        accessibilityRole="button"
        accessibilityLabel={t("Zap を分ける")}
        accessibilityHint={active ? t("{n} 人で分けます", { n: split.people.length }) : t("この投稿への Zap を、何人かで分けて受け取ります")}
        accessibilityState={{ selected: active }}
        onPress={onPress}
      >
        <View className={`h-[32px] flex-row items-center gap-[5px] rounded-full border px-[11px] ${active ? "border-accent bg-soft" : "border-transparent bg-chip"}`}>
          <Icon name="zap" size={14} tone={active ? "accent" : "sub"} />
          <Txt tone={active ? "accent" : "fg"} className="text-[12.5px] font-bold" numberOfLines={1}>
            {active ? t("Zap を {n} 人で分ける", { n: split.people.length }) : t("Zap を分ける")}
          </Txt>
          {active ? <Icon name="chevron-down" size={12} tone="accent" /> : null}
        </View>
      </Squish>
      {/* 選ぶ画面は開いているときだけ置く（置いたままだと、投稿画面で 1 文字打つたびに、フォローの全員の並びを作り直していた） */}
      {picking ? (
        <PeoplePicker
          visible
          initial={others}
          onDone={done}
          onClose={() => setPicking(false)}
          title={t("Zap を分ける人を選ぶ")}
          searchLabel={t("分ける人を名前でさがす")}
          max={MAX_ZAP_SPLITS - 1}
          doneLabel={(n) => (n === 0 ? t("分けない") : t("{n} 人と分ける", { n }))}
        />
      ) : null}
    </>
  );
}

function Stepper({ label, onPress, disabled, icon }: { label: string; onPress: () => void; disabled: boolean; icon: "minus" | "plus" }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      disabled={disabled}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className={`h-[30px] w-[30px] items-center justify-center rounded-full bg-chip ${disabled ? "opacity-40" : ""}`}
    >
      <Icon name={icon} size={14} tone="fg" />
    </Pressable>
  );
}

function SplitRow({ person, percent, onWeight, onRemove, me }: { person: SplitPerson; percent: number; onWeight: (w: number) => void; onRemove: () => void; me: boolean }) {
  const profile = useProfileValue(person.pubkey);
  const name = me ? t("自分") : displayName(profile, person.pubkey);
  return (
    <View className="flex-row items-center gap-[8px]" accessible={false}>
      <Avatar pubkey={person.pubkey} size={28} />
      <Txt className="flex-1 text-[13px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      <Stepper icon="minus" label={t("{name} の割合を減らす", { name })} disabled={person.weight <= 1} onPress={() => onWeight(person.weight - 1)} />
      <Txt tone="accent" className="w-[44px] text-center text-[13.5px] font-bold" accessibilityLabel={t("{name} は {percent}%", { name, percent })}>
        {`${percent}%`}
      </Txt>
      <Stepper icon="plus" label={t("{name} の割合を増やす", { name })} disabled={person.weight >= MAX_WEIGHT} onPress={() => onWeight(person.weight + 1)} />
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を外す", { name })} hitSlop={8} onPress={onRemove} className="h-[30px] w-[26px] items-center justify-center">
        <Icon name="close" size={14} tone="sub" />
      </Pressable>
    </View>
  );
}

/** 分ける人と割合（本文の下に出す）。選んでいないときは何も出さない */
export function ZapSplitPanel({ split, author }: { split: ZapSplitState; author: string | null | undefined }) {
  const { people, setPeople } = split;
  if (people.length === 0) return null;
  const total = people.reduce((n, p) => n + p.weight, 0);
  return (
    <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="zap" size={15} tone="accent" />
        <Txt round className="flex-1 text-[13px]">
          {t("この投稿への Zap を分けます")}
        </Txt>
      </View>
      {people.map((p) => (
        <SplitRow
          key={p.pubkey}
          person={p}
          me={p.pubkey === author}
          percent={Math.round((p.weight / total) * 100)}
          onWeight={(w) => setPeople((list) => list.map((x) => (x.pubkey === p.pubkey ? { ...x, weight: Math.max(1, Math.min(MAX_WEIGHT, w)) } : x)))}
          onRemove={() =>
            setPeople((list) => {
              const next = list.filter((x) => x.pubkey !== p.pubkey);
              // 自分だけが残ったら、分けるのをやめる
              return next.some((x) => x.pubkey !== author) ? next : [];
            })
          }
        />
      ))}
      <Txt tone="sub" className="text-[11px] leading-[16px]">
        {t("Zap はそれぞれの人のウォレットに直接届きます。Zap を分けるしくみ（NIP-57）に対応していないクライアントからの Zap は、投稿した人に届きます")}
      </Txt>
    </View>
  );
}
