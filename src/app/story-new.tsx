// けむり（ストーリー）を上げる：写真とひとこと、または文字だけ（地の色・文字の大きさ）。投稿の紹介（?quote=）もできる。
// 見本はけむりを見る画面と同じ形（StoryBody）。写真をいくつか選ぶと、1 枚ずつのけむりにして続けて上げる。
// 見せる人：みんな／親しい友達だけ／このけむりだけ選んだ人（封をして 1 人ずつ届ける）。消えるまで：6・12・24 時間
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { StoryBody } from "@/components/story/StoryBody";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadEncrypted, uploadMedia, type PickedMedia } from "@/lib/upload";
import { useAccount } from "@/nostr/account";
import { sendPrivateStory } from "@/nostr/dm/store";
import { useNote } from "@/nostr/eventCache";
import {
  buildPrivateStory,
  lastChosen,
  postPublicStory,
  signerReadyForStories,
  rememberChosen,
  rememberOwnPrivateStory,
  useStories,
  type Story,
  type StoryMedia,
  type StoryOptions,
} from "@/nostr/stories";
import { useTheme } from "@/theme/ThemeProvider";
import { DEFAULT_STORY_BG, STORY_BGS, STORY_HOURS, STORY_TEXT_SIZES, type StoryTextSize } from "@/theme/storyLook";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { t } from "@/i18n";

type Audience = "public" | "close" | "chosen";
type Item = { media: PickedMedia; text: string };

/** 一度に上げる写真の数 */
const MAX_PHOTOS = 10;
const TEXT_MAX = 300;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-[8px]">
      <Txt className="text-[13px] font-bold">{title}</Txt>
      {children}
    </View>
  );
}

function Chip({ label, on, onPress, a11y }: { label: string; on: boolean; onPress: () => void; a11y?: string }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={a11y ?? label}
      onPress={onPress}
      className={`h-[34px] items-center justify-center rounded-full px-[14px] ${on ? "bg-accent" : "bg-chip"}`}
    >
      <Txt tone={on ? "panel" : "fg"} className="text-[13px] font-bold">
        {label}
      </Txt>
    </Pressable>
  );
}

function AudienceOption({ icon, label, hint, on, onPress }: { icon: IconName; label: string; hint: string; on: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      accessibilityLabel={label}
      onPress={onPress}
      className={`flex-row items-center gap-[10px] rounded-[16px] px-[14px] py-[11px] ${on ? "border-accent/60 bg-soft" : "border-transparent bg-chip"}`}
      style={{ borderWidth: 1.5 }}
    >
      <Icon name={icon} size={17} tone={on ? "accent" : "sub"} />
      <View className="flex-1 gap-[1px]">
        <Txt tone={on ? "accent" : "fg"} className="text-[13.5px] font-bold">
          {label}
        </Txt>
        <Txt tone="sub" className="text-[11.5px] leading-[16px]">
          {hint}
        </Txt>
      </View>
      {/* 3 つから 1 つを選ぶ印（丸）。選んでいない行に「＋」（足す）を出さない */}
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: on ? 0 : 1.5,
          borderColor: colors.sub,
          backgroundColor: on ? colors.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {on ? <Icon name="check" size={12} tone="panel" weight={2.8} /> : null}
      </View>
    </Pressable>
  );
}

