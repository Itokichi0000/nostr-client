// 投稿のリレーと中身：どのリレーから受け取ったか・いまのリレーにあるか・中身（JSON）。
// 「ほかのリレーにも送る」もここから。Amethyst の「イベントを調べる」にあたるもの
import { NDKRelaySet, NDKSubscriptionCacheUsage, normalizeRelayUrl, type NDKEvent, type NDKSubscription } from "@nostr-dev-kit/ndk";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { rebroadcastTargets, rebroadcastWithToast } from "@/components/note/eventTools";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Note } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { useNote } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { verified } from "@/nostr/sigQueue";
import { t } from "@/i18n";

type Tab = "relays" | "json";
/** いまのリレーにあるか（yes：ある、no：ない、none：返事がない） */
type Found = "checking" | "yes" | "no" | "none";

/** 1 つのリレーの返事を待つ上限 */
const CHECK_MS = 6000;
/** 聞くリレーの数の上限（多すぎると一度にたくさんつなぐことになる） */
const MAX_CHECK = 12;

const norm = (u: string) => {
  try {
    return normalizeRelayUrl(u);
  } catch {
    return u;
  }
};
const short = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

/** そのリレーにこの id のイベントがあるか、1 つずつ聞く */
function checkOn(url: string, id: string): Promise<Found> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sub: NDKSubscription | null = null;
    sub = ndk.subscribe(
      { ids: [id], limit: 1 },
      {
        relaySet: NDKRelaySet.fromRelayUrls([url], ndk),
        closeOnEose: true,
        cacheUsage: NDKSubscriptionCacheUsage.ONLY_RELAY,
        groupable: false,
        dontSaveToCache: true,
        onEvent: () => finish("yes"),
        onEose: () => finish("no"),
      },
    );
    function finish(r: Found) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      sub?.stop();
      resolve(r);
    }
    if (done) sub.stop();
    else timer = setTimeout(() => finish("none"), CHECK_MS);
  });
}

/** NDK がこのイベントを受け取ったリレー（5 分ほどおぼえている） */
function seenOn(event: NDKEvent): string[] {
  const urls = event.onRelays.map((r) => norm(r.url));
  if (event.relay) urls.push(norm(event.relay.url));
  return [...new Set(urls)];
}

// 出すときに t(FOUND_TEXT[f]) で訳す
// i18n-ignore
const FOUND_TEXT: Record<Found, string> = { checking: "確かめています…", yes: "ある", no: "ない", none: "返事なし" };

function RelaysTab({ event }: { event: NDKEvent }) {
  const seen = useMemo(() => seenOn(event), [event]);
  const targets = useMemo(() => [...new Set([...seen, ...rebroadcastTargets()])].slice(0, MAX_CHECK), [seen]);
  // 答えは「何回目に聞いたか:リレー」ごと（まだ答えのないものは確かめ中）
  const [answers, setAnswers] = useState<Record<string, Found>>({});
  const [round, setRound] = useState(0);
  const found = useMemo(() => Object.fromEntries(targets.map((u) => [u, answers[`${round}:${u}`] ?? ("checking" as Found)])), [answers, round, targets]);

  // 開いたとき（と「もう一度聞く」）に、1 つずつ聞く
  useEffect(() => {
    let alive = true;
    for (const url of targets) {
      void checkOn(url, event.id).then((r) => {
        if (alive) setAnswers((a) => ({ ...a, [`${round}:${url}`]: r }));
      });
    }
    return () => {
      alive = false;
    };
  }, [targets, event.id, round]);

  const yes = targets.filter((u) => found[u] === "yes").length;
  return (
    <View className="gap-[10px]">
      <Txt className="text-[14px] font-bold">{t("受け取ったリレー")}</Txt>
      {seen.length > 0 ? (
        seen.map((url) => (
          <View key={`seen:${url}`} accessible accessibilityLabel={t("受け取ったリレー：{relay}", { relay: short(url) })} className="flex-row items-center gap-[8px]">
            <Icon name="check" size={14} tone="accent" />
            <Txt className="flex-1 text-[13.5px]" numberOfLines={1}>
              {short(url)}
            </Txt>
          </View>
        ))
      ) : (
        <Note>{t("この画面を開く前に読んだもの（端末に残っていたもの）なので、受け取ったリレーはわかりません。下で、いまのリレーに聞いています。")}</Note>
      )}
      <View className="flex-row items-center gap-[8px] pt-[6px]">
        <Txt className="flex-1 text-[14px] font-bold">{t("いまのリレーにあるか")}</Txt>
        <Txt tone="sub" className="text-[12px]">
          {`${yes} / ${targets.length}`}
        </Txt>
      </View>
      {targets.map((url) => {
        const f = found[url] ?? "checking";
        return (
          <View key={url} accessible accessibilityLabel={t("{relay}：{state}", { relay: short(url), state: t(FOUND_TEXT[f]) })} className="flex-row items-center gap-[8px]">
            <View className={`h-[8px] w-[8px] rounded-full ${f === "yes" ? "bg-accent" : f === "no" ? "bg-sub" : "border border-sub"}`} />
            <Txt className="flex-1 text-[13.5px]" numberOfLines={1}>
              {short(url)}
            </Txt>
            <Txt tone={f === "yes" ? "accent" : "sub"} className="text-[12px] font-bold">
              {t(FOUND_TEXT[f])}
            </Txt>
          </View>
        );
      })}
      <View className="flex-row flex-wrap gap-[6px] pt-[4px]">
        <Button size="sm" icon="repost" label={t("もう一度聞く")} onPress={() => setRound((n) => n + 1)} />
        <Button size="sm" icon="send" variant="accent" label={t("ほかのリレーにも送る")} onPress={() => rebroadcastWithToast(event)} />
      </View>
      <Note>{t("「ない」のリレーにも届けたいときは「ほかのリレーにも送る」を押すと、自分の使うリレーにそのまま送ります（署名し直しません）。")}</Note>
    </View>
  );
}

