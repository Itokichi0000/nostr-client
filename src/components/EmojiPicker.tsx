import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { router } from "expo-router";
import { Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";

import { EMOJI_CATEGORIES, QUICK_REACTIONS } from "@/lib/emojiData";
import { usePrefs } from "@/lib/prefs";
import { useMyLists, type CustomEmoji } from "@/nostr/lists";
import { useMyOwnEmojis, useMyPacks } from "@/nostr/emojiPacks";
import { packIsOpen, setPackOpen, usePackFold } from "./emoji/packFold";
import { CHARACTER_STAMPS, ensureStampUrl, MOJI_STAMPS, stampByShortcode, stampName, STAMPS, type Stamp } from "@/nostr/stamps";
import { Enter } from "./Enter";
import { Icon } from "./icons/Icon";
import { MOTION, Squish } from "./motion";
import { closeSheet, isSheetOpen } from "./overlay/ActionSheet";
import { TextField } from "./TextField";
import { Txt } from "./Txt";
import { t } from "@/i18n";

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
  if (choice.stamp) return <Image source={choice.stamp.uri} style={{ width: size + 6, height: size + 6 }} contentFit="contain" transition={0} accessibilityElementsHidden />;
  if (choice.custom) return <Image source={choice.custom.url} style={{ width: size + 4, height: size + 4 }} contentFit="contain" transition={0} />;
  // 絵文字はマスの大きさが決まっているので、文字を大きくする設定でも大きくしない（となりのマスに重なっていた）
  return (
    <Txt maxFontSizeMultiplier={1} style={{ fontSize: size, lineHeight: size + 6 }}>
      {choice.label === "+" ? "❤️" : choice.label}
    </Txt>
  );
}

/** 1 マス。スタンプ（絵・文字）は大きめのマスで 5 つ、Unicode の絵文字は 7 つ並べる（Misskey と同じ見え方） */
function Cell({ choice, onPick, selected, toggles }: { choice: EmojiChoice; onPick: (c: EmojiChoice) => void; selected?: boolean; toggles?: boolean }) {
  const big = !!choice.stamp || !!choice.custom;
  return (
    // 押すとぎゅっと縮み、離すとばねで弾んで戻る（Misskey・Discord のピッカーのように。押せる範囲は縮まない）
    <Squish
      accessibilityRole="button"
      accessibilityLabel={choice.stamp ? stampName(choice.stamp) : choice.label === "+" ? t("❤️ いいね") : choice.label}
      // 付けたものは、もう一度押すと取り消す（地の色だけでなく、読み上げでもわかるように）
      accessibilityState={{ selected: !!selected }}
      accessibilityHint={selected && toggles ? t("もう一度押すと取り消します") : undefined}
      aria-pressed={!!selected}
      onPress={() => onPick(choice)}
      to={MOTION.pressIcon}
      className={`${big ? "h-[58px] w-[20%]" : "h-[44px] w-[14.28%]"}`}
      faceStyle={CELL_FACE}
    >
      {(state) => (
        <View className={`flex-1 items-center justify-center rounded-[10px] ${selected ? "bg-soft" : ""}`} style={(state as { hovered?: boolean }).hovered ? HOVER : null}>
          <EmojiGlyph choice={choice} size={big ? 38 : 24} />
        </View>
      )}
    </Squish>
  );
}

const CELL_FACE = { flex: 1 } as const;
const QUICK_CELL = { flex: 1 } as const;
/** パソコン：マウスを乗せたマスは少し大きく */
const HOVER = { transform: [{ scale: 1.12 }] };

/** 自分のスタンプを足す画面へ（メニューのシートの中なら、閉じてから開く） */
function AddStampCell() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("自分のスタンプを追加")}
      onPress={() => {
        const go = () => router.push("/stamps");
        if (isSheetOpen()) closeSheet(go);
        else go();
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="h-[58px] w-[20%] items-center justify-center"
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-[10px] border-accent/50 bg-soft" style={{ borderWidth: 1.5, borderStyle: "dashed" }}>
        <Icon name="plus" size={18} tone="accent" />
      </View>
    </Pressable>
  );
}

