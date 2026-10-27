// 設定 → 見た目 の「投稿のボタン」「投稿の枠」「けむりの輪」。どれも見本を見ながら選べるようにする
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Ringed, type RingKind } from "@/components/home/StoriesBar";
import { ActionFace } from "@/components/note/ActionFace";
import { PostFrame } from "@/components/note/PostFrame";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import {
  ACTION_STYLES,
  POST_FRAMES,
  STORY_CLOSE_STYLES,
  STORY_RING_COLORS,
  STORY_RING_WIDTHS,
  STORY_SEEN_STYLES,
  type ActionStyleId,
  type PostFrameId,
  type StoryRingLook,
} from "@/theme/postLook";
import { useTheme } from "@/theme/ThemeProvider";

/** 見本に使う人（色が分かれるように、決まった公開鍵を使う） */
const SAMPLE_PEOPLE = ["0a".repeat(32), "13".repeat(32), "26".repeat(32)];

function Option({ on, label, hint, onPress, children }: { on: boolean; label: string; hint?: string; onPress: () => void; children?: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      onPress={() => {
        if (!on) feedback.tap();
        onPress();
      }}
      className="gap-[8px] rounded-[16px] bg-panel px-[12px] py-[10px]"
      style={{ borderWidth: 2, borderColor: on ? colors.accent : colors.line }}
    >
      <View className="flex-row items-center gap-[8px]">
        <View className="h-[18px] w-[18px] items-center justify-center rounded-full" style={{ borderWidth: 2, borderColor: on ? colors.accent : colors.sub }}>
          {on ? <View className="h-[8px] w-[8px] rounded-full bg-accent" /> : null}
        </View>
        <Txt className="text-[14px] font-bold">{label}</Txt>
      </View>
      {hint ? (
        <Txt tone="sub" className="text-[12px] leading-[17px]">
          {hint}
        </Txt>
      ) : null}
      {children}
    </Pressable>
  );
}

/** 投稿の下のボタンの見本（返信・リポスト済み・リアクション・Zap 済み・⋯） */
export function ActionPreview({ look }: { look: ActionStyleId }) {
  return (
    <View
      pointerEvents="none"
      className="flex-row items-center"
      style={{ gap: look === "simple" ? 18 : 8, paddingTop: look === "candy" || look === "puff" ? 6 : 0, paddingLeft: look === "simple" ? 7 : 0 }}
    >
      <ActionFace look={look} kind="reply" icon="reply" count="4" />
      <ActionFace look={look} kind="repost" icon="repost" count="3" active />
      <ActionFace look={look} kind="react" icon="plus" count="18" />
      <ActionFace look={look} kind="zap" icon="zap-filled" count="2.1k" active />
      <ActionFace look={look} kind="more" icon="more" />
    </View>
  );
}

export function ActionStylePicker() {
  const value = usePrefs((p) => p.actionStyle);
  const set = usePrefs((p) => p.setActionStyle);
  return (
    <View className="gap-[8px]">
      <Txt className="pt-[6px] text-[14px] font-bold">投稿のボタン</Txt>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        返信・リポスト・リアクション・Zap のボタンの形。見本の色が付いているのは「押したあと」の形です
      </Txt>
      {ACTION_STYLES.map((s) => (
        <Option key={s.id} on={value === s.id} label={`ボタン：${s.label}`} hint={s.hint} onPress={() => set(s.id)}>
          <ActionPreview look={s.id} />
        </Option>
      ))}
    </View>
  );
}

/** 投稿の枠の見本（小さな投稿 2 つ） */
function FramePreview({ frame }: { frame: PostFrameId }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" className="overflow-hidden rounded-[12px] py-[2px]" style={{ backgroundColor: frame === "line" ? colors.panel : colors.page }}>
      {SAMPLE_PEOPLE.slice(0, 2).map((p, i) => (
        <View key={p}>
          {frame === "line" && i > 0 ? <View style={{ height: 1, backgroundColor: colors.line }} /> : null}
          <PostFrame frame={frame} pubkey={p}>
            <View className="flex-row gap-[8px] px-[12px] py-[9px]">
              <View className="h-[26px] w-[26px] rounded-full bg-chip" />
              <View className="flex-1 gap-[5px] pt-[2px]">
                <View className="h-[7px] w-[40%] rounded-full" style={{ backgroundColor: colors.sub, opacity: 0.5 }} />
                <View className="h-[7px] w-[85%] rounded-full" style={{ backgroundColor: colors.line }} />
              </View>
            </View>
          </PostFrame>
        </View>
      ))}
    </View>
  );
}

export function PostFramePicker() {
  const value = usePrefs((p) => p.postFrame);
  const set = usePrefs((p) => p.setPostFrame);
  return (
    <View className="gap-[8px]">
      <Txt className="pt-[6px] text-[14px] font-bold">投稿の枠</Txt>
      <Txt tone="sub" className="text-[12px] leading-[17px]">タイムラインの投稿を、どんな枠で並べるか。色は人ごとに決まり、同じ人はいつも同じ色です</Txt>
      {POST_FRAMES.map((f) => (
        <Option key={f.id} on={value === f.id} label={`枠：${f.label}`} hint={f.hint} onPress={() => set(f.id)}>
          <FramePreview frame={f.id} />
        </Option>
      ))}
    </View>
  );
}

function Choices<T extends string>({ label, list, value, onPick }: { label: string; list: { id: T; label: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <View className="gap-[6px]">
      <Txt tone="sub" className="text-[12.5px] font-bold">
        {label}
      </Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {list.map((c) => (
          <Button
            key={c.id}
            size="sm"
            label={c.label}
            variant={value === c.id ? "selected" : "outline"}
            accessibilityState={{ selected: value === c.id }}
            onPress={() => {
              if (value !== c.id) feedback.tap();
              onPick(c.id);
            }}
          />
        ))}
      </View>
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
    <View className="gap-[10px]">
      <Txt className="pt-[6px] text-[14px] font-bold">けむり（ストーリー）の輪</Txt>
      <View className="flex-row justify-around rounded-[16px] bg-panel py-[10px]" accessibilityLabel="けむりの輪の見本">
        {samples.map((s) => (
          <View key={s.kind} className="items-center gap-[4px]">
            <Ringed pubkey={s.pubkey} kind={s.kind} avatar={50} ring={58} look={look} />
            <Txt tone="sub" className="text-[11px]">
              {s.label}
            </Txt>
          </View>
        ))}
      </View>
      <Choices label="色" list={STORY_RING_COLORS} value={look.color} onPick={(color) => set({ color })} />
      <Choices label="太さ" list={STORY_RING_WIDTHS} value={look.width} onPick={(width) => set({ width })} />
      <Choices label="見た人の輪" list={STORY_SEEN_STYLES} value={look.seen} onPick={(seen) => set({ seen })} />
      <Choices label="親しい友達だけのけむり" list={STORY_CLOSE_STYLES} value={look.close} onPick={(close) => set({ close })} />
    </View>
  );
}

export type { StoryRingLook };
