import { Image } from "expo-image";
import { useMemo, useRef, useState } from "react";
import { router } from "expo-router";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { EMOJI_CATEGORIES, QUICK_REACTIONS } from "@/lib/emojiData";
import { usePrefs } from "@/lib/prefs";
import { useMyLists, type CustomEmoji } from "@/nostr/lists";
import { ensureStampUrl, stampByShortcode, STAMPS, type Stamp } from "@/nostr/stamps";
import { Icon } from "./icons/Icon";
import { closeSheet, isSheetOpen } from "./overlay/ActionSheet";
import { TextField } from "./TextField";
import { Txt } from "./Txt";

/** 選んだ絵文字。label は :shortcode: か Unicode の文字（♥ のいいねは "+"） */
export type EmojiChoice = { label: string; stamp?: Stamp; custom?: CustomEmoji };

/** 送るときの中身：content と、カスタム絵文字なら NIP-30 の画像（のろしスタンプは必要なら置き場所へ上げる） */
export async function resolveChoice(choice: EmojiChoice): Promise<{ content: string; emoji?: CustomEmoji }> {
  if (choice.stamp) return { content: choice.label, emoji: { shortcode: choice.stamp.shortcode, url: await ensureStampUrl(choice.stamp) } };
  if (choice.custom) return { content: choice.label, emoji: choice.custom };
  return { content: choice.label };
}

/** 設定に覚えておいたリアクション（いいねボタンで送るもの）を、送れる形に戻す */
export function savedChoice(saved: { label: string; url?: string }): EmojiChoice {
  return choiceOf(saved.label, [], saved.url);
}

/** :shortcode: や文字から、ピッカーの 1 つ分を作る（のろしスタンプ・自分の絵文字・Unicode） */
function choiceOf(label: string, customs: CustomEmoji[], url?: string): EmojiChoice {
  const code = label.match(/^:([a-zA-Z0-9_+-]+):$/)?.[1];
  if (!code) return { label };
  const stamp = stampByShortcode(code);
  if (stamp) return { label, stamp };
  const custom = customs.find((c) => c.shortcode === code) ?? (url ? { shortcode: code, url } : undefined);
  return custom ? { label, custom } : { label };
}

export function EmojiGlyph({ choice, size }: { choice: EmojiChoice; size: number }) {
  if (choice.stamp) return <Image source={choice.stamp.uri} style={{ width: size + 6, height: size + 6 }} contentFit="contain" transition={0} />;
  if (choice.custom) return <Image source={choice.custom.url} style={{ width: size + 4, height: size + 4 }} contentFit="contain" transition={0} />;
  return <Txt style={{ fontSize: size, lineHeight: size + 6 }}>{choice.label === "+" ? "❤️" : choice.label}</Txt>;
}

