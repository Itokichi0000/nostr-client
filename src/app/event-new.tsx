// イベントの予定（NIP-52）を作る・書き直す。勉強会・集まり・オフ会など。
// 名前・説明・場所・日付だけ／時刻つき（日本時間）・始まりと終わり・画像・ハッシュタグ。?naddr= で開くと、その予定を書き直す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { JstPicker, jstDayLabel, jstTimeLabel } from "@/components/calendar/JstPicker";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { scrollKeyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { publishNote } from "@/nostr/actions";
import { naddrOf, useAddressable } from "@/nostr/addressable";
import { splitHashtags } from "@/nostr/articles";
import { DATE_EVENT, parseCalendar, TIME_EVENT } from "@/nostr/calendar";
import { addDays, cancelCalendar, fromJst, MAX_EVENT_TEXT, MAX_EVENT_TITLE, parseDayString, publishCalendar, toJst, type JstTime } from "@/nostr/calendarEdit";
import { t } from "@/i18n";

const KINDS = [DATE_EVENT, TIME_EVENT];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="gap-[6px]">
      <Txt tone="sub" className="text-[12px] font-bold">
        {label}
      </Txt>
      {children}
    </View>
  );
}

/** はじめの始まり：明日の 19 時（日本時間） */
function defaultStart(): JstTime {
  return { ...addDays(toJst(Math.floor(Date.now() / 1000)), 1), h: 19, min: 0 };
}

type Form = {
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  start: JstTime;
  hasEnd: boolean;
  end: JstTime;
  image: string;
  tags: string;
};

function initial(): Form {
  const start = defaultStart();
  return { title: "", description: "", location: "", allDay: false, start, hasEnd: true, end: toJst(fromJst(start) + 2 * 3600), image: "", tags: "" };
}

/** 書き直す予定から、欄の中身を作る */
function fromEvent(e: NDKEvent): Form | null {
  const info = parseCalendar(e);
  if (!info) return null;
  const allDay = e.kind === DATE_EVENT;
  const start = allDay ? parseDayString(e.tagValue("start")) : toJst(info.start);
  if (!start) return null;
  let end: JstTime | null = null;
  if (allDay) {
    const after = parseDayString(e.tagValue("end"));
    end = after ? addDays(after, -1) : null;
  } else if (info.end) end = toJst(info.end);
  return {
    title: info.title,
    description: e.content,
    location: info.location ?? "",
    allDay,
    start,
    hasEnd: !!end,
    end: end ?? (allDay ? start : toJst(info.start + 2 * 3600)),
    image: info.image ?? "",
    tags: e.tags
      .filter((t) => t[0] === "t" && t[1])
      .map((t) => `#${t[1]}`)
      .join(" "),
  };
}

