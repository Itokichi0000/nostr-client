// Discord モード（modeDiscord）：左にフォローしているタグ（NIP-51 kind 10015）の「チャンネル」、選んだチャンネルの投稿を会話の形で
// （同じ人が続けて書いたものは名前を 1 つにまとめる。新しいものが下）。先頭のチャンネルは「このフィード」（ホームで選んでいるフィード）。
// タグのチャンネルは、そのタグの投稿を useNoteFeed で読む（ホームの「タグ」と同じ読み方。開いているあいだだけ。出す分だけ確かめる）。
// スマホは左の列を引き出しに。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { NDKKind } from "@nostr-dev-kit/ndk";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { BodyText, Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { setPlayOpt, usePlayOpt } from "@/lib/play/opts";
import { useFollowedTags } from "@/nostr/lists";
import { useNoteFeed, type NoteFeed } from "@/nostr/useNoteFeed";
import { registerViewMode, type ViewModeProps } from "../registry";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { useLiveFeed } from "../modes2Feed";
import { channelName, discordHeads, hhmm, shortDate } from "../modes2Math";

/** 「このフィード」のチャンネルの id（タグと重ならない） */
const HOME = "";

type Msg = { event: NDKEvent; head: boolean };

const Message = memo(function Message({ msg }: { msg: Msg }) {
  const name = useName(msg.event.pubkey);
  const at = msg.event.created_at ?? 0;
  return (
    <Pressable
      testID={msg.head ? "mode-discord-msg" : "mode-discord-follow"}
      accessibilityRole="link"
      accessibilityLabel={t("{name}：{time}。押すと投稿へ", { name, time: hhmm(at) })}
      onPress={() => openThread(msg.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      className={`flex-row gap-[10px] px-[14px] ${msg.head ? "pt-[10px]" : "pt-[2px]"}`}
    >
      {msg.head ? <Avatar pubkey={msg.event.pubkey} size={36} /> : <View style={{ width: 36 }} />}
      <View className="min-w-0 flex-1 gap-[2px]">
        {msg.head ? (
          <View className="flex-row items-baseline gap-[8px]">
            <Txt round numberOfLines={1} className="flex-shrink text-[14px]">
              {name}
            </Txt>
            <Txt tone="sub" className="text-[11px]">
              {shortDate(at)}
            </Txt>
          </View>
        ) : null}
        <BodyText size="sm">{modeText(msg.event)}</BodyText>
      </View>
    </Pressable>
  );
});

function Channels({ tags, current, onPick }: { tags: string[]; current: string; onPick: (id: string) => void }) {
  const row = (id: string, label: string) => {
    const selected = id === current;
    return (
      <Pressable
        key={id || "home"}
        testID="mode-discord-channel"
        accessibilityRole="radio"
        accessibilityLabel={t("チャンネル：{name}", { name: label })}
        accessibilityState={{ checked: selected }}
        aria-checked={selected}
        onPress={() => onPick(id)}
        className={`flex-row items-center gap-[6px] rounded-[6px] px-[8px] py-[7px] ${selected ? "bg-soft" : ""}`}
      >
        <Icon name={id ? "hash" : "home"} size={15} tone={selected ? "accent" : "sub"} />
        <Txt numberOfLines={1} tone={selected ? "fg" : "sub"} className="flex-shrink text-[14px]">
          {label}
        </Txt>
      </Pressable>
    );
  };
  return (
    <ScrollView accessibilityRole="radiogroup" accessibilityLabel={t("チャンネル")} contentContainerStyle={{ padding: 8, gap: 2 }}>
      <Txt tone="sub" className="px-[8px] pb-[4px] text-[11px]">
        {t("テキストチャンネル")}
      </Txt>
      {row(HOME, t("このフィード"))}
      {tags.map((tag) => row(tag, tag))}
      {tags.length === 0 ? (
        <Txt tone="sub" className="px-[8px] pt-[8px] text-[11px] leading-[16px]">
          {t("ハッシュタグをフォローすると、ここにチャンネルが並びます（タグの画面の「フォロー」）")}
        </Txt>
      ) : null}
    </ScrollView>
  );
}

function Messages({ feed }: { feed: NoteFeed }) {
  const { shown, more } = useModeNotes(feed, { step: 40 });
  // 見出しは古い順に並べて決める（逆さの一覧なので、渡すのは新しい順）
  const list = useMemo<Msg[]>(() => {
    const old = [...shown].reverse();
    const heads = discordHeads(old.map((e) => ({ pubkey: e.pubkey, createdAt: e.created_at ?? 0 })));
    return old.map((e, i) => ({ event: e, head: heads[i] })).reverse();
  }, [shown]);
  const renderItem = useCallback(({ item }: { item: Msg }) => <Message msg={item} />, []);
  return (
    <FlatList
      testID="mode-discord"
      inverted
      data={list}
      keyExtractor={(m) => m.event.id}
      renderItem={renderItem}
      // 逆さの一覧では上の余白が下に出る（右下の投稿ボタンに隠れないように）
      contentContainerStyle={{ paddingTop: 96, paddingBottom: 8 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={feed.eose ? <EmptyState title={t("このチャンネルにはまだ投稿がありません")} /> : <View className="p-[16px]"><Loading /></View>}
    />
  );
}

function DiscordMode({ feed }: ViewModeProps) {
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const followed = useFollowedTags();
  const tags = useMemo(() => [...new Set(followed.map(channelName).filter((x): x is string => !!x))], [followed]);
  const saved = usePlayOpt<string>("modeDiscord", "channel", HOME);
  const channel = saved && tags.includes(saved) ? saved : HOME;
  const [drawer, setDrawer] = useState(false);
  // 「このフィード」のチャンネルに新着をそのまま入れる（タイムラインが止めていった feed を、見えているあいだ動かす）
  useLiveFeed(feed);
  // タグのチャンネル：そのタグの投稿（ホームの「タグ」と同じ形。開いているあいだだけ読む）
  const tagFeed = useNoteFeed(channel ? { kinds: [NDKKind.Text], "#t": [channel] } : null, `mode-discord:${channel}`, undefined, { verifyOnShow: true });
  const active = channel ? tagFeed : feed;
  const pick = (id: string) => {
    feedback.tap();
    setPlayOpt("modeDiscord", "channel", id);
    setDrawer(false);
  };
  const title = channel ? channel : t("このフィード");
  if (wide)
    return (
      <View className="flex-1 flex-row">
        <View className="w-[210px] border-r border-line bg-chip">
          <Channels tags={tags} current={channel} onPick={pick} />
        </View>
        <View className="min-w-0 flex-1">
          <Header title={title} isTag={!!channel} />
          <Messages key={channel || "home"} feed={active} />
        </View>
      </View>
    );
  return (
    <View className="flex-1">
      <Header title={title} isTag={!!channel} onMenu={() => setDrawer(true)} />
      <Messages key={channel || "home"} feed={active} />
      {drawer ? (
        <View className="absolute inset-0 flex-row" style={{ zIndex: 5 }}>
          <View testID="mode-discord-drawer" className="w-[250px] max-w-[80%] border-r border-line bg-chip">
            <Channels tags={tags} current={channel} onPick={pick} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t("チャンネルの一覧を閉じる")} onPress={() => setDrawer(false)} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }} />
        </View>
      ) : null}
    </View>
  );
}

function Header({ title, isTag, onMenu }: { title: string; isTag: boolean; onMenu?: () => void }) {
  return (
    <View className="h-[40px] flex-row items-center gap-[8px] border-b border-line px-[12px]">
      {onMenu ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("チャンネルの一覧")} onPress={onMenu} hitSlop={10}>
          <Icon name="menu" size={20} tone="sub" />
        </Pressable>
      ) : null}
      <Icon name={isTag ? "hash" : "home"} size={16} tone="sub" />
      <Txt round numberOfLines={1} testID="mode-discord-title" className="flex-shrink text-[15px]">
        {title}
      </Txt>
    </View>
  );
}

registerViewMode({ id: "discord", label: "Discord モード", icon: "hash", play: "modeDiscord", Component: DiscordMode }); // i18n-ignore
