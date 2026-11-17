// リレー小説・連歌（遊び機能 relayNovel。初期オフ）：返信のつながりのいちばん長い 1 本を、本のように 1 本の文として続けて読む。
// 分かれた返信は、下の「ほかの続き」に並べる（押すと、そこから読み直す）。入り口は投稿の「⋯」→「そのほか…」→「本のように読む」。
// 書き足すのは、いちばん下の「続きを書く」（本筋のいちばん最後の投稿への返信）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { router, useLocalSearchParams } from "expo-router";
import { Fragment } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { LiveOff, PersonLine } from "@/components/live/LiveParts";
import { useReplyChain } from "@/components/live/useReplyChain";
import { explainReadonly } from "@/components/note/noteMenu";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { readableRefs } from "@/lib/content";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { useCanSign } from "@/nostr/account";

/** 本文（nostr: の長い参照は短い印に） */
const passage = (e: NDKEvent) => readableRefs(e.content).trim();

function Passage({ event, n }: { event: NDKEvent; n: number }) {
  return (
    <View testID="novel-passage" className="gap-[6px]">
      <View className="flex-row items-center gap-[8px]">
        <Txt tone="accent" className="text-[12px] font-bold" round>
          {n === 0 ? t("はじまり") : t("{n} 番目の続き", { n })}
        </Txt>
        <View style={{ flexShrink: 1 }}>
          <PersonLine pubkey={event.pubkey} size={18} />
        </View>
      </View>
      <Pressable accessibilityRole="link" accessibilityHint={t("この投稿を開く")} onPress={() => router.push(`/thread/${event.id}`)}>
        <BodyText size="lg" className="leading-[30px]">
          {passage(event)}
        </BodyText>
      </Pressable>
    </View>
  );
}

export default function NovelScreen() {
  const on = usePlay("relayNovel");
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ScreenFrame>
      <Window title={t("リレー小説")} onClose={goBack}>
        {on ? <Novel param={id} /> : <LiveOff title={t("リレー小説・連歌")} />}
      </Window>
    </ScreenFrame>
  );
}

function Novel({ param }: { param: string | undefined }) {
  const canSign = useCanSign();
  const { main, branches, ready, missing } = useReplyChain(param);
  if (missing) return <EmptyState title={t("投稿が見つかりませんでした")} />;
  if (main.length === 0) return <Loading />;
  const last = main[main.length - 1];
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 22, maxWidth: 620, width: "100%", alignSelf: "center", paddingBottom: 48 }}>
      <Txt tone="sub" className="text-[12px]">
        {t("いちばん長く続く 1 本を、はじめから順に並べています（{n} 人で書いた {m} 段）", { n: new Set(main.map((e) => e.pubkey)).size, m: main.length })}
      </Txt>
      {main.map((e, i) => (
        <Fragment key={e.id}>
          {i > 0 ? <View accessibilityElementsHidden importantForAccessibility="no" className="h-px self-center bg-line" style={{ width: 48 }} /> : null}
          <Passage event={e} n={i} />
        </Fragment>
      ))}
      {!ready ? <Loading /> : null}
      <Button
        icon="pencil"
        label={t("続きを書く")}
        variant="primary"
        onPress={canSign ? () => router.push({ pathname: "/compose", params: { reply: last.id } }) : explainReadonly}
      />
      {branches.length > 0 ? (
        <View className="gap-[10px]" testID="novel-branches">
          <Txt className="text-[15px] font-bold" round>
            {t("ほかの続き")}
          </Txt>
          <Txt tone="sub" className="text-[12px]">
            {t("途中で分かれた続きです。押すと、そこから読みます")}
          </Txt>
          {branches.map((b) => (
            <Pressable
              key={b.event.id}
              accessibilityRole="link"
              onPress={() => router.push(`/novel/${b.event.id}`)}
              className="gap-[4px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]"
            >
              <View className="flex-row items-center gap-[8px]">
                <Txt tone="sub" className="text-[11.5px]">
                  {b.from === 0 ? t("はじまりから分かれた") : t("{n} 番目から分かれた", { n: b.from })}
                </Txt>
                <View style={{ flexShrink: 1 }}>
                  <PersonLine pubkey={b.event.pubkey} size={16} />
                </View>
              </View>
              <BodyText numberOfLines={3}>{passage(b.event)}</BodyText>
            </Pressable>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
