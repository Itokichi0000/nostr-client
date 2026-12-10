// ハイライトを作る・編集する画面：名前・表紙（写真・色・絵文字）・中身（記録から選ぶ Kemuri）を決める。上の表紙は選んだとおりに見せる。
// /highlight-edit?new=1（新しく。add=<Kemuri の id> でその Kemuri を選んだ形で始める）・/highlight-edit?d=<まとまりの d>（編集）。
// 入れられるのは、記録にある・みんなに上げた Kemuri（写真・動画・文字）。上げ直し・書き込みは nostr/storyHighlights.ts
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";

import { stopIfSecret } from "@/lib/secretGuard";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { highlightColorOf, highlightTitle } from "@/components/profile/ProfileHighlights";
import { ScreenFrame } from "@/components/ScreenFrame";
import { HighlightCover } from "@/components/story/HighlightCover";
import { StoryBody } from "@/components/story/StoryBody";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { useNote } from "@/nostr/eventCache";
import { useStories, type Story } from "@/nostr/stories";
import { canHighlight, coverOf, createHighlight, deleteHighlight, highlightItemOf, highlightStory, saveHighlight, useHighlightSet } from "@/nostr/storyHighlights";
import { isHighlightD, MAX_HIGHLIGHT_TITLE } from "@/nostr/storyHighlightTags";
import { HIGHLIGHT_COLORS } from "@/theme/highlightLook";
import { useTheme } from "@/theme/ThemeProvider";

/** 記録から選べるもの（新しいものから） */
const PICK_MAX = 60;

function dateLabel(at: number): string {
  const d = new Date(at * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 表紙に選べる絵文字 */
// i18n-ignore（絵文字）
const EMOJIS = ["✨", "🔥", "🌸", "🌊", "🍜", "☕", "🎵", "📷", "✈️", "🏔️", "🐱", "🐶", "🎮", "📚", "💜", "⚡"];

/** 色の札（丸いグラデーション） */
function Swatch({ id, on, onPress }: { id: string; on: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const look = HIGHLIGHT_COLORS.find((c) => c.id === id) ?? HIGHLIGHT_COLORS[0];
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={t("ハイライトの色：{name}", { name: t(look.label) })}
      hitSlop={4}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2.5, borderColor: on ? colors.fg : "transparent", alignItems: "center", justifyContent: "center" }}
    >
      <View style={{ width: 30, height: 30, borderRadius: 15, overflow: "hidden", backgroundColor: look.colors[0], alignItems: "center", justifyContent: "center" }}>
        {/* 2 色目から右上へ重ねる（svg を使わない軽い見本） */}
        <View style={{ position: "absolute", right: -8, top: -8, width: 30, height: 30, borderRadius: 15, backgroundColor: look.colors[look.colors.length - 1] }} />
        {look.colors.length > 2 ? <View style={{ position: "absolute", left: 9, top: 9, width: 12, height: 12, borderRadius: 6, backgroundColor: look.colors[1] }} /> : null}
        {on ? <Icon name="check" size={14} color="#fff" weight={3} /> : null}
      </View>
    </Pressable>
  );
}

/** 絵文字の札（none は「なし」） */
function EmojiChip({ emoji, on, onPress }: { emoji: string | null; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={emoji ? t("表紙の絵文字：{emoji}", { emoji }) : t("表紙の絵文字：なし（名前の頭文字）")}
      hitSlop={3}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className={`h-[40px] min-w-[40px] items-center justify-center rounded-full px-[8px] ${on ? "border-2 border-accent bg-soft" : "border border-line bg-chip"}`}
    >
      {emoji ? (
        <Txt maxFontSizeMultiplier={1} style={{ fontSize: 20, lineHeight: 26 }}>
          {emoji}
        </Txt>
      ) : (
        <Txt tone="sub" className="text-[12px] font-bold">
          {t("なし")}
        </Txt>
      )}
    </Pressable>
  );
}