function JsonTab({ event }: { event: NDKEvent }) {
  const json = useMemo(() => JSON.stringify(event.rawEvent(), null, 2), [event]);
  const [genuine, setGenuine] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void verified(event).then((ok) => alive && setGenuine(ok));
    return () => {
      alive = false;
    };
  }, [event]);
  const mono = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, monospace" });
  return (
    <View className="gap-[10px]">
      <View className={`flex-row items-center gap-[8px] rounded-[12px] px-[12px] py-[8px] ${genuine === false ? "bg-hot/10" : "bg-soft"}`}>
        <Icon name={genuine === false ? "close" : "shield"} size={15} tone={genuine === false ? "hot" : "accent"} />
        <Txt tone={genuine === false ? "hot" : "fg"} className="flex-1 text-[12.5px]">
          {genuine === null ? t("署名を確かめています…") : genuine ? t("署名を確かめました（書いた本人のものです）") : t("署名が合いません（偽物かもしれません）")}
        </Txt>
      </View>
      <View className="flex-row flex-wrap gap-[6px]">
        <Button
          size="sm"
          icon="copy"
          label={t("JSON をコピー")}
          onPress={() => {
            feedback.tap();
            void Clipboard.setStringAsync(json).then(() => toast(t("JSON をコピーしました")));
          }}
        />
        <Button
          size="sm"
          icon="at"
          label={t("nostr: 参照をコピー")}
          onPress={() => void Clipboard.setStringAsync(`nostr:${event.encode()}`).then(() => toast(t("コピーしました")))}
        />
      </View>
      <View className="rounded-[12px] border border-line bg-chip px-[10px] py-[8px]">
        <Txt selectable accessibilityLabel={t("イベントの中身（JSON）")} className="text-[11.5px] leading-[17px]" style={{ fontFamily: mono }}>
          {json}
        </Txt>
      </View>
    </View>
  );
}

export default function InspectScreen() {
  const params = useLocalSearchParams<{ id: string; tab?: Tab }>();
  const id = /^[0-9a-f]{64}$/.test(params.id ?? "") ? params.id! : "";
  const [tab, setTab] = useState<Tab>(params.tab === "json" ? "json" : "relays");
  const event = useNote(id || null);

  const tabs: { id: Tab; label: string }[] = [
    { id: "relays", label: t("リレー") },
    { id: "json", label: t("中身（JSON）") },
  ];
  return (
    <ScreenFrame>
      <Window title={t("リレーと中身")} onClose={goBack}>
        <View className="flex-row border-b border-line">
          {tabs.map((t) => {
            const selected = tab === t.id;
            return (
              <Pressable
                key={t.id}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                aria-selected={selected}
                accessibilityLabel={t.label}
                onPress={() => {
                  feedback.tap();
                  setTab(t.id);
                  router.setParams({ tab: t.id });
                }}
                className={`h-[42px] flex-1 items-center justify-center border-b-2 ${selected ? "border-accent" : "border-transparent"}`}
              >
                <Txt tone={selected ? "accent" : "sub"} className="text-[13.5px] font-bold">
                  {t.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <ScrollView className="bg-page" contentContainerStyle={{ padding: 14, paddingBottom: 28 }}>
          {!id || event === null ? (
            <Note>{t("この投稿が見つかりませんでした。")}</Note>
          ) : event === undefined ? (
            <Loading />
          ) : tab === "relays" ? (
            <RelaysTab event={event} />
          ) : (
            <JsonTab event={event} />
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