function Cell({ choice, onPick, selected }: { choice: EmojiChoice; onPick: (c: EmojiChoice) => void; selected?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={choice.stamp ? `のろしスタンプ ${choice.stamp.label}` : choice.label === "+" ? "❤️ いいね" : choice.label}
      onPress={() => onPick(choice)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className={`h-[46px] w-[14.28%] items-center justify-center rounded-[12px] ${selected ? "bg-soft" : ""}`}
    >
      <EmojiGlyph choice={choice} size={choice.stamp ? 28 : 24} />
    </Pressable>
  );
}

/** 自分のスタンプを足す画面へ（メニューのシートの中なら、閉じてから開く） */
function AddStampCell() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="自分のスタンプを追加"
      onPress={() => {
        const go = () => router.push("/stamps");
        if (isSheetOpen()) closeSheet(go);
        else go();
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="h-[46px] w-[14.28%] items-center justify-center"
    >
      <View className="h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-soft" style={{ borderWidth: 1.5, borderStyle: "dashed", borderColor: "rgba(255,122,47,0.55)" }}>
        <Icon name="plus" size={16} tone="accent" />
      </View>
    </Pressable>
  );
}

type Section = { id: string; label: string; icon: string; list: EmojiChoice[] };

/**
 * 絵文字ピッカー（Misskey と同じ並び）：検索、よく使う、最近、のろしスタンプ、自分の絵文字（NIP-30）、Unicode。
 * 下のアイコンでその見出しまで移る
 */
export function EmojiPicker({ onPick, selected, height = 330 }: { onPick: (c: EmojiChoice) => void; selected?: string; height?: number }) {
  const customs = useMyLists((s) => s.emojis);
  const recents = usePrefs((s) => s.recentEmojis);
  const [query, setQuery] = useState("");
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef<Record<string, number>>({});

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    if (recents.length > 0)
      out.push({ id: "recent", label: "最近使った", icon: "🕘", list: recents.map((r) => choiceOf(r.label, customs, r.url)) });
    out.push({ id: "noroshi", label: "のろしスタンプ", icon: "noroshi", list: STAMPS.map((s) => ({ label: `:${s.shortcode}:`, stamp: s })) });
    // 自分のスタンプ（NIP-30）。まだなくても、足す入り口を出す
    out.push({ id: "custom", label: "自分のスタンプ", icon: "⭐", list: customs.map((c) => ({ label: `:${c.shortcode}:`, custom: c })) });
    for (const c of EMOJI_CATEGORIES) out.push({ id: c.id, label: c.label, icon: c.icon, list: c.list.map((e) => ({ label: e.char })) });
    return out;
  }, [recents, customs]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^:/, "");
    if (!q) return null;
    const hits: EmojiChoice[] = [];
    for (const s of STAMPS) if (s.shortcode.includes(q) || s.label.includes(q)) hits.push({ label: `:${s.shortcode}:`, stamp: s });
    for (const c of customs) if (c.shortcode.toLowerCase().includes(q)) hits.push({ label: `:${c.shortcode}:`, custom: c });
    for (const cat of EMOJI_CATEGORIES) for (const e of cat.list) if (e.words.toLowerCase().includes(q)) hits.push({ label: e.char });
    return hits;
  }, [query, customs]);

  const quick = QUICK_REACTIONS.map((l) => choiceOf(l, customs));

  return (
    <View style={{ height }}>
      <View className="gap-[8px] px-[8px] pb-[6px]">
        <TextField value={query} onChangeText={setQuery} placeholder="絵文字を検索（kusa、ねこ など）" accessibilityLabel="絵文字を検索" />
        <View className="flex-row">
          {quick.map((c) => (
            <Cell key={c.label} choice={c} onPick={onPick} selected={selected === c.label} />
          ))}
        </View>
      </View>
      <View className="h-px bg-line" />
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}>
        {results ? (
          results.length > 0 ? (
            <View className="flex-row flex-wrap pt-[6px]">
              {results.map((c, i) => (
                <Cell key={`${c.label}-${i}`} choice={c} onPick={onPick} selected={selected === c.label} />
              ))}
            </View>
          ) : (
            <Txt tone="sub" className="p-[12px] text-[13px]">
              見つかりませんでした
            </Txt>
          )
        ) : (
          sections.map((s) => (
            <View key={s.id} onLayout={(e: LayoutChangeEvent) => (offsets.current[s.id] = e.nativeEvent.layout.y)}>
              <Txt tone="sub" className="px-[6px] pb-[2px] pt-[10px] text-[12px] font-bold">
                {s.label}
              </Txt>
              <View className="flex-row flex-wrap">
                {s.list.map((c, i) => (
                  <Cell key={`${c.label}-${i}`} choice={c} onPick={onPick} selected={selected === c.label} />
                ))}
                {s.id === "custom" ? <AddStampCell /> : null}
              </View>
            </View>
          ))
        )}
      </ScrollView>
      {results ? null : (
        <View className="flex-row justify-around border-t border-line px-[6px] py-[6px]">
          {sections.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              accessibilityLabel={`${s.label}へ`}
              hitSlop={4}
              onPress={() => scroll.current?.scrollTo({ y: offsets.current[s.id] ?? 0, animated: true })}
              className="h-[30px] w-[30px] items-center justify-center rounded-[8px]"
            >
              {s.icon === "noroshi" ? (
                <Image source={STAMPS[0].uri} style={{ width: 22, height: 22 }} contentFit="contain" />
              ) : (
                <Txt style={{ fontSize: 17, lineHeight: 22 }}>{s.icon}</Txt>
              )}
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
