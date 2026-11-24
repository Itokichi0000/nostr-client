// 遊び機能「ラジオモード」（radioMode・初期オフ・Web だけ）：ホームの「フォロー」のタイムラインの投稿を、ブラウザの読み上げ
// （speechSynthesis）で新しい順に読む。再生・止める・次。「〇〇さん。本文」の形で読み、URL・nostr: の参照・絵文字の名前は読まない
// （lib/play/scene2Math.ts の radioText）。
// - 読むのは、ホームがもう読み込んだ投稿（home/homeDigest.ts）だけ。新しく購読しない。署名を確かめたもの・ミュートと消した投稿を除いたもの
// - 再生を始めたときの並びで読む（読んでいるあいだに新着が来ても、順番がずれない）
// - 画面を離れたら止める
// iPhone・Android は読み上げのネイティブの部品（expo-speech）が要るので、今回は出さない（features.ts の platforms）
import { playSettingsParams } from "@/lib/play/features";
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { useHomeDigest } from "@/components/home/homeDigest";
import { NoteRow } from "@/components/note/NoteRow";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { detectLang } from "@/lib/langDetect";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { radioText } from "@/lib/play/scene2Math";
import { useDeleted } from "@/nostr/actions";
import { useMuteFilter } from "@/nostr/mute";
import { useVerifiedOnly } from "@/nostr/verifyShown";

/** 1 回の再生で読む数 */
const MAX_QUEUE = 40;

type Utterance = { text: string; lang: string; onend: (() => void) | null; onerror: (() => void) | null };
type Speech = { synth: { speak: (u: Utterance) => void; cancel: () => void }; Utterance: new (text: string) => Utterance };

function speech(): Speech | null {
  const g = globalThis as unknown as { speechSynthesis?: Speech["synth"]; SpeechSynthesisUtterance?: Speech["Utterance"] };
  return g.speechSynthesis && g.SpeechSynthesisUtterance ? { synth: g.speechSynthesis, Utterance: g.SpeechSynthesisUtterance } : null;
}

// 読み上げの進み（画面の外に持つ。読み終わり → 次、をくり返すため）
let token = 0;
let queueNow: NDKEvent[] = [];
let onIndex: ((i: number) => void) | null = null;

function speakAt(i: number) {
  const sp = speech();
  const e = queueNow[i];
  token += 1;
  const mine = token;
  sp?.synth.cancel();
  if (!sp || !e) {
    onIndex?.(-1);
    return;
  }
  onIndex?.(i);
  const name = displayName(useUserProfilesStore.getState().profiles.get(e.pubkey), e.pubkey);
  const u = new sp.Utterance(t("{name}さん。{text}", { name, text: radioText(e.content) }));
  // 本文の言葉で読む
  u.lang = detectLang(e.content, e.tags) === "en" ? "en-US" : "ja-JP";
  const next = () => {
    if (token === mine) speakAt(i + 1);
  };
  u.onend = next;
  u.onerror = next;
  sp.synth.speak(u);
}

function stopSpeech() {
  token += 1;
  speech()?.synth.cancel();
  onIndex?.(-1);
}

export default function RadioScreen() {
  const on = usePlay("radioMode");
  return (
    <ScreenFrame>
      <Window title={t("ラジオモード")} onClose={goBack}>
        {on ? (
          speech() ? (
            <Radio />
          ) : (
            <EmptyState title={t("このブラウザは読み上げに対応していません")} />
          )
        ) : (
          <EmptyState
            title={t("ラジオモードはオフになっています")}
            body={t("設定 →「遊び機能」でオンにすると、ここで聴けます（パソコン・ブラウザだけ）")}
            action={{ label: t("遊び機能の設定を開く"), icon: "gear", onPress: () => router.push({ pathname: "/settings", params: playSettingsParams("radioMode") }) }}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}

function Radio() {
  const digest = useHomeDigest((s) => s.events);
  const visible = useMuteFilter();
  const deleted = useDeleted((s) => s.ids);
  const checked = useVerifiedOnly(digest);
  const queue = useMemo(
    () =>
      checked
        .filter((e) => e.kind === 1 && !deleted[e.id] && visible(e) && radioText(e.content).length > 0)
        .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
        .slice(0, MAX_QUEUE),
    [checked, deleted, visible],
  );
  const [list, setList] = useState<NDKEvent[]>([]);
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    onIndex = setIndex;
    return () => {
      onIndex = null;
    };
  }, []);

  const stop = useCallback(() => stopSpeech(), []);
  const play = () => {
    queueNow = queue;
    setList(queue);
    speakAt(0);
  };

  // 画面を離れたら止める
  useFocusEffect(useCallback(() => () => stop(), [stop]));

  const playing = index >= 0;
  const current = playing ? list[index] : undefined;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 14, maxWidth: 640, width: "100%", alignSelf: "center" }}>
      <Txt tone="sub" className="text-[12.5px] leading-[19px]">
        {t("ホームの「フォロー」に読み込んだ投稿を、新しい順に読み上げます。URL とリンクは読みません。")}
      </Txt>
      <View className="flex-row flex-wrap gap-[8px]">
        {playing ? (
          <>
            <Button icon="stop" label={t("止める")} variant="primary" onPress={stop} />
            <Button icon="chevron-right" label={t("次")} onPress={() => speakAt(index + 1)} />
          </>
        ) : (
          <Button icon="play" label={t("再生")} variant="primary" disabled={queue.length === 0} onPress={play} />
        )}
      </View>
      {playing ? (
        <Txt testID="radio-position" className="text-[13px] font-bold">
          {t("{n} / {total} を読んでいます", { n: index + 1, total: list.length })}
        </Txt>
      ) : queue.length === 0 ? (
        <Txt tone="sub" className="text-[13px]">
          {t("読める投稿がまだありません。ホームの「フォロー」を開くと、ここで聴けます")}
        </Txt>
      ) : (
        <Txt tone="sub" className="text-[13px]">
          {t("{n} 件の投稿を読めます", { n: queue.length })}
        </Txt>
      )}
      {current ? (
        <View className="overflow-hidden rounded-[16px] border border-line bg-panel">
          <NoteRow event={current} />
        </View>
      ) : null}
    </ScrollView>
  );
}
