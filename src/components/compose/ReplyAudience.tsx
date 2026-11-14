// 返信の「通知が届く人」（Amethyst の AudienceFlap。Amethyst・細かい動き（書く））。
// 返信には、返信先の人と、返信先に書いてあった人（p タグ）がそのまま付き、全員に通知が届く。人の多い会話では、
// 関係のない何十人にも届いてしまうので、投稿画面で顔を並べて見せ、1 人ずつ外せるようにする。
// 初めは今までどおり全員。返信先の作者は外せない（外すと返信として届かない）
import { NDKKind, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { SwitchFace } from "@/components/motion";
import { openSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { t } from "@/i18n";

const HEX64 = /^[0-9a-f]{64}$/;
/** 並べる人の上限（壊れた投稿で何千人と並べないように） */
const MAX_PEOPLE = 300;

/**
 * 返信に付く人（actions.ts の replyTags と同じ順：返信先の作者、続いて返信先の p タグ）。自分は入らない。
 * kind 1 でないもの（コメント、NIP-22）への返信は、返信先の作者だけ
 */
export function replyAudience(parent: NDKEvent, me: string | null | undefined): string[] {
  const people = parent.kind === NDKKind.Text ? [parent.pubkey, ...parent.tags.filter((t) => t[0] === "p" && t[1]).map((t) => t[1])] : [parent.pubkey];
  return [...new Set(people)].filter((p) => p !== me && HEX64.test(p)).slice(0, MAX_PEOPLE);
}

function PersonSwitch({ pubkey, on, locked, onToggle }: { pubkey: string; on: boolean; locked: boolean; onToggle: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={t("{name} に知らせる", { name })}
      accessibilityHint={locked ? t("返信先の人には、いつも知らせます") : undefined}
      accessibilityState={{ checked: on, disabled: locked }}
      aria-checked={on}
      disabled={locked}
      onPress={onToggle}
      className="min-h-[48px] flex-row items-center gap-[10px] px-[8px] py-[6px]"
    >
      <Avatar pubkey={pubkey} size={32} />
      <View className="flex-1">
        <Txt className="text-[14.5px]" numberOfLines={1}>
          {name}
        </Txt>
        {locked ? (
          <Txt tone="sub" className="text-[11.5px]">
            {t("返信先の人（外せません）")}
          </Txt>
        ) : null}
      </View>
      {locked ? <Icon name="lock" size={15} tone="sub" /> : <SwitchFace on={on} />}
    </Pressable>
  );
}

/** シートの中身：人ごとのスイッチ（シートは開いたときの中身を持つので、自分でも外した人を覚える） */
function AudienceList({ people, author, initial, onChange }: { people: string[]; author: string; initial: ReadonlySet<string>; onChange: (next: Set<string>) => void }) {
  const [skipped, setSkipped] = useState(() => new Set(initial));
  const apply = (next: Set<string>) => {
    setSkipped(next);
    onChange(next);
  };
  const others = people.filter((p) => p !== author);
  return (
    <View className="gap-[6px]">
      <Txt tone="sub" className="px-[8px] text-[12px] leading-[18px]">
        {t("この返信を知らせる人です。外した人には通知が届きません（返信は見えます）")}
      </Txt>
      {others.length > 1 ? (
        <View className="flex-row flex-wrap gap-[6px] px-[8px]">
          <Button
            size="sm"
            label={t("全員に知らせる")}
            variant={skipped.size === 0 ? "selected" : "outline"}
            onPress={() => {
              feedback.tap();
              apply(new Set());
            }}
          />
          <Button
            size="sm"
            label={t("返信先の人だけ")}
            variant={skipped.size === others.length ? "selected" : "outline"}
            onPress={() => {
              feedback.tap();
              apply(new Set(others));
            }}
          />
        </View>
      ) : null}
      <ScrollView style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled">
        {people.map((p) => (
          <PersonSwitch
            key={p}
            pubkey={p}
            locked={p === author}
            on={!skipped.has(p)}
            onToggle={() => {
              feedback.tap();
              const next = new Set(skipped);
              if (next.has(p)) next.delete(p);
              else next.add(p);
              apply(next);
            }}
          />
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * 返信先のカードの下に出す「通知が届く人」の顔の並び（5 人まで＋ほか N 人）。押すと、1 人ずつ外せるシートを開く
 */
export function ReplyAudienceRow({ parent, me, skipped, onChange }: { parent: NDKEvent; me: string | null | undefined; skipped: ReadonlySet<string>; onChange: (next: Set<string>) => void }) {
  const people = replyAudience(parent, me);
  if (people.length === 0) return null;
  const included = people.filter((p) => !skipped.has(p));
  const shown = included.slice(0, 5);
  const more = included.length - shown.length;
  const choosable = people.length > 1;
  const open = () =>
    openSheet({
      title: t("通知が届く人（{n} 人）", { n: included.length }),
      header: <AudienceList people={people} author={parent.pubkey} initial={skipped} onChange={onChange} />,
      items: [],
    });
  return (
    <Pressable
      accessibilityRole={choosable ? "button" : undefined}
      accessibilityLabel={t("通知が届く人：{n} 人", { n: included.length }) + (skipped.size > 0 ? t("（{n} 人を外しています）", { n: skipped.size }) : "") + (choosable ? t("。押すと選べます") : "")}
      disabled={!choosable}
      onPress={open}
      className="flex-row items-center gap-[8px] px-[12px] py-[8px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <Icon name="bell" size={14} tone="sub" />
      <Txt tone="sub" className="text-[12px]">
        {t("通知が届く人")}
      </Txt>
      <View className="flex-row">
        {shown.map((p, i) => (
          <View key={p} style={{ marginLeft: i === 0 ? 0 : -6 }}>
            <Avatar pubkey={p} size={22} border="line" />
          </View>
        ))}
      </View>
      <Txt tone="sub" className="shrink text-[12px]" numberOfLines={1}>
        {more > 0 ? t("ほか {n} 人", { n: more }) : ""}
        {skipped.size > 0 ? (more > 0 ? t("・") : "") + t("{n} 人を外しています", { n: skipped.size }) : ""}
      </Txt>
      {choosable ? <Icon name="chevron-right" size={14} tone="sub" /> : null}
    </Pressable>
  );
}
