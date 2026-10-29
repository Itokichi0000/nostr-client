// 投稿の見た目（並べ方・枠・ボタン・スタンプ・リポスト）と、けむりの輪を選ぶ部品。
// 選ぶものが多いので、まず「組み合わせ」から選び、気になるところだけ 1 つずつ変える形にする。
// 1 つの選び方には名前の札だけを並べ、説明は選んでいるものの 1 行だけを出す（全部の説明を並べると長すぎて選べなかった）
import { router } from "expo-router";
import { Pressable, ScrollView, View } from "react-native";

import { Ringed, type RingKind } from "@/components/home/StoriesBar";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import {
  ACTION_STYLES,
  LOOK_PRESETS,
  POST_FRAMES,
  POST_LAYOUTS,
  REACTION_STYLES,
  REPOST_STYLES,
  STORY_CLOSE_STYLES,
  STORY_RING_COLORS,
  STORY_RING_WIDTHS,
  STORY_SEEN_STYLES,
  type PostLook,
  type StoryRingLook,
} from "@/theme/postLook";

/** 見本に使う人（色が分かれるように、決まった公開鍵を使う） */
const SAMPLE_PEOPLE = ["0a".repeat(32), "13".repeat(32), "26".repeat(32)];

/** いまの投稿の見た目 */
function useCurrentLook(): PostLook {
  const layout = usePrefs((p) => p.postLayout);
  const frame = usePrefs((p) => p.postFrame);
  const action = usePrefs((p) => p.actionStyle);
  const reaction = usePrefs((p) => p.reactionStyle);
  const repost = usePrefs((p) => p.repostStyle);
  return { layout, frame, action, reaction, repost };
}

const sameLook = (a: PostLook, b: PostLook) =>
  a.layout === b.layout && a.frame === b.frame && a.action === b.action && a.reaction === b.reaction && a.repost === b.repost;

/** いまの見た目の短い名前（組み合わせのどれかなら、その名前） */
export function useLookName(): string {
  const look = useCurrentLook();
  const preset = LOOK_PRESETS.find((p) => sameLook(p.look, look));
  if (preset) return preset.label;
  return `${POST_LAYOUTS.find((l) => l.id === look.layout)?.label}・${REACTION_STYLES.find((r) => r.id === look.reaction)?.label} など`;
}

/** 設定 → 見た目 から、投稿の見た目の画面へ */
export function LookLink() {
  const name = useLookName();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`投稿の見た目（いまは ${name}）`}
      onPress={() => router.push("/look")}
      className="flex-row items-center gap-[12px] rounded-[14px] bg-chip px-[12px] py-[11px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <View className="h-[34px] w-[34px] items-center justify-center rounded-full bg-soft">
        <Icon name="smile" size={18} tone="accent" />
      </View>
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[14.5px] font-bold">投稿の見た目</Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          並べ方・枠・ボタン・スタンプ・リポスト・Kemuri の輪（いまは {name}）
        </Txt>
      </View>
      <Icon name="chevron-right" size={18} tone="sub" />
    </Pressable>
  );
}

