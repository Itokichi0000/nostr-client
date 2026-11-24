// ライブ配信をアプリの中で見る（NIP-53）：映像（HLS）・配信の情報・チャット（kind 1311）・Zap。
// ライブ配信のカード（AddressableCards の LiveCard）から開く。チャットはミュート・安全の設定を通し、署名を確かめてから出す
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { LivePlayer } from "@/components/live/LivePlayer";
import { ListGuard } from "@/components/ListGuard";
import { Inline } from "@/components/note/NoteContent";
import { explainReadonly, openMuteMenu } from "@/components/note/noteMenu";
import { openSheet } from "@/components/overlay/ActionSheet";
import { toast } from "@/components/overlay/Toast";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { parseContent, type Segment } from "@/lib/content";
import { feedback } from "@/lib/feedback";
import { clockTime, displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useAccount, useCanSign } from "@/nostr/account";
import { filterFromNaddr, naddrOf, useAddressables } from "@/nostr/addressable";
import { LIVE_KIND, parseLive } from "@/nostr/calendar";
import { remember } from "@/nostr/eventCache";
import { isHlsUrl, liveCoord, liveHost, liveRecording, MAX_CHAT_LENGTH, sendLiveChat, useLiveChat } from "@/nostr/liveChat";
import { useMuteFilter } from "@/nostr/mute";
import { useShield } from "@/nostr/shield";
import { useTheme } from "@/theme/ThemeProvider";
import { personColor } from "@/theme/postLook";
import { t } from "@/i18n";

/** 文の中で並べられるもの（画像・動画は URL のまま、投稿の参照は短い札にする） */
function ChatText({ event }: { event: NDKEvent }) {
  const segs = useMemo(() => parseContent(event.content.slice(0, MAX_CHAT_LENGTH * 2), event.tags), [event.content, event.tags]);
  return (
    <Txt className="text-[14px] leading-[20px]">
      {segs.map((seg: Segment, i) => {
        switch (seg.type) {
          case "text":
          case "link":
          case "mention":
          case "hashtag":
          case "emoji":
            return <Inline key={i} seg={seg} />;
          case "image":
          case "video":
            return <Inline key={i} seg={{ type: "link", url: seg.url }} />;
          case "note":
            return (
              <Txt key={i} inherit tone="accent" onPress={() => router.push(`/thread/${seg.id}`)}>
                {t("［投稿］")}
              </Txt>
            );
          default:
            return <Txt key={i} inherit tone="sub">{t("［…］")}</Txt>;
        }
      })}
    </Txt>
  );
}

type Row = { event: NDKEvent; fold?: string[] };

/** チャットの 1 行（動く部品は置かない） */
const ChatRow = memo(function ChatRow({ row, mine, onMenu, onReveal }: { row: Row; mine: boolean; onMenu: (e: NDKEvent, name: string) => void; onReveal: (id: string) => void }) {
  const { event } = row;
  const profile = useProfileValue(event.pubkey);
  const name = displayName(profile, event.pubkey);
  if (row.fold) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("たたんだチャット（{reasons}）。押すと見る", { reasons: row.fold.join(t("・")) })}
        onPress={() => onReveal(event.id)}
        className="mx-[12px] my-[3px] flex-row items-center gap-[6px] rounded-[10px] bg-chip px-[10px] py-[6px]"
      >
        <Icon name="eye-off" size={13} tone="sub" />
        <Txt tone="sub" className="flex-1 text-[12px]" numberOfLines={1}>
          {t("たたみました（{reasons}）· 押して見る", { reasons: row.fold.join(t("・")) })}
        </Txt>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityLabel={t("{name}：{text}", { name, text: event.content.slice(0, 200) })}
      accessibilityHint={t("長押しでメニュー")}
      onLongPress={() => onMenu(event, name)}
      delayLongPress={350}
      className={`flex-row gap-[8px] px-[12px] py-[5px] ${mine ? "bg-soft" : ""}`}
    >
      <Pressable accessibilityRole="link" accessibilityLabel={t("{name} のプロフィール", { name })} onPress={() => router.push(`/user/${event.pubkey}`)} hitSlop={4}>
        <Avatar pubkey={event.pubkey} size={24} />
      </Pressable>
      <View className="flex-1" style={{ minWidth: 0 }}>
        <View className="flex-row items-baseline gap-[6px]">
          <Txt className="shrink text-[12.5px] font-bold" style={{ color: personColor(event.pubkey) }} numberOfLines={1}>
            {name}
          </Txt>
          <Txt tone="sub" className="text-[10.5px]">
            {clockTime(event.created_at ?? 0)}
          </Txt>
        </View>
        <ChatText event={event} />
      </View>
    </Pressable>
  );
});

