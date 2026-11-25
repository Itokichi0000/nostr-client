// Kemuri（ストーリー）を作る画面。画面いっぱいの見本の上で作る：右の縦の道具（文字・ステッカー・ペン・地の色・写真と動画・消えるまで・コメント）、
// 下にひとことと送る先（みんな・親しい友達・選んだ人）と送るボタン。置いた文字・ステッカーは指で動かす・2 本指で大きさと回転・ゴミ箱へ運ぶと消える。
// 写真・動画をいくつか選ぶと 1 つずつの Kemuri にして続けて上げる（置いたもの・ひとことは 1 つずつ）。動画は 60 秒まで（kind 22）。
// 「あなたも」から開いたとき（?addyours=<元の Kemuri の id>&prompt=<お題>）は、お題を上に出し、同じお題の「あなたも」を置いておく。
// 投稿の紹介（?quote=）もできる。全画面なので余白は useWindowInsets（CLAUDE.md 10-110 章）
import { Image } from "expo-image";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, TextInput, View, type LayoutChangeEvent } from "react-native";

import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import type { Stroke } from "@/components/draw/ink";
import { DragItem, type DragState } from "@/components/story/create/DragItem";
import { StickerTray, type StickerDraft } from "@/components/story/create/StickerTray";
import { StoryInkPad } from "@/components/story/create/StoryInkPad";
import { BLANK_TEXT, TextEditor, type TextDraft } from "@/components/story/create/TextEditor";
import { INK_SHEET, nextSpot, previewSize, trashZone, videoFits } from "@/components/story/create/storyEditMath";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { StoryBody } from "@/components/story/StoryBody";
import { StickerFace, StoryTextFace, stickerLabel } from "@/components/story/StoryLayers";
import { Txt } from "@/components/Txt";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useWindowInsets } from "@/hooks/useWindowInsets";
import { t } from "@/i18n";
import { encodeDoodle } from "@/lib/doodleCodec";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { pickMedia, uploadEncrypted, uploadMedia, type PickedMedia } from "@/lib/upload";
import { videoDuration } from "@/lib/videoDuration";
import { useAccount } from "@/nostr/account";
import { sendPrivateStory } from "@/nostr/dm/store";
import { useNote } from "@/nostr/eventCache";
import {
  buildPrivateStory,
  lastChosen,
  MAX_STORY_VIDEO_SEC,
  postPublicStory,
  rememberChosen,
  rememberOwnPrivateStory,
  signerReadyForStories,
  useStories,
  type Story,
  type StoryMedia,
  type StoryOptions,
} from "@/nostr/stories";
import { DEFAULT_SCALE, MAX_INK_CHARS, MAX_STICKERS, MAX_TEXTS, newPlacedId, STICKER_LIMITS, type StoryCommentsMode, type StorySticker, type StoryText } from "@/nostr/storyStickers";
import { useTheme } from "@/theme/ThemeProvider";
import { DEFAULT_STORY_BG, STORY_BGS, STORY_HOURS, STORY_TEXT_SIZES, type StoryTextSize } from "@/theme/storyLook";

type Audience = "public" | "close" | "chosen";
/** 1 つの Kemuri（写真・動画は 1 つずつ。置いたもの・ひとこと・手描きもそれぞれ） */
type Page = { key: string; media?: PickedMedia; text: string; texts: StoryText[]; stickers: StorySticker[]; strokes: Stroke[]; ink?: string };
type Tray = null | "bg" | "hours" | "stickers" | "pen";

/** 一度に上げる写真・動画の数 */
const MAX_PAGES = 10;
const TEXT_MAX = 300;
const HEX = /^[0-9a-f]{64}$/;
const isVideo = (m?: PickedMedia) => !!m && m.mime.startsWith("video/");
const blankPage = (): Page => ({ key: newPlacedId(), text: "", texts: [], stickers: [], strokes: [] });
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** 見本の上の丸い道具（暗い地に白いアイコン） */
function RailButton({ label, icon, glyph, on, onPress, badge }: { label: string; icon?: IconName; glyph?: string; on?: boolean; onPress: () => void; badge?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={on !== undefined ? { selected: on } : undefined}
      hitSlop={4}
      onPress={() => {
        feedback.tap();
        onPress();
      }}
      className="items-center"
    >
      <View className="h-[40px] w-[40px] items-center justify-center rounded-full" style={{ backgroundColor: on ? "#fff" : "rgba(0,0,0,0.45)" }}>
        {glyph ? (
          <Txt maxFontSizeMultiplier={1} className="text-[17px] font-bold" style={{ color: on ? "#111" : "#fff" }}>
            {glyph}
          </Txt>
        ) : icon ? (
          <Icon name={icon} size={19} color={on ? "#111" : "#fff"} />
        ) : null}
      </View>
      {badge ? (
        <Txt maxFontSizeMultiplier={1} className="mt-[2px] text-[10px] font-bold" style={{ color: "#fff", textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 2, textShadowOffset: { width: 0, height: 1 } }}>
          {badge}
        </Txt>
      ) : null}
    </Pressable>
  );
}