/** 名前の札（選ぶもの 1 つ） */
function Chip({ on, label, a11y, onPress }: { on: boolean; label: string; a11y: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={a11y}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      hitSlop={3}
      className={`h-[34px] flex-row items-center gap-[4px] rounded-full px-[13px] ${on ? "bg-accent" : "bg-chip"}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
    >
      {on ? <Icon name="check" size={13} tone="panel" weight={3} /> : null}
      <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold" numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 1 つの選び方：見出し・札を横に並べる・選んでいるものの説明 1 行 */
function Choice<T extends string>({
  title,
  list,
  value,
  onPick,
}: {
  title: string;
  list: { id: T; label: string; hint?: string }[];
  value: T;
  onPick: (id: T) => void;
}) {
  const hint = list.find((c) => c.id === value)?.hint;
  return (
    <View className="gap-[7px] py-[8px]">
      <View className="flex-row items-baseline gap-[8px] px-[16px]">
        <Txt className="text-[14px] font-bold">{title}</Txt>
        {hint ? (
          <Txt tone="sub" className="flex-1 text-[11.5px]" numberOfLines={1}>
            {hint}
          </Txt>
        ) : null}
      </View>
      <ScrollView
        scrollsToTop={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}
        accessibilityRole="radiogroup"
        accessibilityLabel={title}
      >
        {list.map((c) => (
          <Chip key={c.id} on={value === c.id} label={c.label} a11y={`${title}：${c.label}`} onPress={() => onPick(c.id)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** まとめて選ぶ組み合わせ（カードを横に並べる） */
function Presets() {
  const look = useCurrentLook();
  const setLook = usePrefs((p) => p.setPostLook);
  const custom = !LOOK_PRESETS.some((p) => sameLook(p.look, look));
  return (
    <View className="gap-[7px] py-[8px]">
      <View className="flex-row items-baseline gap-[8px] px-[16px]">
        <Txt className="text-[14px] font-bold">組み合わせ</Txt>
        <Txt tone="sub" className="flex-1 text-[11.5px]" numberOfLines={1}>
          {custom ? "いまは自分で組み合わせた形です" : "まずここから選び、気になるところだけ下で変えられます"}
        </Txt>
      </View>
      <ScrollView
        scrollsToTop={false}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
        accessibilityRole="radiogroup"
        accessibilityLabel="組み合わせ"
      >
        {LOOK_PRESETS.map((p) => {
          const on = sameLook(p.look, look);
          return (
            <Pressable
              key={p.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
      aria-checked={on}
              accessibilityLabel={`組み合わせ：${p.label}`}
              onPress={() => {
                if (!on) feedback.tap();
                setLook(p.look);
              }}
              className={`w-[122px] gap-[2px] rounded-[14px] border-2 px-[11px] py-[9px] ${on ? "border-accent bg-soft" : "border-line bg-panel"}`}
            >
              <View className="flex-row items-center gap-[4px]">
                <Txt tone={on ? "accent" : "fg"} className="text-[14px] font-bold" numberOfLines={1}>
                  {p.label}
                </Txt>
                {on ? <Icon name="check" size={13} tone="accent" weight={3} /> : null}
              </View>
              <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={2}>
                {p.hint}
              </Txt>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** 投稿の見た目の選び方（組み合わせと、5 つの選び方） */
export function PostLookChoices() {
  const p = usePrefs();
  return (
    <View>
      <Presets />
      <View className="mx-[16px] my-[4px] h-px bg-line" />
      <Choice title="並べ方" list={POST_LAYOUTS} value={p.postLayout} onPick={p.setPostLayout} />
      <Choice title="枠" list={POST_FRAMES} value={p.postFrame} onPick={p.setPostFrame} />
      <Choice title="ボタン" list={ACTION_STYLES} value={p.actionStyle} onPick={p.setActionStyle} />
      <Choice title="スタンプ" list={REACTION_STYLES} value={p.reactionStyle} onPick={p.setReactionStyle} />
      <Choice title="リポスト" list={REPOST_STYLES} value={p.repostStyle} onPick={p.setRepostStyle} />
    </View>
  );
}

/** けむり（ストーリー）の輪：色・太さ・見た人の輪・親しい友達の輪 */
export function StoryRingPicker() {
  const look = usePrefs((p) => p.storyRing);
  const set = usePrefs((p) => p.setStoryRing);
  const me = useAccount((s) => s.pubkey);
  const samples: { kind: RingKind; label: string; pubkey: string }[] = [
    { kind: "unseen", label: "まだ見ていない", pubkey: me ?? SAMPLE_PEOPLE[0] },
    { kind: "close", label: "親しい友達", pubkey: SAMPLE_PEOPLE[1] },
    { kind: "seen", label: "見た", pubkey: SAMPLE_PEOPLE[2] },
  ];
  return (
    <View>
      <View className="mx-[16px] flex-row justify-around rounded-[16px] bg-panel py-[10px]" accessibilityLabel="Kemuri の輪の見本">
        {samples.map((s) => (
          <View key={s.kind} className="items-center gap-[4px]">
            <Ringed pubkey={s.pubkey} kind={s.kind} avatar={50} ring={58} look={look} />
            <Txt tone="sub" className="text-[11px]">
              {s.label}
            </Txt>
          </View>
        ))}
      </View>
      <Choice title="輪の色" list={STORY_RING_COLORS} value={look.color} onPick={(color) => set({ color })} />
      <Choice title="太さ" list={STORY_RING_WIDTHS} value={look.width} onPick={(width) => set({ width })} />
      <Choice title="見た人の輪" list={STORY_SEEN_STYLES} value={look.seen} onPick={(seen) => set({ seen })} />
      <Choice title="親しい友達だけの Kemuri" list={STORY_CLOSE_STYLES} value={look.close} onPick={(close) => set({ close })} />
    </View>
  );
}

export type { StoryRingLook };