/** 1 つのマス：Kemuri の小さな見本・選んだ印・「表紙」の札 */
function Tile({
  story,
  width,
  on,
  cover,
  label,
  onToggle,
  onCover,
}: {
  story: Story;
  width: number;
  on: boolean;
  cover: boolean;
  label: string;
  onToggle: () => void;
  onCover?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={{ width }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        aria-checked={on}
        accessibilityLabel={label}
        onPress={() => {
          feedback.tap();
          onToggle();
        }}
        className="overflow-hidden rounded-[12px] bg-black"
        style={{ width, height: Math.round((width * 16) / 9), opacity: on ? 1 : 0.55, borderWidth: 2.5, borderColor: on ? colors.accent : "transparent" }}
      >
        <StoryBody story={story} compact />
        <View pointerEvents="none" className="absolute right-[6px] top-[6px] h-[22px] w-[22px] items-center justify-center rounded-full" style={{ backgroundColor: on ? colors.accent : "rgba(0,0,0,0.45)", borderWidth: 1.5, borderColor: "#fff" }}>
          {on ? <Icon name="check" size={13} tone="panel" weight={3} /> : null}
        </View>
        <View pointerEvents="none" className="absolute left-[6px] top-[6px] rounded-full px-[7px] py-[2px]" style={{ backgroundColor: "rgba(0,0,0,0.5)" }}>
          <Txt maxFontSizeMultiplier={1} className="text-[10.5px] font-bold" style={{ color: "#fff" }}>
            {dateLabel(story.createdAt)}
          </Txt>
        </View>
      </Pressable>
      {onCover && on ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("{label} を表紙にする", { label })} hitSlop={6} onPress={onCover} className="mt-[4px] items-center">
          <Txt tone={cover ? "accent" : "sub"} className="text-[11.5px] font-bold">
            {cover ? t("表紙") : t("表紙にする")}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 編集するまとまりの中の 1 つ（上げ直した投稿を読んで描く） */
function SetTile({ id, owner, width, on, cover, onToggle, onCover }: { id: string; owner: string; width: number; on: boolean; cover: string | undefined; onToggle: () => void; onCover: (url: string) => void }) {
  const story = highlightStory(useNote(id), owner);
  if (!story) return <View style={{ width, height: Math.round((width * 16) / 9) }} className="rounded-[12px] bg-chip" />;
  const pic = coverOf(story);
  return (
    <Tile
      story={story}
      width={width}
      on={on}
      cover={!!pic && pic === cover}
      label={t("{date} の Kemuri", { date: dateLabel(story.createdAt) })}
      onToggle={onToggle}
      onCover={pic ? () => onCover(pic) : undefined}
    />
  );
}

export default function HighlightEditScreen() {
  const params = useLocalSearchParams<{ d?: string; new?: string; add?: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const editing = typeof params.d === "string" && isHighlightD(params.d) ? params.d : null;
  const set = useHighlightSet(editing ? me : null, editing);
  const archive = useStories((s) => s.archive);
  const { width } = useWindowDimensions();
  const tile = Math.floor((Math.min(width, 600) - 14 * 2 - 8 * 2) / 3);

  const [title, setTitle] = useState<string | undefined>(undefined);
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  const [removed, setRemoved] = useState<Record<string, true>>({});
  const [picked, setPicked] = useState<string[]>(() => (typeof params.add === "string" ? [params.add] : []));
  // 色：新しく作るときは、はじめからどれかの色を選んでおく（undefined は「いまのまま」）
  const [color, setColor] = useState<string | undefined>(() => (editing ? undefined : HIGHLIGHT_COLORS[Math.floor(Math.random() * HIGHLIGHT_COLORS.length)].id));
  // 絵文字：undefined は「いまのまま」、null は「なし」
  const [emoji, setEmoji] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const mediaServer = usePrefs((s) => s.mediaServer);

  // 記録から選べるもの（編集では、もう入っているものを除く）
  const choices = useMemo(() => {
    const inSet = new Set(set?.ids ?? []);
    return archive.filter((s) => s.pubkey === me && canHighlight(s) && !(me && inSet.has(highlightItemOf(me, s.id) ?? ""))).slice(0, PICK_MAX);
  }, [archive, me, set?.ids]);
  const pickedStories = useMemo(() => choices.filter((s) => picked.includes(s.id)), [choices, picked]);
  const keep = (set?.ids ?? []).filter((x) => !removed[x]);
  const shownTitle = title ?? (set ? highlightTitle(set) : "");
  const autoCover = pickedStories.map(coverOf).find(Boolean);
  const shownCover = cover === undefined ? (set?.image ?? autoCover) : (cover ?? undefined);
  const total = keep.length + pickedStories.length;
  const shownColor = color ?? (set ? highlightColorOf(set) : HIGHLIGHT_COLORS[0].id);
  const shownEmoji = emoji === undefined ? set?.emoji : (emoji ?? undefined);

  if (!me || !canSign)
    return (
      <ScreenFrame>
        <Window title={t("ハイライト")} onClose={goBack}>
          <EmptyState title={t("署名方式でログインすると使えます")} />
        </Window>
      </ScreenFrame>
    );
  if (editing && set === undefined)
    return (
      <ScreenFrame>
        <Window title={t("ハイライトを編集")} onClose={goBack}>
          <EmptyState title={t("読み込んでいます…")} />
        </Window>
      </ScreenFrame>
    );
  if (editing && !set)
    return (
      <ScreenFrame>
        <Window title={t("ハイライトを編集")} onClose={goBack}>
          <EmptyState title={t("このハイライトは見つかりませんでした")} />
        </Window>
      </ScreenFrame>
    );

  const save = async () => {
    if (total === 0) return toast(t("Kemuri を 1 つ以上選んでください"), "error");
    // ハイライトの名前は公開される。秘密鍵（nsec1…）が入っていたら止める（打った文は消さない）
    if (stopIfSecret(title, shownTitle)) return;
    setBusy(true);
    try {
      if (editing) {
        await saveHighlight(editing, { title, cover: cover === undefined && !set?.image && autoCover ? autoCover : cover, color, emoji, keep, add: pickedStories });
        feedback.sent();
        toast(t("ハイライトを保存しました"));
        goBack();
      } else {
        await createHighlight(shownTitle || t("ハイライト"), pickedStories, shownCover, { color: shownColor, emoji: shownEmoji ?? null });
        feedback.sent();
        toast(t("ハイライトを作りました。プロフィールに並びます"));
        goBack();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };
  // 表紙に自分の写真を選ぶ（正方形に切り取って置く。中身の Kemuri の写真から選ぶのは下のマスの「表紙にする」）
  const pickCover = async () => {
    if (uploading) return;
    try {
      const picked = (await pickMedia({ crop: [1, 1] })).find((m) => m.mime.startsWith("image/"));
      if (!picked) return;
      setUploading(true);
      const up = await uploadMedia(picked, mediaServer, { aspect: 1, maxWidth: 600 });
      setCover(up.url);
      feedback.tap();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setUploading(false);
    }
  };
  const remove = () =>
    editing &&
    Alert.alert(t("「{title}」を消しますか？", { title: shownTitle }), t("プロフィールの並びから消えます（上げ直した投稿は残ります）"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("消す"),
        style: "destructive",
        onPress: () => {
          setBusy(true);
          deleteHighlight(editing)
            .then(() => {
              toast(t("ハイライトを消しました"));
              goBack();
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"))
            .finally(() => setBusy(false));
        },
      },
    ]);

  return (
    <ScreenFrame>
      <Window title={editing ? t("ハイライトを編集") : t("新しいハイライト")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingBottom: 28, width: "100%", maxWidth: 600, alignSelf: "center" }}>
          <View className="items-center gap-[10px] px-[14px] pt-[16px]">
            <Pressable accessibilityRole="button" accessibilityLabel={t("表紙の写真を選ぶ")} disabled={uploading} onPress={() => void pickCover()} style={({ pressed }) => ({ opacity: pressed || uploading ? 0.6 : 1 })}>
              <HighlightCover owner={me} image={shownCover} firstId={keep[0]} title={shownTitle || t("ハイライト")} size={96} color={shownColor} emoji={shownEmoji} />
              <View pointerEvents="none" className="absolute bottom-0 right-0 h-[30px] w-[30px] items-center justify-center rounded-full border-2 border-page bg-accent">
                <Icon name="image-plus" size={15} tone="panel" />
              </View>
            </Pressable>
            <Button size="sm" variant="outline" icon="image-plus" label={uploading ? t("写真を置いています…") : t("写真を選んで表紙にする")} disabled={uploading} onPress={() => void pickCover()} />
            <View className="w-full">
              <TextField
                value={shownTitle}
                onChangeText={(v) => setTitle(v)}
                placeholder={t("ハイライトの名前")}
                accessibilityLabel={t("ハイライトの名前")}
                maxLength={MAX_HIGHLIGHT_TITLE}
                returnKeyType="done"
                className="text-center"
              />
            </View>
            {shownCover && (cover !== null || set?.image) ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("表紙をはずす")} hitSlop={6} onPress={() => setCover(null)}>
                <Txt tone="sub" className="text-[12px]">
                  {t("表紙をはずす（1 つ目を表紙にする）")}
                </Txt>
              </Pressable>
            ) : null}
          </View>

          <View className="gap-[8px] pt-[16px]">
            <Txt className="px-[14px] text-[13px] font-bold">{t("色")}</Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} scrollsToTop={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 12 }} accessibilityRole="radiogroup" accessibilityLabel={t("ハイライトの色")}>
              {HIGHLIGHT_COLORS.map((c) => (
                <Swatch key={c.id} id={c.id} on={shownColor === c.id} onPress={() => setColor(c.id)} />
              ))}
            </ScrollView>
            <Txt className="px-[14px] pt-[6px] text-[13px] font-bold">{t("表紙の絵文字")}</Txt>
            <View className="flex-row flex-wrap gap-[6px] px-[14px]" accessibilityRole="radiogroup" accessibilityLabel={t("表紙の絵文字")}>
              <EmojiChip emoji={null} on={!shownEmoji} onPress={() => setEmoji(null)} />
              {EMOJIS.map((e) => (
                <EmojiChip key={e} emoji={e} on={shownEmoji === e} onPress={() => setEmoji(e)} />
              ))}
            </View>
            {shownCover ? (
              <Txt tone="sub" className="px-[14px] text-[11.5px] leading-[17px]">
                {t("表紙に写真があるときは、絵文字は出ません（輪の色は出ます）")}
              </Txt>
            ) : null}
          </View>

          {set && set.ids.length > 0 ? (
            <View className="gap-[8px] pt-[18px]">
              <Txt className="px-[14px] text-[13px] font-bold">{t("このハイライトの Kemuri（押すと外す）")}</Txt>
              <View className="flex-row flex-wrap gap-[8px] px-[14px]">
                {set.ids.map((id) => (
                  <SetTile
                    key={id}
                    id={id}
                    owner={me}
                    width={tile}
                    on={!removed[id]}
                    cover={shownCover}
                    onToggle={() => setRemoved((r) => (r[id] ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)) : { ...r, [id]: true }))}
                    onCover={(url) => setCover(url)}
                  />
                ))}
              </View>
            </View>
          ) : null}

          <View className="gap-[8px] pt-[18px]">
            <Txt className="px-[14px] text-[13px] font-bold">{editing ? t("記録から足す") : t("Kemuri を選ぶ")}</Txt>
            {choices.length === 0 ? (
              <Txt tone="sub" className="px-[14px] text-[12.5px] leading-[19px]">
                {t("入れられる Kemuri が記録にありません（みんなに上げた Kemuri だけを入れられます）")}
              </Txt>
            ) : (
              <View className="flex-row flex-wrap gap-[8px] px-[14px]">
                {choices.map((s) => {
                  const pic = coverOf(s);
                  return (
                    <Tile
                      key={s.id}
                      story={s}
                      width={tile}
                      on={picked.includes(s.id)}
                      cover={!!pic && pic === shownCover}
                      label={t("{date} の Kemuri", { date: dateLabel(s.createdAt) }) + (s.text ? t("：{text}", { text: s.text.slice(0, 40) }) : "")}
                      onToggle={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))}
                      onCover={pic ? () => setCover(pic) : undefined}
                    />
                  );
                })}
              </View>
            )}
          </View>

          <View className="gap-[10px] px-[14px] pt-[22px]">
            <Button
              testID="highlight-save"
              label={busy ? t("保存しています…") : editing ? t("保存する") : t("ハイライトを作る（{n} 件）", { n: total })}
              icon="check"
              variant="primary"
              disabled={busy}
              onPress={() => void save()}
              style={{ alignSelf: "stretch" }}
            />
            {editing ? <Button label={t("ハイライトを消す")} icon="trash" disabled={busy} onPress={remove} style={{ alignSelf: "stretch" }} /> : null}
          </View>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
