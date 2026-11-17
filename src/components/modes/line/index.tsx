// LINE モード（modeLine）：投稿を吹き出しで。自分の投稿は右、ほかの人は左（アイコンと名前）。時刻は吹き出しの横。
// 返信は、返信先が手元にあれば（署名を確かめたものだけ）吹き出しの上に小さく引用する。新しいものが下（下から始まる）。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo } from "react";
import { FlatList, Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { clockTime } from "@/lib/format";
import { useAccount } from "@/nostr/account";
import { useVerifiedOnly } from "@/nostr/verifyShown";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, replyParent, useModeNotes, useName } from "../modeFeed";
import { firstLine } from "../modesMath";

type Msg = { event: NDKEvent; mine: boolean; parent?: NDKEvent | null };

function Quote({ parent, mine }: { parent: NDKEvent | null; mine: boolean }) {
  const name = useName(parent?.pubkey ?? "0".repeat(64));
  return (
    <View testID="mode-line-quote" className={`mb-[2px] max-w-full rounded-[10px] border-l-[3px] border-accent px-[8px] py-[4px] ${mine ? "self-end" : "self-start"} bg-chip`}>
      <Txt tone="sub" numberOfLines={2} className="text-[11px] leading-[15px]">
        {parent ? t("{name}：{text}", { name, text: firstLine(modeText(parent), 60) }) : t("返信")}
      </Txt>
    </View>
  );
}

const Bubble = memo(function Bubble({ msg }: { msg: Msg }) {
  const name = useName(msg.event.pubkey);
  const time = clockTime(msg.event.created_at ?? 0);
  const body = (
    <Pressable
      testID={msg.mine ? "mode-line-mine" : "mode-line-bubble"}
      accessibilityRole="link"
      accessibilityLabel={t("{name}：{time}。押すと投稿へ", { name, time })}
      onPress={() => openThread(msg.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, minWidth: 0, maxWidth: "100%" })}
      className={`rounded-[18px] px-[12px] py-[8px] ${msg.mine ? "rounded-br-[4px] bg-accent" : "rounded-bl-[4px] border border-line bg-panel"}`}
    >
      <BodyText size="sm" tone={msg.mine ? "panel" : "fg"}>
        {modeText(msg.event)}
      </BodyText>
    </Pressable>
  );
  const stamp = (
    <Txt tone="sub" className="mb-[2px] text-[10px]">
      {time}
    </Txt>
  );
  if (msg.mine)
    return (
      <View className="items-end px-[12px] py-[4px]">
        {msg.parent !== undefined ? <Quote parent={msg.parent} mine /> : null}
        <View className="max-w-[80%] flex-row items-end gap-[6px]">
          {stamp}
          <View className="min-w-0 flex-shrink">{body}</View>
        </View>
      </View>
    );
  return (
    <View className="flex-row gap-[8px] px-[12px] py-[4px]">
      <Avatar pubkey={msg.event.pubkey} size={36} />
      <View className="min-w-0 max-w-[78%] flex-shrink gap-[2px]">
        <Txt tone="sub" numberOfLines={1} className="text-[11px]">
          {name}
        </Txt>
        {msg.parent !== undefined ? <Quote parent={msg.parent} mine={false} /> : null}
        <View className="flex-row items-end gap-[6px]">
          <View className="min-w-0 flex-shrink">{body}</View>
          {stamp}
        </View>
      </View>
    </View>
  );
});

function LineMode({ feed }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const me = useAccount((s) => s.pubkey);
  const { shown, more } = useModeNotes(feed, { step: 40 });
  // 返信先（手元の一覧にあるもの）。名前と本文を出すので、確かめたものだけ使う
  const parents = useMemo(() => {
    const byId = new Map(feed.events.map((e) => [e.id, e]));
    const out = new Map<string, NDKEvent>();
    for (const e of shown) {
      const p = replyParent(e);
      const ev = p ? byId.get(p) : undefined;
      if (ev) out.set(ev.id, ev);
    }
    return [...out.values()];
  }, [feed.events, shown]);
  const checkedParents = useVerifiedOnly(parents);
  const list = useMemo<Msg[]>(() => {
    const ok = new Map(checkedParents.map((e) => [e.id, e]));
    return shown.map((e) => {
      const p = replyParent(e);
      return { event: e, mine: !!me && e.pubkey === me, parent: p ? (ok.get(p) ?? null) : undefined };
    });
  }, [shown, checkedParents, me]);
  return (
    <FlatList
      testID="mode-line"
      inverted
      data={list}
      keyExtractor={(m) => m.event.id}
      renderItem={({ item }) => <Bubble msg={item} />}
      // 逆さの一覧では上の余白が下に出る（右下の投稿ボタンに、いちばん新しい吹き出しが隠れないように）
      contentContainerStyle={{ paddingTop: 96, paddingBottom: 8 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={feed.eose ? <EmptyState title={t("投稿がありません")} /> : <View className="p-[16px]"><Loading /></View>}
    />
  );
}

registerViewMode({ id: "line", label: "LINE モード", icon: "send", play: "modeLine", Component: LineMode }); // i18n-ignore