/** 見本の下に出す選びもの（地の色・消えるまで） */
function TrayPanel({ children }: { children: ReactNode }) {
  return (
    <View className="absolute bottom-[10px] left-[10px] right-[10px] gap-[10px] rounded-[18px] px-[12px] py-[12px]" style={{ backgroundColor: "rgba(0,0,0,0.62)" }}>
      {children}
    </View>
  );
}

function DarkChip({ label, a11y, on, onPress }: { label: string; a11y: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={a11y}
      onPress={onPress}
      className="h-[34px] items-center justify-center rounded-full px-[14px]"
      style={{ backgroundColor: on ? "#fff" : "rgba(255,255,255,0.16)" }}
    >
      <Txt maxFontSizeMultiplier={1.2} className="text-[13px] font-bold" style={{ color: on ? "#111" : "#fff" }}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** 送る先の札（みんな・親しい友達・選んだ人） */
function AudiencePill({ icon, label, a11y, on, onPress, accent }: { icon: IconName; label: string; a11y: string; on: boolean; onPress: () => void; accent?: "close" }) {
  const { colors } = useTheme();
  const fill = on ? (accent === "close" ? colors.hot : colors.accent) : "rgba(255,255,255,0.14)";
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={a11y}
      onPress={onPress}
      className="h-[38px] flex-row items-center gap-[6px] rounded-full px-[12px]"
      style={{ backgroundColor: fill }}
    >
      <Icon name={icon} size={15} color={on ? colors.panel : "#fff"} />
      <Txt maxFontSizeMultiplier={1.2} numberOfLines={1} className="text-[13px] font-bold" style={{ color: on ? colors.panel : "#fff" }}>
        {label}
      </Txt>
    </Pressable>
  );
}

export default function StoryNewScreen() {
  const params = useLocalSearchParams<{ quote?: string; addyours?: string; prompt?: string }>();
  const { colors } = useTheme();
  const insets = useWindowInsets();
  const kb = useKeyboardInset();
  const focused = useIsFocused();
  const me = useAccount((s) => s.pubkey);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const hours = usePrefs((s) => s.storyHours);
  const setHours = usePrefs((s) => s.setStoryHours);
  const closeFriends = useStories((s) => s.closeFriends);
  useEffect(() => signerReadyForStories(), []);

  const [quote, setQuote] = useState(() => {
    const q = one(params.quote);
    return q && HEX.test(q) ? q : undefined;
  });
  const quoted = useNote(quote);
  // 「あなたも」：元の Kemuri の id とお題（お題が来ていなければ、手元の元の Kemuri のステッカーから）
  const fromId = one(params.addyours);
  const fromStory = useStories((s) => (fromId && HEX.test(fromId) ? s.byId[fromId] : undefined));
  const [addYours] = useState(() => {
    if (!fromId || !HEX.test(fromId)) return undefined;
    const given = one(params.prompt)?.trim();
    const sticker = fromStory?.stickers?.find((s) => s.type === "addyours");
    const prompt = given || (sticker?.type === "addyours" ? sticker.prompt : fromStory?.addYours?.prompt) || "";
    const clean = [...prompt].slice(0, STICKER_LIMITS.prompt).join("").trim();
    return clean ? { from: fromId, prompt: clean } : undefined;
  });

  const [pages, setPages] = useState<Page[]>(() => {
    const p = blankPage();
    // 「あなたも」は、同じお題のステッカーを置いておく（続く人もお題をつなげるように。いらなければゴミ箱へ）
    if (addYours) p.stickers = [{ id: newPlacedId(), type: "addyours", prompt: addYours.prompt, x: 500, y: 760, scale: DEFAULT_SCALE }];
    return [p];
  });
  const [cur, setCur] = useState(0);
  const at = Math.min(cur, pages.length - 1);
  const page = pages[at];
  const patch = (fn: (p: Page) => Page) => setPages((list) => list.map((p, k) => (k === at ? fn(p) : p)));

  const [bg, setBg] = useState(DEFAULT_STORY_BG);
  const [size, setSize] = useState<StoryTextSize>("m");
  const [audience, setAudience] = useState<Audience>("public");
  const [comments, setComments] = useState<StoryCommentsMode>("everyone");
  // 「選んだ人だけ」を選ぶ前の送る先。人を選ぶ画面を取り消したとき、だまって「みんな」にしないで、ここへ戻す
  const prevAudience = useRef<Audience>("public");
  const [chosen, setChosen] = useState<string[]>(() => (me ? lastChosen(me) : []));
  const [picking, setPicking] = useState(false);
  const [mentioning, setMentioning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tray, setTray] = useState<Tray>(null);
  const [editing, setEditing] = useState<{ id: string | null; draft: TextDraft } | null>(null);
  const [drag, setDrag] = useState<DragState>("idle");
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const area = previewSize(avail.w, avail.h);
  const onAvail = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (Math.abs(width - avail.w) > 0.5 || Math.abs(height - avail.h) > 0.5) setAvail({ w: width, h: height });
  };

  const hasMedia = pages.some((p) => !!p.media);
  const placedCount = page.texts.length + page.stickers.length;

  // ─── 写真・動画 ───
  const pick = async () => {
    try {
      const list = await pickMedia();
      if (list.length === 0) return;
      const ok: PickedMedia[] = [];
      let long = 0;
      for (const m of list) {
        if (!m.mime.startsWith("image/") && !isVideo(m)) continue;
        if (isVideo(m)) {
          const d = await videoDuration(m);
          if (!videoFits(d, MAX_STORY_VIDEO_SEC)) {
            long++;
            continue;
          }
          ok.push({ ...m, duration: d });
        } else ok.push(m);
      }
      if (long > 0) toast(t("{n} 秒より長い動画は入れませんでした", { n: MAX_STORY_VIDEO_SEC }), "error");
      if (ok.length === 0) return;
      // はじめの 1 つは、いまの何もない Kemuri に入れる（置いた文字・ひとことはそのまま）
      const first = !pages[0].media && pages.length === 1;
      const room = MAX_PAGES - (first ? 0 : pages.length);
      if (ok.length > room) toast(t("写真・動画は {n} つまでです", { n: MAX_PAGES }), "error");
      const take = ok.slice(0, room);
      if (take.length === 0) return;
      const next = first ? [{ ...pages[0], media: take[0] }, ...take.slice(1).map((media) => ({ ...blankPage(), media }))] : [...pages, ...take.map((media) => ({ ...blankPage(), media }))];
      setPages(next);
      setCur(first ? 0 : pages.length);
      setTray(null);
      // 紹介と写真は一緒にしない（写真を選んだら、紹介はやめる）
      setQuote(undefined);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const removeCurrent = () => {
    if (pages.length <= 1) {
      // 最後の 1 つは、写真だけ外して何もない Kemuri に戻す（置いたもの・ひとことは残す）
      patch((p) => ({ ...p, media: undefined }));
      return;
    }
    setPages(pages.filter((_, k) => k !== at));
    setCur(Math.max(0, at - 1));
  };

  // ─── 置く文字 ───
  const openText = (s: StoryText | null) => {
    setTray(null);
    if (!s && page.texts.length >= MAX_TEXTS) {
      toast(t("文字は {n} 個まで置けます", { n: MAX_TEXTS }), "error");
      return;
    }
    setEditing({ id: s?.id ?? null, draft: s ? { text: s.text, color: s.color, font: s.font, align: s.align, bg: s.bg } : BLANK_TEXT });
  };
  const finishText = (d: TextDraft | null) => {
    const id = editing?.id ?? null;
    setEditing(null);
    if (id) {
      patch((p) => ({ ...p, texts: d ? p.texts.map((s) => (s.id === id ? { ...s, ...d } : s)) : p.texts.filter((s) => s.id !== id) }));
      return;
    }
    if (!d) return;
    const spot = nextSpot(placedCount);
    patch((p) => ({ ...p, texts: [...p.texts, { id: newPlacedId(), ...d, ...spot, scale: DEFAULT_SCALE, rotate: 0 }] }));
  };

  // ─── ステッカー ───
  const placeSticker = (d: StickerDraft) => {
    setTray(null);
    if (page.stickers.length >= MAX_STICKERS) {
      toast(t("ステッカーは {n} 個まで置けます", { n: MAX_STICKERS }), "error");
      return;
    }
    const spot = nextSpot(placedCount, 560);
    patch((p) => ({ ...p, stickers: [...p.stickers, { ...d, id: newPlacedId(), ...spot, scale: DEFAULT_SCALE } as StorySticker] }));
  };

  // ─── ペン ───
  const finishPen = () => {
    if (page.strokes.length === 0) {
      patch((p) => ({ ...p, ink: undefined }));
      setTray(null);
      return;
    }
    const ink = encodeDoodle({ v: 1, w: INK_SHEET.w, h: INK_SHEET.h, bg: null, strokes: page.strokes }, MAX_INK_CHARS);
    if (!ink) {
      feedback.error();
      toast(t("線が多すぎて入りません。いくつか戻してください"), "error");
      return;
    }
    patch((p) => ({ ...p, ink }));
    setTray(null);
  };

  // ─── 送る ───
  const recipients = audience === "close" ? (closeFriends ?? []) : audience === "chosen" ? chosen : [];
  const pageEmpty = (p: Page) => !p.media && !p.text.trim() && !quote && p.texts.length === 0 && p.stickers.length === 0 && !p.ink;

  const post = async () => {
    if (!me || busy) return;
    if (pages.every(pageEmpty)) {
      toast(t("写真を選ぶか、ひとこと・文字・ステッカーを置いてください"), "error");
      return;
    }
    if (audience === "close" && recipients.length === 0) {
      toast(closeFriends === null ? t("親しい友達の一覧を読み込み中です。少し待ってからもう一度お試しください") : t("親しい友達がまだいません。先に選んでください"), "error");
      return;
    }
    if (audience === "chosen" && recipients.length === 0) {
      prevAudience.current = "public";
      setPicking(true);
      return;
    }
    if (audience !== "public" && pages.some((p) => isVideo(p.media))) {
      toast(t("動画の Kemuri は、いまは「みんな」にだけ上げられます"), "error");
      return;
    }
    if (audience !== "public" && pages.some((p) => p.stickers.some((s) => s.type === "mention"))) {
      toast(t("メンションは「みんな」の Kemuri だけで使えます。ゴミ箱へ運んで外してください"), "error");
      return;
    }
    const entries = pages.filter((p) => !pageEmpty(p));
    // 秘密鍵（nsec1…）が入っていたら上げずに、わけを出す（Amethyst・細かい動き（書く））
    if (stopIfSecret(...entries.flatMap((p) => [p.text, ...p.texts.map((s) => s.text)]))) return;
    let posted = 0;
    // 封をして届けるとき、どれか 1 つでも届かなかった人（Kemuri ごとに届かなかった人がちがうことがある）
    const missed = new Set<string>();
    try {
      for (const [k, entry] of entries.entries()) {
        const step = entries.length > 1 ? t("（{k} / {n}）", { k: k + 1, n: entries.length }) : "";
        const opt: StoryOptions = {
          bg,
          size,
          hours,
          quote: quote && !entry.media ? { id: quote, author: quoted?.pubkey } : undefined,
          comments: audience === "public" && comments === "author" ? "author" : undefined,
          stickers: entry.stickers,
          texts: entry.texts,
          ink: entry.ink,
          addYours: k === 0 ? addYours : undefined,
        };
        let media: StoryMedia | undefined;
        if (entry.media) {
          setBusy((isVideo(entry.media) ? t("動画を置いています…") : t("写真を置いています…")) + step);
          if (audience !== "public") {
            // 封をして届けるものは、写真も暗号化して置く（鍵は封筒の中でだけ渡る）
            const f = await uploadEncrypted(entry.media, mediaServer);
            media = { url: f.url, mime: f.mime, sha256: f.hash, width: entry.media.width, height: entry.media.height, key: f.key, nonce: f.nonce };
          } else {
            const up = await uploadMedia(entry.media, mediaServer);
            media = { url: up.url, mime: up.mime, sha256: up.sha256, width: up.width, height: up.height, duration: entry.media.duration };
          }
        }
        if (audience === "public") {
          setBusy(t("Kemuri を上げています…") + step);
          await postPublicStory(entry.text, media, opt);
        } else {
          setBusy(t("{n} 人に届けています…", { n: recipients.length }) + step);
          const rumor = buildPrivateStory(me, entry.text, media, { ...opt, chosen: audience === "chosen" });
          const failures = await sendPrivateStory(rumor, recipients);
          if (failures.size === recipients.length) throw new Error([...failures.values()][0] ?? t("届けられませんでした"));
          rememberOwnPrivateStory(me, rumor, recipients.filter((p) => !failures.has(p)));
          for (const p of failures.keys()) missed.add(p);
        }
        posted++;
      }
      if (audience === "chosen") rememberChosen(me, chosen);
      feedback.sent();
      // 一部の人に届かなかったときは、成功と失敗の知らせを続けて出さず、1 つにまとめる
      if (missed.size > 0) toast(t("{ok} 人に届きました。{ng} 人には届きませんでした", { ok: recipients.length - missed.size, ng: missed.size }), "error");
      else toast(posted > 1 ? t("Kemuri を {n} つ上げました", { n: posted }) : t("Kemuri を上げました。{h} 時間で消えます", { h: hours }));
      goBack();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      // それまでの Kemuri で届かなかった人がいたら、それも知らせる（やり直しの対象から外れるため）
      if (missed.size > 0) toast(t("{ok} 人に届きました。{ng} 人には届きませんでした", { ok: recipients.length - missed.size, ng: missed.size }), "error");
      // 上がったものは外して、残りだけをやり直せるように
      if (posted > 0) {
        const done = new Set(entries.slice(0, posted).map((p) => p.key));
        const rest = pages.filter((p) => !done.has(p.key));
        setPages(rest.length > 0 ? rest : [blankPage()]);
        setCur(0);
      }
    } finally {
      setBusy(null);
    }
  };

  // ─── 見本 ───
  const video = isVideo(page.media);
  const preview: Story = {
    id: `preview-${page.key}`,
    pubkey: me ?? "",
    createdAt: 0,
    expires: 0,
    text: page.text,
    bg,
    size,
    quote: page.media ? undefined : quote,
    image: page.media && !video ? { url: page.media.uri, mime: page.media.mime } : undefined,
    video: page.media && video ? { url: page.media.uri, mime: page.media.mime } : undefined,
    texts: page.texts,
    stickers: page.stickers,
    // ペンで描いているあいだは、描くところ（StoryInkPad）が線を見せる
    ink: tray === "pen" ? undefined : page.ink,
  };
  const empty = pages.length === 1 && pageEmpty(page);
  const updateText = (id: string, next: { x: number; y: number; scale: number; rotate: number }) => patch((p) => ({ ...p, texts: p.texts.map((s) => (s.id === id ? { ...s, ...next } : s)) }));
  const updateSticker = (id: string, next: { x: number; y: number; scale: number }) => patch((p) => ({ ...p, stickers: p.stickers.map((s) => (s.id === id ? { ...s, x: next.x, y: next.y, scale: next.scale } : s)) }));
  const renderText = (s: StoryText, unit: number) => (
    <DragItem
      placement={{ x: s.x, y: s.y, scale: s.scale, rotate: s.rotate }}
      area={area}
      canRotate
      label={t("置いた文字：{text}", { text: s.text })}
      onCommit={(next) => updateText(s.id, next)}
      onDelete={() => patch((p) => ({ ...p, texts: p.texts.filter((x) => x.id !== s.id) }))}
      onTap={() => openText(s)}
      onDragState={setDrag}
    >
      <StoryTextFace text={s} unit={unit} />
    </DragItem>
  );
  const renderSticker = (s: StorySticker, unit: number) => (
    <DragItem
      placement={{ x: s.x, y: s.y, scale: s.scale, rotate: 0 }}
      area={area}
      canRotate={false}
      label={t("置いたステッカー：{name}", { name: stickerLabel(s) })}
      onCommit={(next) => updateSticker(s.id, next)}
      onDelete={() => patch((p) => ({ ...p, stickers: p.stickers.filter((x) => x.id !== s.id) }))}
      onTap={() => {}}
      onDragState={setDrag}
    >
      <StickerFace sticker={s} unit={unit * (s.scale / 100)} />
    </DragItem>
  );
  const trash = trashZone(area);

  // キーボードが出ているときは、下の段を持ち上げる（見本は縮む）。文字を打つ幕・ステッカーの棚は自分で持ち上げる
  const lift = !editing && tray !== "stickers" && kb > 0 ? kb + (Platform.OS === "ios" ? insets.bottom : 0) : insets.bottom;
  const pens = tray === "pen";
  const chrome = !pens && drag === "idle";
  const audienceText = audience === "public" ? t("みんな") : audience === "close" ? t("親しい友達 {n} 人", { n: closeFriends?.length ?? 0 }) : t("選んだ {n} 人", { n: chosen.length });
  const sendLabel = pages.filter((p) => !pageEmpty(p)).length > 1 ? t("Kemuri を {n} つ上げる", { n: pages.filter((p) => !pageEmpty(p)).length }) : t("Kemuri を上げる");

  return (
    <View style={{ flex: 1, backgroundColor: "#000", paddingTop: insets.top, paddingBottom: lift }}>
      {focused ? <StatusBar style="light" /> : null}
      <View className="flex-1 items-center justify-center" onLayout={onAvail} style={{ paddingHorizontal: 6, paddingTop: 4 }}>
        {area.w > 0 ? (
          <View accessibilityLabel={t("Kemuri の見本")} className="overflow-hidden rounded-[20px]" style={{ width: area.w, height: area.h, backgroundColor: "#111" }}>
            {/* 何もないところを押すと、文字を置く（選びものが開いていれば閉じる） */}
            <Pressable
              accessible={false}
              importantForAccessibility="no"
              onPress={() => (tray ? setTray(null) : openText(null))}
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
            />
            <StoryBody story={preview} paused={!!editing || !!tray || !focused} overlay={pens ? undefined : { renderText, renderSticker }} />
            {empty && !pens ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("写真を選ぶ")} onPress={() => void pick()} className="absolute left-[40px] right-[40px] items-center gap-[8px]" style={{ top: "32%" }}>
                <View className="h-[60px] w-[60px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.25)" }}>
                  <Icon name="image-plus" size={28} color="#fff" />
                </View>
                <Txt maxFontSizeMultiplier={1} className="text-center text-[14px] font-bold" style={{ color: "#fff" }}>
                  {t("写真・動画を選ぶ")}
                </Txt>
                <Txt maxFontSizeMultiplier={1} className="text-center text-[12px] leading-[17px]" style={{ color: "rgba(255,255,255,0.85)" }}>
                  {t("右の Aa で文字、ステッカー、ペンも置けます")}
                </Txt>
              </Pressable>
            ) : null}
            {pens ? <StoryInkPad area={area} strokes={page.strokes} onChange={(strokes) => patch((p) => ({ ...p, strokes }))} onDone={finishPen} /> : null}

            {/* 上：閉じる・「あなたも」のお題・記録 */}
            {chrome ? (
              <View className="absolute left-[10px] right-[10px] top-[10px] flex-row items-start gap-[8px]" pointerEvents="box-none">
                <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} hitSlop={8} onPress={goBack} className="h-[38px] w-[38px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(0,0,0,0.45)" }}>
                  <Icon name="close" size={19} color="#fff" />
                </Pressable>
                <View className="flex-1 items-center" pointerEvents="none">
                  {addYours ? (
                    <View className="max-w-full rounded-[14px] px-[12px] py-[6px]" style={{ backgroundColor: "rgba(0,0,0,0.55)" }}>
                      <Txt maxFontSizeMultiplier={1.2} numberOfLines={2} className="text-center text-[12.5px] font-bold" style={{ color: "#fff" }}>
                        {t("あなたも：{q}", { q: addYours.prompt })}
                      </Txt>
                    </View>
                  ) : null}
                </View>
                <View style={{ width: 38 }} />
              </View>
            ) : null}

            {/* 右の縦の道具 */}
            {chrome ? (
              <View className="absolute right-[10px] gap-[10px]" style={{ top: 10 }} pointerEvents="box-none">
                <RailButton label={t("Kemuri の記録")} icon="clock" onPress={() => router.push("/story-archive")} />
                <RailButton label={t("文字を置く")} glyph="Aa" onPress={() => openText(null)} />
                <RailButton label={t("ステッカーを置く")} icon="smile" on={tray === "stickers"} onPress={() => setTray("stickers")} />
                <RailButton label={t("ペンで描く")} icon="pencil" onPress={() => setTray("pen")} />
                {!page.media ? <RailButton label={t("地の色と文字の大きさ")} icon="layers" on={tray === "bg"} onPress={() => setTray(tray === "bg" ? null : "bg")} /> : null}
                <RailButton label={t("写真・動画を選ぶ")} icon="image-plus" onPress={() => void pick()} />
                <RailButton label={t("消えるまで：{h} 時間", { h: hours })} icon="hourglass" badge={`${hours}h`} on={tray === "hours"} onPress={() => setTray(tray === "hours" ? null : "hours")} />
                {audience === "public" ? (
                  <RailButton
                    label={comments === "everyone" ? t("コメント：みんなに見せる") : t("コメント：自分にだけ")}
                    icon={comments === "everyone" ? "globe" : "lock"}
                    onPress={() => {
                      const next = comments === "everyone" ? "author" : "everyone";
                      setComments(next);
                      toast(next === "author" ? t("コメントは自分にだけ届きます（ほかの人には見えません）") : t("コメントはみんなに見えます"));
                    }}
                  />
                ) : null}
                {page.media ? <RailButton label={video ? t("この動画を外す") : t("この写真を外す")} icon="trash" onPress={removeCurrent} /> : null}
              </View>
            ) : null}

            {/* 動かしているあいだのゴミ箱 */}
            {drag !== "idle" ? (
              <View
                pointerEvents="none"
                accessibilityLabel={drag === "trash" ? t("離すと消えます") : t("ゴミ箱")}
                className="absolute items-center justify-center rounded-full"
                style={{
                  left: trash.cx - trash.r / 2 - (drag === "trash" ? 6 : 0),
                  top: trash.cy - trash.r / 2 - (drag === "trash" ? 6 : 0),
                  width: trash.r + (drag === "trash" ? 12 : 0),
                  height: trash.r + (drag === "trash" ? 12 : 0),
                  backgroundColor: drag === "trash" ? colors.hot : "rgba(0,0,0,0.5)",
                  borderWidth: 2,
                  borderColor: "#fff",
                }}
              >
                <Icon name="trash" size={drag === "trash" ? 22 : 18} color="#fff" />
              </View>
            ) : null}

            {/* 地の色・文字の大きさ */}
            {tray === "bg" && chrome ? (
              <TrayPanel>
                <ScrollView keyboardShouldPersistTaps="handled" horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 10 }}>
                  {STORY_BGS.map((b) => {
                    const paint = b.colors.length > 0 ? b.colors : [colors.accent, colors.deep];
                    const on = bg === b.id;
                    return (
                      <Pressable
                        key={b.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                        aria-checked={on}
                        accessibilityLabel={t("地の色：{name}", { name: t(b.label) })}
                        onPress={() => setBg(b.id)}
                        className="h-[36px] w-[36px] items-center justify-center rounded-full"
                        style={{ borderWidth: 2.5, borderColor: on ? "#fff" : "transparent", padding: 2 }}
                      >
                        <View className="h-full w-full overflow-hidden rounded-full" style={{ flexDirection: "row" }}>
                          {paint.map((c, i) => (
                            <View key={`${c}-${i}`} style={{ flex: 1, backgroundColor: c }} />
                          ))}
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <View className="flex-row items-center gap-[8px]">
                  <Txt maxFontSizeMultiplier={1.2} className="text-[12px] font-bold" style={{ color: "rgba(255,255,255,0.8)" }}>
                    {t("ひとことの大きさ")}
                  </Txt>
                  {STORY_TEXT_SIZES.map((s) => (
                    <DarkChip key={s.id} label={t(s.label)} a11y={t("文字の大きさ：{name}", { name: t(s.label) })} on={size === s.id} onPress={() => setSize(s.id)} />
                  ))}
                </View>
              </TrayPanel>
            ) : null}
            {/* 消えるまで */}
            {tray === "hours" && chrome ? (
              <TrayPanel>
                <Txt maxFontSizeMultiplier={1.2} className="text-[12px] font-bold" style={{ color: "rgba(255,255,255,0.8)" }}>
                  {t("消えるまで")}
                </Txt>
                <View className="flex-row gap-[8px]">
                  {STORY_HOURS.map((h) => (
                    <DarkChip key={h} label={t("{h} 時間", { h })} a11y={t("{h} 時間で消える", { h })} on={hours === h} onPress={() => setHours(h)} />
                  ))}
                </View>
              </TrayPanel>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* 下の段：写真・動画の並び・ひとこと・送る先・送るボタン */}
      <View className="gap-[8px] px-[10px] pt-[8px]" pointerEvents={pens ? "none" : "auto"} style={{ opacity: pens ? 0.35 : 1 }}>
        {hasMedia ? (
          <ScrollView keyboardShouldPersistTaps="handled" horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}>
            {pages.map((p, k) => (
              <Pressable
                key={p.key}
                accessibilityRole="button"
                accessibilityState={{ selected: k === at }}
                accessibilityLabel={isVideo(p.media) ? t("動画 {n}", { n: k + 1 }) : t("写真 {n}", { n: k + 1 })}
                onPress={() => {
                  setCur(k);
                  setTray(null);
                }}
                className="items-center justify-center overflow-hidden rounded-[10px]"
                style={{ width: 40, height: 56, borderWidth: 2.5, borderColor: k === at ? colors.accent : "transparent", backgroundColor: "#222" }}
              >
                {p.media && !isVideo(p.media) ? <Image source={{ uri: p.media.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Icon name="play" size={16} color="#fff" />}
              </Pressable>
            ))}
            {pages.length < MAX_PAGES ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("写真を足す")}
                onPress={() => void pick()}
                className="items-center justify-center rounded-[10px]"
                style={{ width: 40, height: 56, borderWidth: 2, borderStyle: "dashed", borderColor: "rgba(255,255,255,0.5)" }}
              >
                <Icon name="plus" size={17} color="#fff" />
              </Pressable>
            ) : null}
          </ScrollView>
        ) : null}
        {quote ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("投稿の紹介をやめる")} onPress={() => setQuote(undefined)} className="flex-row items-center gap-[6px] self-start rounded-full px-[12px] py-[6px]" style={{ backgroundColor: "rgba(255,255,255,0.14)" }}>
            <Icon name="close" size={13} color="#fff" />
            <Txt maxFontSizeMultiplier={1.2} className="text-[12px] font-bold" style={{ color: "#fff" }}>
              {t("投稿の紹介をやめる")}
            </Txt>
          </Pressable>
        ) : null}
        <View className="min-h-[44px] flex-row items-center rounded-[22px] px-[16px]" style={{ backgroundColor: "rgba(255,255,255,0.12)" }}>
          <TextInput
            value={page.text}
            onChangeText={(text) => patch((p) => ({ ...p, text }))}
            placeholder={page.media ? (pages.length > 1 ? t("{n} つめにひとこと", { n: at + 1 }) : t("ひとことを添える")) : quote ? t("紹介のひとこと") : t("ひとこと（大きく真ん中に出ます）")}
            placeholderTextColor="rgba(255,255,255,0.55)"
            maxLength={TEXT_MAX}
            multiline
            accessibilityLabel={t("Kemuri のひとこと")}
            underlineColorAndroid="transparent"
            selectionColor={colors.accent}
            style={{ flex: 1, color: "#fff", fontSize: 15, lineHeight: 21, maxHeight: 86, paddingVertical: 10, outlineWidth: 0, outlineStyle: "none" as never }}
            onFocus={() => setTray(null)}
          />
        </View>
        <View className="flex-row items-center gap-[8px]">
          <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1 }} contentContainerStyle={{ gap: 8, alignItems: "center" }}>
            <AudiencePill icon="globe" label={t("みんな")} a11y={t("みんな")} on={audience === "public"} onPress={() => setAudience("public")} />
            <AudiencePill
              icon="heart"
              accent="close"
              label={t("親しい友達")}
              a11y={closeFriends === null ? t("親しい友達だけ（読み込み中）") : t("親しい友達だけ（{n} 人）", { n: closeFriends.length })}
              on={audience === "close"}
              onPress={() => {
                // 0 人のまま選ばせて、上げる段でエラーにしない（読み込み中の null は 0 人と扱わない）。選んでいる札をもう一度押すと、友達を選び直す
                if ((closeFriends !== null && closeFriends.length === 0) || audience === "close") {
                  setAudience("close");
                  if (closeFriends !== null && closeFriends.length === 0) toast(t("先に親しい友達を選びます"));
                  router.push("/close-friends");
                  return;
                }
                setAudience("close");
              }}
            />
            <AudiencePill
              icon="user-plus"
              label={chosen.length > 0 ? t("選んだ人 {n}", { n: chosen.length }) : t("選んだ人")}
              a11y={t("選んだ人だけ（{n} 人）", { n: chosen.length })}
              on={audience === "chosen"}
              onPress={() => {
                // まだだれも選んでいない・選んでいる札をもう一度押したときは、選ぶ画面を開く（取り消したら前のまま）
                if (chosen.length === 0 || audience === "chosen") {
                  prevAudience.current = audience === "chosen" ? (chosen.length > 0 ? "chosen" : "public") : audience;
                  setPicking(true);
                  return;
                }
                setAudience("chosen");
              }}
            />
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendLabel}
            accessibilityState={{ disabled: !!busy, busy: !!busy }}
            onPress={() => void post()}
            className="h-[48px] w-[48px] items-center justify-center rounded-full bg-accent"
            style={{ opacity: busy ? 0.7 : 1 }}
          >
            {busy ? <ActivityIndicator color={colors.panel} /> : <Icon name="send" size={20} tone="panel" weight={2.4} />}
          </Pressable>
        </View>
        <Txt maxFontSizeMultiplier={1.2} numberOfLines={2} className="pb-[4px] text-center text-[11.5px]" style={{ color: "rgba(255,255,255,0.7)" }}>
          {busy ?? (audience === "public" ? t("送る先：{who} ・ {h} 時間で消える", { who: audienceText, h: hours }) : t("送る先：{who} ・ 1 人ずつ封をして届けます（だれに見せたかはわかりません）", { who: audienceText }))}
        </Txt>
      </View>

      {editing ? <TextEditor initial={editing.draft} onDone={finishText} /> : null}
      {tray === "stickers" ? (
        <StickerTray
          onPlace={placeSticker}
          onClose={() => setTray(null)}
          hide={audience === "public" ? [] : ["mention"]}
          onMention={() => {
            setTray(null);
            setMentioning(true);
          }}
        />
      ) : null}
      <PeoplePicker
        visible={picking}
        initial={chosen}
        onClose={() => {
          setPicking(false);
          // だれも選ばずに取り消したら、選ぶ前の送る先に戻す（だまって「みんな」にしない）
          if (chosen.length === 0 && audience === "chosen") setAudience(prevAudience.current);
        }}
        onDone={(people) => {
          setChosen(people);
          if (people.length > 0) setAudience("chosen");
          else if (audience === "chosen") setAudience(prevAudience.current);
          setPicking(false);
        }}
      />
      {mentioning ? (
        <PeoplePicker
          visible
          initial={[]}
          max={1}
          title={t("メンションする人を選ぶ")}
          searchLabel={t("メンションする人を名前でさがす")}
          doneLabel={() => t("この人にする")}
          onClose={() => setMentioning(false)}
          onDone={(people) => {
            setMentioning(false);
            const pk = people[0];
            if (pk && HEX.test(pk)) placeSticker({ type: "mention", pubkey: pk });
          }}
        />
      ) : null}
    </View>
  );
}