/** 絵文字パックをさがす画面へ（ほかの人のパックを使う・自分のパックを作る） */
function FindPacksCell() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("絵文字パックをさがす")}
      onPress={() => {
        const go = () => router.push("/emoji-packs");
        if (isSheetOpen()) closeSheet(go);
        else go();
      }}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      className="h-[58px] w-[20%] items-center justify-center"
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-[10px] border-accent/50 bg-soft" style={{ borderWidth: 1.5, borderStyle: "dashed" }}>
        <Icon name="search" size={17} tone="accent" />
      </View>
    </Pressable>
  );
}

/** pack：絵文字パック（kind 30030）の座標。パックの並びは開け閉めを端末に覚え、閉じているあいだは絵を読まない */
type Section = { id: string; label: string; icon: string | Stamp | { url: string }; list: EmojiChoice[]; pack?: string; packIndex?: number };

function SectionIcon({ icon, size }: { icon: string | Stamp | { url: string }; size: number }) {
  if (typeof icon !== "string" && "url" in icon) return <Image source={icon.url} style={{ width: size + 4, height: size + 4 }} contentFit="contain" transition={0} />;
  if (typeof icon !== "string") return <Image source={icon.uri} style={{ width: size + 4, height: size + 4 }} contentFit="contain" transition={0} />;
  return <Txt style={{ fontSize: size - 3, lineHeight: size + 2 }}>{icon}</Txt>;
}

/** 見出し（Misskey のフォルダーの形）。押すとたたむ・広げる */
function SectionHeader({ s, open, onToggle }: { s: Section; open: boolean; onToggle: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={t("{label}（{state}）", { label: s.label, state: open ? t("たたむ") : t("広げる") })}
      onPress={onToggle}
      className="flex-row items-center gap-[6px] px-[6px] pb-[4px] pt-[10px]"
    >
      <SectionIcon icon={s.icon} size={16} />
      <Txt tone="sub" className="flex-1 text-[12px] font-bold">
        {s.label}
      </Txt>
      <Txt tone="sub" className="text-[11px]">
        {s.list.length}
      </Txt>
      <View style={{ transform: [{ rotate: open ? "0deg" : "-90deg" }] }}>
        <Icon name="chevron-down" size={14} tone="sub" />
      </View>
    </Pressable>
  );
}

const EMOJI_IDS = new Set(EMOJI_CATEGORIES.map((c) => c.id));

/**
 * 絵文字ピッカー（Misskey と同じ並び）：検索、よく使う、最近、文字スタンプ、のろしスタンプ、自分のスタンプ（NIP-30）、Unicode。
 * 見出しを押すとたたむ。下のアイコンでその見出しまで移る
 */