export default function StoryNewScreen() {
  const { quote: quoteParam } = useLocalSearchParams<{ quote?: string }>();
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const hours = usePrefs((s) => s.storyHours);
  const setHours = usePrefs((s) => s.setStoryHours);
  const closeFriends = useStories((s) => s.closeFriends);
  useEffect(() => signerReadyForStories(), []);
  const [quote, setQuote] = useState(() => (quoteParam && /^[0-9a-f]{64}$/.test(quoteParam) ? quoteParam : undefined));
  const quoted = useNote(quote);
  const [items, setItems] = useState<Item[]>([]);
  const [cur, setCur] = useState(0);
  const [text, setText] = useState("");
  const [bg, setBg] = useState(DEFAULT_STORY_BG);
  const [size, setSize] = useState<StoryTextSize>("m");
  const [audience, setAudience] = useState<Audience>("public");
  // 「選んだ人だけ」を選ぶ前の見せる人。人を選ぶ画面を取り消したとき、だまって「みんな」にしないで、ここへ戻す
  const prevAudience = useRef<Audience>("public");
  const { height: screenH } = useWindowDimensions();
  // 見本の高さ：ふつうの iPhone では、見せる人まで 1 画面に近づくよう低めに（広い画面では 420 のまま）
  const previewH = Math.round(Math.min(420, Math.max(260, screenH * 0.36)));
  const [chosen, setChosen] = useState<string[]>(() => (me ? lastChosen(me) : []));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const at = Math.min(cur, Math.max(0, items.length - 1));
  const current = items[at];
  const caption = current ? current.text : text;
  const setCaption = (v: string) => {
    if (!current) return setText(v);
    setItems(items.map((it, k) => (k === at ? { ...it, text: v } : it)));
  };

  const pick = async () => {
    try {
      const list = await pickMedia();
      const photos = list.filter((m) => m.mime.startsWith("image/"));
      if (list.length > photos.length) toast(t("Kemuri には写真だけを使えます（動画は入れませんでした）"), "error");
      if (photos.length === 0) return;
      const room = MAX_PHOTOS - items.length;
      if (photos.length > room) toast(t("写真は {n} 枚までです", { n: MAX_PHOTOS }), "error");
      const add = photos.slice(0, room).map((media, k) => ({ media, text: items.length === 0 && k === 0 ? text : "" }));
      if (add.length === 0) return;
      setItems([...items, ...add]);
      setCur(items.length);
      // 紹介と写真は一緒にしない（写真を選んだら、紹介はやめる）
      setQuote(undefined);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  const removeCurrent = () => {
    const next = items.filter((_, k) => k !== at);
    if (next.length === 0) setText(current?.text ?? "");
    setItems(next);
    setCur(Math.max(0, at - 1));
  };

  const recipients = audience === "close" ? (closeFriends ?? []) : audience === "chosen" ? chosen : [];

  const post = async () => {
    if (!me || busy) return;
    if (items.length === 0 && !text.trim() && !quote) {
      toast(t("写真を選ぶか、ひとこと書いてください"), "error");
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
    const entries: { media?: PickedMedia; text: string }[] = items.length > 0 ? items : [{ text }];
    // 秘密鍵（nsec1…）が入っていたら上げずに、わけを出す（Amethyst・細かい動き（書く））
    if (stopIfSecret(...entries.map((e) => e.text))) return;
    const opt: StoryOptions = { bg, size, hours, quote: quote ? { id: quote, author: quoted?.pubkey } : undefined };
    let posted = 0;
    // 封をして届けるとき、どれか 1 枚でも届かなかった人（写真ごとに届かなかった人がちがうことがある）
    const missed = new Set<string>();
    try {
      for (const [k, entry] of entries.entries()) {
        const step = entries.length > 1 ? t("（{k} / {n}）", { k: k + 1, n: entries.length }) : "";
        let media: StoryMedia | undefined;
        if (entry.media) {
          setBusy(t("写真を置いています…") + step);
          if (audience !== "public") {
            // 封をして届けるものは、写真も暗号化して置く（鍵は封筒の中でだけ渡る）
            const f = await uploadEncrypted(entry.media, mediaServer);
            media = { url: f.url, mime: f.mime, sha256: f.hash, width: entry.media.width, height: entry.media.height, key: f.key, nonce: f.nonce };
          } else {
            const up = await uploadMedia(entry.media, mediaServer);
            media = { url: up.url, mime: up.mime, sha256: up.sha256, width: up.width, height: up.height };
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
      // それまでの写真で届かなかった人がいたら、それも知らせる（やり直しの対象から外れるため）
      if (missed.size > 0) toast(t("{ok} 人に届きました。{ng} 人には届きませんでした", { ok: recipients.length - missed.size, ng: missed.size }), "error");
      // 上がったものは外して、残りだけをやり直せるように
      if (posted > 0 && items.length > 0) {
        setItems(items.slice(posted));
        setCur(0);
      }
    } finally {
      setBusy(null);
    }
  };

  // 見本（見る画面と同じ形）
  const preview: Story = {
    id: "preview",
    pubkey: me ?? "",
    createdAt: 0,
    expires: 0,
    text: caption,
    bg,
    size,
    quote,
    image: current ? { url: current.media.uri, mime: current.media.mime } : undefined,
  };
  const empty = !current && !caption.trim() && !quote;
  const textOnly = !current;

  return (
    <ScreenFrame>
      <Window
        title={t("Kemuri を上げる")}
        onClose={goBack}
        right={
          <Pressable accessibilityRole="link" accessibilityLabel={t("Kemuri の記録")} hitSlop={8} onPress={() => router.push("/story-archive")} className="h-[36px] w-[36px] items-center justify-center rounded-full">
            <Icon name="clock" size={20} tone="fg" />
          </Pressable>
        }
      >
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16, width: "100%", maxWidth: 560, alignSelf: "center" }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <View className="items-center gap-[10px]">
            <View accessibilityLabel={t("Kemuri の見本")} className="overflow-hidden rounded-[22px] bg-black" style={{ height: previewH, aspectRatio: 9 / 16, maxWidth: "100%" }}>
              <StoryBody story={preview} />
              {empty ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("写真を選ぶ")}
                  onPress={() => void pick()}
                  className="absolute inset-0 items-center justify-center gap-[8px] px-[24px]"
                >
                  <View className="h-[56px] w-[56px] items-center justify-center rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.25)" }}>
                    <Icon name="image-plus" size={26} color="#fff" />
                  </View>
                  <Txt maxFontSizeMultiplier={1} className="text-center text-[13px] font-bold" style={{ color: "#fff" }}>
                    {t("写真を選ぶ")}
                  </Txt>
                  <Txt maxFontSizeMultiplier={1} className="text-center text-[11.5px] leading-[17px]" style={{ color: "rgba(255,255,255,0.85)" }}>
                    {t("文字だけの Kemuri にするときは、下にひとことを書きます")}
                  </Txt>
                </Pressable>
              ) : null}
              {current ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("この写真を外す")}
                  hitSlop={6}
                  onPress={removeCurrent}
                  className="absolute right-[10px] top-[10px] h-[32px] w-[32px] items-center justify-center rounded-full"
                  style={{ backgroundColor: "rgba(0,0,0,0.5)" }}
                >
                  <Icon name="close" size={16} color="#fff" />
                </Pressable>
              ) : null}
              <View className="absolute bottom-[10px] left-[10px] rounded-full px-[10px] py-[4px]" style={{ backgroundColor: "rgba(0,0,0,0.45)" }} pointerEvents="none">
                <Txt maxFontSizeMultiplier={1} className="text-[11px] font-bold" style={{ color: "#fff" }}>
                  {t("{h} 時間で消える", { h: hours })}
                </Txt>
              </View>
            </View>
            {items.length > 0 ? (
              <ScrollView scrollsToTop={false} horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, maxWidth: "100%" }} contentContainerStyle={{ gap: 8, paddingHorizontal: 2 }}>
                {items.map((it, k) => (
                  <Pressable
                    key={`${it.media.uri}-${k}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: k === at }}
                    accessibilityLabel={t("写真 {n}", { n: k + 1 })}
                    onPress={() => setCur(k)}
                    className="overflow-hidden rounded-[12px]"
                    style={{ width: 48, height: 64, borderWidth: 2.5, borderColor: k === at ? colors.accent : "transparent" }}
                  >
                    <Image source={{ uri: it.media.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                  </Pressable>
                ))}
                {items.length < MAX_PHOTOS ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t("写真を足す")}
                    onPress={() => void pick()}
                    className="items-center justify-center rounded-[12px] border-accent/50 bg-soft"
                    style={{ width: 48, height: 64, borderWidth: 2, borderStyle: "dashed" }}
                  >
                    <Icon name="plus" size={18} tone="accent" />
                  </Pressable>
                ) : null}
              </ScrollView>
            ) : null}
            {quote ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("投稿の紹介をやめる")} onPress={() => setQuote(undefined)} className="flex-row items-center gap-[6px] rounded-full bg-chip px-[12px] py-[6px]">
                <Icon name="close" size={13} tone="sub" />
                <Txt tone="sub" className="text-[12px] font-bold">
                  {t("投稿の紹介をやめる")}
                </Txt>
              </Pressable>
            ) : null}
            {/* ひとこと・紹介を先に用意した人にも、写真を選ぶ入り口を残す（見本の上の大きな入り口は、何もないときだけ） */}
            {!empty && items.length === 0 ? (
              <Button size="sm" variant="accent" icon="image-plus" label={t("写真を選ぶ")} onPress={() => void pick()} style={{ alignSelf: "center" }} />
            ) : null}
          </View>

          <TextField
            value={caption}
            onChangeText={setCaption}
            placeholder={current ? (items.length > 1 ? t("写真 {n} のひとこと", { n: at + 1 }) : t("写真にひとこと")) : quote ? t("紹介のひとこと") : t("ひとこと")}
            maxLength={TEXT_MAX}
            multiline
            accessibilityLabel={t("Kemuri のひとこと")}
            className="min-h-[64px]"
          />

          <Section title={t("見せる人")}>
            <View className="gap-[8px]">
              <AudienceOption icon="globe" label={t("みんな")} hint={t("だれでも見られます（フォローの人の Kemuri の列に出ます）")} on={audience === "public"} onPress={() => setAudience("public")} />
              <AudienceOption
                icon="heart"
                label={closeFriends === null ? t("親しい友達だけ（読み込み中）") : t("親しい友達だけ（{n} 人）", { n: closeFriends.length })}
                hint={closeFriends !== null && closeFriends.length === 0 ? t("まだいません。押して選びます") : t("いつもの親しい友達に。輪が緑になります")}
                on={audience === "close"}
                onPress={() => {
                  // 0 人のまま選ばせて、上げる段でエラーにしない（読み込み中の null は 0 人と扱わない）
                  if (closeFriends !== null && closeFriends.length === 0) {
                    // 選んで戻ってきたときも「親しい友達だけ」のままにする（だまって「みんな」で上げない）
                    setAudience("close");
                    toast(t("先に親しい友達を選びます"));
                    router.push("/close-friends");
                    return;
                  }
                  setAudience("close");
                }}
              />
              <AudienceOption
                icon="user-plus"
                label={t("選んだ人だけ（{n} 人）", { n: chosen.length })}
                hint={chosen.length > 0 ? t("この Kemuri だけ、選んだ人に見せます") : t("この Kemuri だけ見せる人を選びます")}
                on={audience === "chosen"}
                onPress={() => {
                  // まだだれも選んでいないときは、選び終えてから「選んだ人だけ」にする（取り消したら前のまま）
                  if (chosen.length === 0) {
                    prevAudience.current = audience === "chosen" ? "public" : audience;
                    setPicking(true);
                    return;
                  }
                  setAudience("chosen");
                }}
              />
            </View>
            <View className="flex-row flex-wrap gap-x-[16px]">
              <Pressable accessibilityRole="link" accessibilityLabel={t("親しい友達を選ぶ")} hitSlop={8} onPress={() => router.push("/close-friends")} className="min-h-[32px] justify-center">
                <Txt tone="accent" className="text-[12.5px] font-bold">
                  {t("親しい友達を選ぶ →")}
                </Txt>
              </Pressable>
              {audience === "chosen" ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t("見せる人を選び直す")} hitSlop={8} onPress={() => setPicking(true)} className="min-h-[32px] justify-center">
                  <Txt tone="accent" className="text-[12.5px] font-bold">
                    {t("見せる人を選び直す →")}
                  </Txt>
                </Pressable>
              ) : null}
            </View>
            {audience !== "public" ? (
              <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                {t("1 人ずつ封をして（NIP-59）届けるので、リレーにも、ほかの人にも、だれに見せたかはわかりません。写真も暗号化して置きます。署名アプリでは人数分の確認が出ることがあります")}
              </Txt>
            ) : null}
          </Section>

          {textOnly ? (
            <Section title={t("地の色・文字")}>
              <View className="flex-row flex-wrap gap-[10px]">
                {STORY_BGS.map((b) => {
                  const paint = b.colors.length > 0 ? b.colors : [colors.accent, colors.deep];
                  return (
                    <Pressable
                      key={b.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: bg === b.id }}
                      accessibilityLabel={t("地の色：{name}", { name: t(b.label) })}
                      onPress={() => setBg(b.id)}
                      className="h-[36px] w-[36px] items-center justify-center rounded-full"
                      style={{ borderWidth: 2.5, borderColor: bg === b.id ? colors.fg : "transparent", padding: 2 }}
                    >
                      <View className="h-full w-full overflow-hidden rounded-full" style={{ flexDirection: "row" }}>
                        <View style={{ flex: 1, backgroundColor: paint[0] }} />
                        <View style={{ flex: 1, backgroundColor: paint[paint.length - 1] }} />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <View className="flex-row gap-[8px]">
                {STORY_TEXT_SIZES.map((s) => (
                  <Chip key={s.id} label={t(s.label)} a11y={t("文字の大きさ：{name}", { name: t(s.label) })} on={size === s.id} onPress={() => setSize(s.id)} />
                ))}
              </View>
            </Section>
          ) : null}

          <Section title={t("消えるまで")}>
            <View className="flex-row gap-[8px]">
              {STORY_HOURS.map((h) => (
                <Chip key={h} label={t("{h} 時間", { h })} a11y={t("{h} 時間で消える", { h })} on={hours === h} onPress={() => setHours(h)} />
              ))}
            </View>
          </Section>

          <Txt tone="sub" className="text-center text-[12px]">
            {t("見せる人：{who} ・ {h} 時間で消える", {
              who: audience === "public" ? t("みんな") : audience === "close" ? t("親しい友達 {n} 人", { n: closeFriends?.length ?? 0 }) : t("選んだ {n} 人", { n: chosen.length }),
              h: hours,
            })}
          </Txt>
          <Button
            variant="primary"
            icon="flame"
            label={busy ?? (items.length > 1 ? t("Kemuri を {n} つ上げる", { n: items.length }) : t("Kemuri を上げる"))}
            disabled={!!busy}
            onPress={() => void post()}
          />
        </ScrollView>
      </Window>
      <PeoplePicker
        visible={picking}
        initial={chosen}
        onClose={() => {
          setPicking(false);
          // だれも選ばずに取り消したら、選ぶ前の見せる人に戻す（だまって「みんな」にしない）
          if (chosen.length === 0 && audience === "chosen") setAudience(prevAudience.current);
        }}
        onDone={(people) => {
          setChosen(people);
          if (people.length > 0) setAudience("chosen");
          else if (audience === "chosen") setAudience(prevAudience.current);
          setPicking(false);
        }}
      />
    </ScreenFrame>
  );
}