function HostLine({ pubkey, viewers }: { pubkey: string; viewers?: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("配信している人：{name}", { name: displayName(profile, pubkey) })}
      onPress={() => router.push(`/user/${pubkey}`)}
      className="flex-row items-center gap-[8px]"
    >
      <Avatar pubkey={pubkey} size={26} />
      <Txt className="shrink text-[13.5px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      {viewers ? (
        <Txt tone="sub" className="text-[12px]">
          {t("· {n} 人が見ています", { n: viewers })}
        </Txt>
      ) : null}
    </Pressable>
  );
}

export default function StreamScreen() {
  const { naddr } = useLocalSearchParams<{ naddr: string }>();
  const { colors } = useTheme();
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  // 配信のお知らせは、開いているあいだ聞き続ける（ライブ中・終わった・見ている人の数が変わる）
  const filter = useMemo(() => (naddr ? filterFromNaddr(naddr, [LIVE_KIND]) : null), [naddr]);
  const { events, loading } = useAddressables(filter ? [filter] : null, `stream:${naddr ?? ""}`, true);
  const live = events[0] as NDKEvent | undefined;
  const info = live ? parseLive(live) : null;
  const coord = live ? liveCoord(live) : null;
  const chat = useLiveChat(coord);

  // ミュート・安全の設定（スパムらしい・フォローしている人の通報）を通す
  const visible = useMuteFilter();
  const shield = useShield("feed");
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const e of chat.messages) {
      if (!visible(e)) continue;
      const v = e.pubkey === me ? null : shield(e);
      if (v?.mode === "hide") continue;
      out.push(v && !revealed.has(e.id) ? { event: e, fold: v.reasons } : { event: e });
    }
    return out;
  }, [chat.messages, visible, shield, revealed, me]);

  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<FlashListRef<Row>>(null);

  const send = async () => {
    if (!live || busy) return;
    if (!canSign) return explainReadonly();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    feedback.send();
    try {
      const ev = await sendLiveChat(live, body);
      chat.add(ev);
      // 送っているあいだに打ち足した文は消さない
      setText((v) => (v.trim() === body ? "" : v));
      feedback.sent();
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 120);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const zap = (target: NDKEvent) => {
    if (!canSign) return explainReadonly();
    remember(target);
    router.push({ pathname: "/zap", params: { event: target.id } });
  };

  // 行に渡す操作は同じ関数のまま（行の memo を効かせる）
  const latest = useRef({ zap, me });
  useEffect(() => {
    latest.current = { zap, me };
  });
  const onMenu = useCallback((e: NDKEvent, name: string) => {
    const mine = e.pubkey === latest.current.me;
    openSheet({
      title: t("チャット"),
      items: [
        { label: t("プロフィールを見る"), icon: "user", onPress: () => router.push(`/user/${e.pubkey}`) },
        ...(mine ? [] : [{ label: t("この人に Zap を送る"), icon: "zap" as const, onPress: () => latest.current.zap(e) }]),
        ...(mine ? [] : [{ label: t("この人をミュートする"), icon: "mute" as const, tone: "hot" as const, onPress: () => openMuteMenu(e.pubkey, name) }]),
      ],
    });
  }, []);
  const onReveal = useCallback((id: string) => setRevealed((s) => new Set([...s, id])), []);

  const outside = live ? (info?.streaming && !isHlsUrl(info.streaming) ? info.streaming : `https://zap.stream/${naddrOf(live)}`) : "https://zap.stream";
  const playUrl = info?.status === "ended" ? (live ? liveRecording(live) : undefined) : info?.streaming;
  const statusLabel = info ? (info.status === "live" ? t("ライブ中") : info.status === "planned" ? t("予定") : t("終了")) : "";

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={t("ライブ配信")}
          status={statusLabel || undefined}
          onClose={goBack}
          right={
            live ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("配信に Zap を送る")} hitSlop={8} onPress={() => zap(live)}>
                <Icon name="zap" size={20} tone="accent" />
              </Pressable>
            ) : undefined
          }
        >
          {!live || !info ? (
            <EmptyState title={loading ? t("配信を読み込んでいます…") : t("配信が見つかりません")} body={loading ? undefined : t("終わって消されたか、つながっているリレーにありません")} />
          ) : (
            <>
              <LivePlayer url={playUrl} image={info.image} status={info.status} outside={outside} />
              <View className="gap-[6px] border-b border-line px-[14px] py-[10px]">
                <View className="flex-row items-center gap-[6px]">
                  <View className={`flex-row items-center gap-[4px] rounded-full px-[8px] py-[2px] ${info.status === "live" ? "bg-hot" : "bg-chip"}`}>
                    <Icon name="live" size={12} tone={info.status === "live" ? "panel" : "sub"} />
                    <Txt tone={info.status === "live" ? "panel" : "sub"} className="text-[11px] font-bold">
                      {statusLabel}
                    </Txt>
                  </View>
                  <Txt className="flex-1 text-[15px] font-bold" numberOfLines={2}>
                    {info.title}
                  </Txt>
                </View>
                <HostLine pubkey={liveHost(live)} viewers={info.viewers} />
                {info.summary ? (
                  <Txt tone="sub" className="text-[12.5px] leading-[18px]" numberOfLines={3}>
                    {info.summary}
                  </Txt>
                ) : null}
              </View>
              <View className="flex-row items-center gap-[6px] px-[14px] pb-[4px] pt-[8px]">
                <Icon name="reply" size={14} tone="sub" />
                <Txt tone="sub" className="flex-1 text-[12px] font-bold">
                  {rows.length > 0 ? t("チャット（{n}）", { n: rows.length }) : t("チャット")}
                </Txt>
              </View>
              <View className="flex-1">
                <ListGuard>
                  <FlashList
                    ref={listRef}
                    data={rows}
                    keyExtractor={(r) => r.event.id}
                    maxItemsInRecyclePool={RECYCLE_POOL}
                    renderItem={({ item }) => <ChatRow row={item} mine={item.event.pubkey === me} onMenu={onMenu} onReveal={onReveal} />}
                    // 新しいチャットは下に。いちばん下を見ているときは、届いたら下へついていく
                    maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2, animateAutoScrollToBottom: false }}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    contentContainerStyle={{ paddingBottom: 6 }}
                    ListEmptyComponent={
                      <Txt tone="sub" className="px-[14px] py-[16px] text-center text-[12.5px]">
                        {chat.loading ? t("チャットを読み込んでいます…") : t("まだチャットはありません。最初のひとことをどうぞ")}
                      </Txt>
                    }
                  />
                </ListGuard>
              </View>
              <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] py-[8px]">
                <TextInput
                  value={text}
                  onChangeText={setText}
                  editable={!busy}
                  multiline
                  maxLength={MAX_CHAT_LENGTH}
                  placeholder={canSign ? t("チャットに書く") : t("書くには署名方式でログインします")}
                  placeholderTextColor={colors.sub}
                  accessibilityLabel={t("チャットに書く")}
                  underlineColorAndroid="transparent"
                  onFocus={() => {
                    if (!canSign) explainReadonly();
                  }}
                  className="max-h-[100px] min-h-[42px] flex-1 rounded-[21px] bg-chip px-[14px] py-[10px] text-[15px]"
                  style={{ color: colors.fg, outlineStyle: "none" } as object}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("チャットに送る")}
                  disabled={busy}
                  onPress={() => void send()}
                  className="h-[42px] w-[42px] items-center justify-center rounded-full bg-accent"
                  style={{ opacity: busy || !text.trim() ? 0.5 : 1 }}
                >
                  <Icon name="send" size={18} tone="panel" />
                </Pressable>
              </View>
            </>
          )}
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