export default function EventNewScreen() {
  const { naddr } = useLocalSearchParams<{ naddr?: string }>();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const server = usePrefs((s) => s.mediaServer);
  const existing = useAddressable(typeof naddr === "string" && naddr ? naddr : undefined, KINDS);
  const base = existing && existing.pubkey === me ? existing : null;
  const [form, setForm] = useState<Form>(initial);
  const [announce, setAnnounce] = useState(true);
  const [busy, setBusy] = useState<"send" | "image" | null>(null);
  const [touched, setTouched] = useState(false);
  const [filledFrom, setFilledFrom] = useState<string | null>(null);

  // 書き直す予定を読み込んだら、欄を埋める（読み込む前に打ち始めたものは消さない）
  if (base && filledFrom !== base.id) {
    setFilledFrom(base.id);
    const f = touched ? null : fromEvent(base);
    if (f) setForm(f);
  }

  const update = (patch: Partial<Form>) => {
    setTouched(true);
    setForm((f) => ({ ...f, ...patch }));
  };

  const setStart = (start: JstTime) => {
    setTouched(true);
    setForm((f) => {
      // 始まりを動かしたら、終わりも同じだけ動かす（長さを保つ）
      const length = fromJst(f.end) - fromJst(f.start);
      return { ...f, start, end: toJst(fromJst(start) + Math.max(0, length)) };
    });
  };

  const pickImage = async () => {
    if (!canSign) return explainReadonly();
    try {
      const picked = await pickMedia();
      if (!picked[0]) return;
      setBusy("image");
      const up = await uploadMedia(picked[0], server);
      update({ image: up.url });
      feedback.tap();
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    if (!canSign) return explainReadonly();
    if (busy) return;
    setBusy("send");
    feedback.press();
    try {
      const ev = await publishCalendar(
        {
          title: form.title,
          description: form.description,
          location: form.location,
          allDay: form.allDay,
          start: form.start,
          end: form.hasEnd ? form.end : null,
          image: form.image || undefined,
          hashtags: splitHashtags(form.tags),
        },
        base,
      );
      feedback.sent();
      if (!base && announce) {
        const info = parseCalendar(ev);
        const when = form.allDay ? jstDayLabel(form.start) : `${jstDayLabel(form.start)} ${jstTimeLabel(form.start)}`;
        await publishNote(t("📅 予定を作りました：{title}（{when}）", { title: info?.title ?? form.title, when }) + `\nnostr:${naddrOf(ev)}`, undefined, [["a", `${ev.kind}:${ev.pubkey}:${ev.tagValue("d")}`]]).catch(() =>
          toast(t("予定は出しましたが、タイムラインへのお知らせは送れませんでした"), "error"),
        );
      }
      toast(base ? t("予定を書き直しました") : t("予定を出しました"));
      router.replace(`/event/${naddrOf(ev)}`);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
      setBusy(null);
    }
  };

  const cancel = () => {
    if (!base) return;
    Alert.alert(t("この予定を取り消しますか？"), t("参加の返事をした人の一覧からも消えます。リレーによっては消えないこともあります"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("取り消す"),
        style: "destructive",
        onPress: () => {
          cancelCalendar(base)
            .then(() => {
              toast(t("予定を取り消しました"));
              router.replace("/events");
            })
            .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), "error"));
        },
      },
    ]);
  };

  const waiting = !!naddr && existing === undefined;
  const notMine = !!naddr && !!existing && existing.pubkey !== me;

  return (
    <ScreenFrame>
      <Stack.Screen options={{ gestureEnabled: busy !== "send" }} />
      <KeyboardAvoidingView className="flex-1" behavior={scrollKeyboardAvoidBehavior}>
        <Window title={base ? t("予定を書き直す") : t("予定を作る")} status={t("イベントの予定（NIP-52）")} onClose={goBack}>
          {waiting ? (
            <Txt tone="sub" className="p-[16px] text-[13px]">
              {t("読み込み中…")}
            </Txt>
          ) : notMine || (naddr && existing === null) ? (
            <Txt tone="sub" className="p-[16px] text-[13px]">
              {notMine ? t("自分の予定だけ書き直せます") : t("予定が見つかりませんでした")}
            </Txt>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 60 }}>
              <Field label={t("名前")}>
                <TextField value={form.title} onChangeText={(title) => update({ title })} placeholder={t("例：Bitcoin 勉強会")} accessibilityLabel={t("予定の名前")} maxLength={MAX_EVENT_TITLE} />
              </Field>
              <Field label={t("日時（日本時間）")}>
                <View className="flex-row gap-[6px]">
                  {[
                    { allDay: false, label: t("時刻を決める") },
                    { allDay: true, label: t("日付だけ") },
                  ].map((o) => {
                    const on = form.allDay === o.allDay;
                    return (
                      <Pressable
                        key={o.label}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                        aria-checked={on}
                        accessibilityLabel={o.label}
                        onPress={() => {
                          feedback.tap();
                          update({ allDay: o.allDay, end: o.allDay ? form.start : toJst(fromJst({ ...form.start }) + 2 * 3600) });
                        }}
                        className={`rounded-full px-[12px] py-[6px] ${on ? "bg-accent" : "bg-chip"}`}
                      >
                        <Txt tone={on ? "panel" : "fg"} className="text-[12.5px] font-bold">
                          {o.label}
                        </Txt>
                      </Pressable>
                    );
                  })}
                </View>
                <Txt tone="sub" className="pt-[2px] text-[12px] font-bold">
                  {t("始まり")}
                </Txt>
                <JstPicker name={t("始まり")} value={form.start} onChange={setStart} withTime={!form.allDay} />
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: form.hasEnd }}
                  aria-checked={form.hasEnd}
                  accessibilityLabel={form.allDay ? t("何日か続く") : t("終わりの時刻を決める")}
                  onPress={() => update({ hasEnd: !form.hasEnd })}
                  className="flex-row items-center gap-[8px] pt-[4px]"
                >
                  <Icon name={form.hasEnd ? "check" : "plus"} size={15} tone={form.hasEnd ? "accent" : "sub"} />
                  <Txt className="text-[13px]">{form.allDay ? t("何日か続く（最後の日を選ぶ）") : t("終わりの時刻を決める")}</Txt>
                </Pressable>
                {form.hasEnd ? <JstPicker name={t("終わり")} value={form.end} onChange={(end) => update({ end })} withTime={!form.allDay} /> : null}
              </Field>
              <Field label={t("場所（なくてもよい）")}>
                <TextField value={form.location} onChangeText={(location) => update({ location })} placeholder={t("例：駅前のカフェ・オンライン（URL）")} accessibilityLabel={t("予定の場所")} maxLength={160} />
              </Field>
              <Field label={t("説明（なくてもよい）")}>
                <TextField
                  value={form.description}
                  onChangeText={(description) => update({ description })}
                  placeholder={t("どんな集まりか・持ち物・参加のしかた")}
                  accessibilityLabel={t("予定の説明")}
                  multiline
                  maxLength={MAX_EVENT_TEXT}
                />
              </Field>
              <Field label={t("画像（なくてもよい）")}>
                {form.image ? (
                  <View className="overflow-hidden rounded-[14px] border border-line">
                    <Image source={{ uri: form.image }} style={{ width: "100%", aspectRatio: 2 }} contentFit="cover" />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t("予定の画像を外す")}
                      onPress={() => update({ image: "" })}
                      className="absolute right-[8px] top-[8px] h-[30px] w-[30px] items-center justify-center rounded-full bg-panel"
                    >
                      <Icon name="close" size={15} tone="fg" />
                    </Pressable>
                  </View>
                ) : (
                  <View className="flex-row">
                    <Button size="sm" icon="image-plus" label={busy === "image" ? t("置いています…") : t("画像を選ぶ")} disabled={busy === "image"} onPress={() => void pickImage()} />
                  </View>
                )}
              </Field>
              <Field label={t("ハッシュタグ（なくてもよい）")}>
                <TextField value={form.tags} onChangeText={(tags) => update({ tags })} placeholder={t("#勉強会 #bitcoin")} accessibilityLabel={t("予定のハッシュタグ")} maxLength={300} />
              </Field>
              {base ? null : (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: announce }}
                  aria-checked={announce}
                  accessibilityLabel={t("タイムラインにも投稿で知らせる")}
                  onPress={() => setAnnounce((a) => !a)}
                  className="flex-row items-center gap-[10px] rounded-[16px] border border-line bg-panel px-[12px] py-[10px]"
                >
                  <Icon name={announce ? "check" : "plus"} size={16} tone={announce ? "accent" : "sub"} />
                  <Txt className="flex-1 text-[13px]">{t("タイムラインにも投稿で知らせる（予定のカードが付きます）")}</Txt>
                </Pressable>
              )}
              <Button label={busy === "send" ? t("出しています…") : base ? t("書き直して出す") : t("予定を出す")} icon="calendar" variant="primary" size="lg" disabled={!!busy} onPress={() => void send()} />
              <Txt tone="sub" className="text-[11.5px] leading-[17px]">
                {t("予定はみんなに見える形で出ます。参加・未定・不参加の返事は、だれでも見られます")}
              </Txt>
              {base ? (
                <View className="flex-row">
                  <Button size="sm" icon="trash" label={t("この予定を取り消す")} onPress={cancel} />
                </View>
              ) : null}
            </ScrollView>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