export function EmojiPicker({
  onPick,
  selected: selectedIn,
  height = 360,
  lead,
}: {
  onPick: (c: EmojiChoice) => void;
  selected?: string | string[];
  height?: number;
  /** いちばん上に出す並び（部屋で使われている絵文字など） */
  lead?: { label: string; list: CustomEmoji[] };
}) {
  // 自分がもう付けているもの（いくつでも）
  const chosen = new Set(Array.isArray(selectedIn) ? selectedIn : selectedIn ? [selectedIn] : []);
  // いくつでも付けられるところ（投稿のリアクション。配列で渡す）では、付けたものを押し直すと取り消す。
  // 1 つだけ選ぶところ（ワンタップのリアクション）では取り消さないので、読み上げの説明を出さない
  const toggles = Array.isArray(selectedIn);
  const customs = useMyLists((s) => s.emojis);
  // 自分の一覧に 1 つずつ足した絵文字と、使っている絵文字パック（パックごとに並びを分ける）
  const ownEmojis = useMyOwnEmojis();
  const packs = useMyPacks();
  const packOpen = usePackFold((s) => s.open);
  const recents = usePrefs((s) => s.recentEmojis);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const scroll = useRef<ScrollView>(null);
  const offsets = useRef<Record<string, number>>({});
  // 開いたときは上の段（最近・スタンプ）だけを描き、絵文字の段は次のフレームで描く（全部を一度に描くと、開くまで一瞬固まる）
  const [full, setFull] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setTimeout(() => setFull(true), 0));
    return () => cancelAnimationFrame(id);
  }, []);

  const sections = useMemo<Section[]>(() => {
    const out: Section[] = [];
    if (lead && lead.list.length > 0)
      out.push({ id: "lead", label: lead.label, icon: { url: lead.list[0].url }, list: lead.list.map((c) => ({ label: `:${c.shortcode}:`, custom: c })) });
    if (recents.length > 0)
      out.push({ id: "recent", label: t("最近使った"), icon: "🕘", list: recents.map((r) => choiceOf(r.label, customs, r.url)) });
    const asChoice = (s: Stamp): EmojiChoice => ({ label: `:${s.shortcode}:`, stamp: s });
    out.push({ id: "moji", label: t("文字スタンプ"), icon: MOJI_STAMPS[0], list: MOJI_STAMPS.map(asChoice) });
    out.push({ id: "noroshi", label: t("のろしスタンプ"), icon: CHARACTER_STAMPS[0], list: CHARACTER_STAMPS.map(asChoice) });
    // 自分のスタンプ（NIP-30）。まだなくても、足す入り口を出す
    out.push({ id: "custom", label: t("自分のスタンプ"), icon: "⭐", list: ownEmojis.map((c) => ({ label: `:${c.shortcode}:`, custom: c })) });
    // 使っている絵文字パック（自分の一覧の a タグの順）
    packs.forEach((p, i) => {
      const cover = p.image ?? p.emojis[0]?.url;
      out.push({
        id: `pack:${p.coord}`,
        label: p.title,
        icon: cover ? { url: cover } : "🧩",
        list: p.emojis.map((e) => ({ label: `:${e.shortcode}:`, custom: e })),
        pack: p.coord,
        packIndex: i,
      });
    });
    for (const c of EMOJI_CATEGORIES) out.push({ id: c.id, label: t(c.label), icon: c.icon, list: c.list.map((e) => ({ label: e.char })) });
    return out;
  }, [recents, customs, ownEmojis, packs, lead]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^:/, "");
    if (!q) return null;
    const hits: EmojiChoice[] = [];
    for (const s of STAMPS) if (s.shortcode.includes(q) || s.label.includes(q)) hits.push({ label: `:${s.shortcode}:`, stamp: s });
    const shown = new Set<string>();
    for (const c of customs)
      if (c.shortcode.toLowerCase().includes(q)) {
        shown.add(`${c.shortcode} ${c.url}`);
        hits.push({ label: `:${c.shortcode}:`, custom: c });
      }
    // 絵文字パックの絵文字も（同じ名前・同じ絵のものは 1 つ）
    for (const p of packs)
      for (const e of p.emojis)
        if (e.shortcode.toLowerCase().includes(q) && !shown.has(`${e.shortcode} ${e.url}`)) {
          shown.add(`${e.shortcode} ${e.url}`);
          hits.push({ label: `:${e.shortcode}:`, custom: e });
        }
    for (const cat of EMOJI_CATEGORIES) for (const e of cat.list) if (e.words.toLowerCase().includes(q)) hits.push({ label: e.char });
    return hits;
  }, [query, customs, packs]);

  const quick = QUICK_REACTIONS.map((l) => choiceOf(l, customs));

  return (
    // 入れ物（メニュー）の高さが足りないときは縮む
    <View style={{ height, flexShrink: 1, minHeight: 0 }}>
      <View className="gap-[6px] px-[8px] pb-[6px]">
        <TextField value={query} onChangeText={setQuery} placeholder={t("絵文字・スタンプを検索")} accessibilityLabel={t("絵文字を検索")} />
        <Txt tone="sub" className="px-[6px] text-[11.5px] font-bold">
          {t("よく使う")}
        </Txt>
        <View className="flex-row">
          {/* 開いたとき、よく使うものが左から順にぽんっと出る（Slack・Discord の反応の並びのように） */}
          {quick.map((c, i) => (
            <Enter key={c.label} playKey="quick" kind="pop" delay={40 + i * 35} style={QUICK_CELL}>
              <Squish
                accessibilityRole="button"
                accessibilityLabel={c.stamp ? stampName(c.stamp) : c.label === "+" ? t("❤️ いいね") : c.label}
                accessibilityState={{ selected: chosen.has(c.label) }}
                accessibilityHint={toggles && chosen.has(c.label) ? t("もう一度押すと取り消します") : undefined}
                aria-pressed={chosen.has(c.label)}
                onPress={() => onPick(c)}
                to={MOTION.pressIcon}
                className="h-[44px]"
                faceStyle={CELL_FACE}
              >
                <View className={`flex-1 items-center justify-center rounded-[10px] ${chosen.has(c.label) ? "bg-soft" : ""}`}>
                  <EmojiGlyph choice={c} size={c.stamp ? 30 : 24} />
                </View>
              </Squish>
            </Enter>
          ))}
        </View>
      </View>
      <View className="h-px bg-line" />
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}>
        {results ? (
          results.length > 0 ? (
            <View className="flex-row flex-wrap pt-[6px]">
              {results.map((c, i) => (
                <Cell key={`${c.label}-${i}`} choice={c} onPick={onPick} selected={chosen.has(c.label)} toggles={toggles} />
              ))}
            </View>
          ) : (
            <Txt tone="sub" className="p-[12px] text-[13px]">
              {t("見つかりませんでした")}
            </Txt>
          )
        ) : (
          (full ? sections : sections.filter((s) => !EMOJI_IDS.has(s.id))).map((s) => {
            const open = s.pack ? packIsOpen(packOpen, s.pack, s.packIndex ?? 0) : !closed[s.id];
            const toggle = () => (s.pack ? setPackOpen(s.pack, !open) : setClosed((c) => ({ ...c, [s.id]: open })));
            return (
              <View key={s.id} onLayout={(e: LayoutChangeEvent) => (offsets.current[s.id] = e.nativeEvent.layout.y)}>
                <SectionHeader s={s} open={open} onToggle={toggle} />
                {open ? (
                  <View className="flex-row flex-wrap">
                    {s.list.map((c, i) => (
                      <Cell key={`${c.label}-${i}`} choice={c} onPick={onPick} selected={chosen.has(c.label)} toggles={toggles} />
                    ))}
                    {s.id === "custom" ? <AddStampCell /> : null}
                    {s.id === "custom" ? <FindPacksCell /> : null}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>
      {results ? null : (
        // パックが多いと並びきらないので、横にすべらせる
        <ScrollView
          horizontal
          scrollsToTop={false}
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          className="border-t border-line"
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ flexGrow: 1, justifyContent: "space-around", paddingHorizontal: 6, paddingVertical: 6, gap: 2 }}
        >
          {sections.map((s) => (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              accessibilityLabel={t("{label}へ", { label: s.label })}
              hitSlop={4}
              onPress={() => {
                if (s.pack) setPackOpen(s.pack, true);
                else setClosed((c) => ({ ...c, [s.id]: false }));
                scroll.current?.scrollTo({ y: offsets.current[s.id] ?? 0, animated: true });
              }}
              className="h-[30px] w-[30px] items-center justify-center rounded-[8px]"
            >
              <SectionIcon icon={s.icon} size={20} />
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
