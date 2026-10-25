import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { LoadOlderDms } from "@/components/dm/LoadOlder";
import { Loading } from "@/components/Cursor";
import { EmptyState } from "@/components/Placeholders";
import { EmojiPicker, resolveChoice, type EmojiChoice } from "@/components/EmojiPicker";
import { Gallery } from "@/components/note/Gallery";
import { Inline } from "@/components/note/NoteContent";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { closeSheet, openSheet } from "@/components/overlay/ActionSheet";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Tag } from "@/components/Tag";
import { BodyText, Txt, type Tone } from "@/components/Txt";
import { Window } from "@/components/Window";
import { explainReadonly } from "@/components/note/noteMenu";
import { Alert } from "@/lib/alert";
import { parseContent, type Segment } from "@/lib/content";
import { announce, feedback } from "@/lib/feedback";
import { clockTime, displayName, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { discardDm, markRead, prepareDm, resendDm, sendDm, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { useMyLists } from "@/nostr/lists";
import { stampByShortcode } from "@/nostr/stamps";
import { useWide } from "@/hooks/useWide";
import { keyboardAvoidBehavior } from "@/hooks/useKeyboardInset";
import { useTheme } from "@/theme/ThemeProvider";
import { goBack } from "@/lib/nav";

/** head・tail：同じ人が続けて送ったまとまりの最初と最後（吹き出しの角・アイコン・時刻をまとまりごとに出す） */
type Row = { kind: "date"; key: string; label: string } | { kind: "msg"; key: string; m: DmMessage; head: boolean; tail: boolean };

/** この秒数より間があいたら、別のまとまりにする */
const GROUP_GAP = 5 * 60;

function dateLabel(unix: number) {
  const d = new Date(unix * 1000);
  const week = "日月火水木金土"[d.getDay()];
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日（${week}）`;
}

const EMPTY: DmMessage[] = [];

const IMAGE_URL = /https?:\/\/[^\s<>"]+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s<>"]*)?/gi;

/** DM の文の中の 1 かたまり。投稿の参照は開けるリンクにする（DM の中には埋め込まない） */
function DmSegment({ seg, tone }: { seg: Segment; tone: Tone }) {
  switch (seg.type) {
    case "text":
    case "link":
    case "mention":
    case "hashtag":
      return <Inline seg={seg} tone={tone} />;
    case "emoji":
      return `:${seg.shortcode}:`;
    case "image":
    case "video":
      return <Inline seg={{ type: "link", url: seg.url }} tone={tone} />;
    case "note":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/thread/${seg.id}`)}>
          [投稿]
        </Txt>
      );
    case "address":
      return (
        <Txt inherit tone={tone} className={tone === "accent" ? "" : "underline"} onPress={() => router.push(`/article/${seg.naddr}`)}>
          [記事]
        </Txt>
      );
    case "invoice":
      return `${seg.pr.slice(0, 16)}…`;
  }
}

/** 届かなかったメッセージを押したとき：送り直す・コピー・消す */
function openFailedMenu(m: DmMessage) {
  openSheet({
    title: "送れなかったメッセージ",
    header: m.error ? (
      <Txt tone="sub" className="px-[12px] pb-[6px] text-[12.5px] leading-[19px]">
        {m.error}
      </Txt>
    ) : undefined,
    items: [
      { label: "もう一度送る", icon: "send", tone: "accent", onPress: () => void resendDm(m.peer, m.id).catch(() => feedback.error()) },
      { label: "文をコピー", icon: "copy", onPress: () => void Clipboard.setStringAsync(m.content).then(() => toast("コピーしました")) },
      { label: "消す", icon: "trash", tone: "hot", onPress: () => discardDm(m.peer, m.id) },
    ],
  });
}

/** 自分のメッセージの下に出す、届いたかどうか */
function DeliveryMark({ m, last }: { m: DmMessage; last: boolean }) {
  if (m.status === "sending")
    return (
      <View className="flex-row items-center gap-[4px] px-[4px]">
        <Loading label="送信中" className="text-[11px]" />
      </View>
    );
  if (m.status === "failed")
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityHint="押すと、送り直す・消すを選べます"
        onPress={() => openFailedMenu(m)}
        hitSlop={6}
        className="max-w-[260px] flex-row items-start gap-[5px] rounded-[12px] bg-soft px-[9px] py-[5px]"
      >
        <Icon name="flag" size={13} tone="hot" />
        <View className="shrink">
          <Txt tone="hot" className="text-[12px] font-bold">
            送れませんでした · 押して送り直す
          </Txt>
          {m.error ? (
            <Txt tone="sub" className="text-[11px] leading-[15px]" numberOfLines={3}>
              {m.error}
            </Txt>
          ) : null}
        </View>
      </Pressable>
    );
  // いちばん新しい自分のメッセージにだけ「送信済み」を出す（全部に出すとうるさい）
  if (!last) return null;
  const relays = m.relays ?? [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`送信済み${relays.length > 0 ? `、${relays.length} 個のリレーに届いた` : ""}`}
      accessibilityHint="押すと、届いたリレーを見られます"
      disabled={relays.length === 0}
      onPress={() =>
        openSheet({
          title: `${relays.length} 個のリレーに届きました`,
          header: (
            <Txt tone="sub" className="px-[12px] pb-[6px] text-[12px] leading-[18px]">
              相手がこのリレーから DM を読んでいれば届きます。相手に見えないときは、相手の DM 用リレー（kind 10050）を確かめてもらってください
            </Txt>
          ),
          items: relays.map((url) => ({ label: hostOf(url), icon: "server" as const, onPress: () => void Clipboard.setStringAsync(url).then(() => toast("コピーしました")) })),
        })
      }
      className="flex-row items-center gap-[3px] px-[4px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="check" size={12} tone="sub" weight={2.4} />
      <Txt tone="sub" className="text-[11px]">
        送信済み{relays.length > 0 ? ` · ${relays.length} リレー` : ""}
      </Txt>
    </Pressable>
  );
}

const hostOf = (url: string) => url.replace(/^wss?:\/\//, "").replace(/\/$/, "");

function Bubble({ m, mine, last, head, tail }: { m: DmMessage; mine: boolean; last: boolean; head: boolean; tail: boolean }) {
  const { colors } = useTheme();
  const pending = m.status === "sending";
  const failed = m.status === "failed";
  // 画像の URL は吹き出しの下に画像として出す
  const images = m.content.match(IMAGE_URL) ?? [];
  const body = images.length > 0 ? m.content.replace(IMAGE_URL, "").trim() : m.content;
  // のろしスタンプだけのメッセージは大きく出す
  // （自分の絵文字は中の emoji タグを残していないので、自分の絵文字セットにあるものだけ画像にする）
  const code = m.content.trim().match(/^:([a-zA-Z0-9_+-]+):$/)?.[1] ?? "";
  const customs = useMyLists((s) => s.emojis);
  const stampUri = code ? (stampByShortcode(code)?.uri ?? customs.find((c) => c.shortcode === code)?.url) : undefined;
  // リンク・nostr: の参照・ハッシュタグを押せるようにする（タグは送られてこないので、絵文字は文字のまま）
  const segments = useMemo(() => parseContent(body), [body]);
  // まとまりの中の吹き出しは、つながって見えるよう内側の角を小さく。最後の 1 つだけしっぽを付ける
  const near = 7;
  const corners = mine
    ? { borderTopRightRadius: head ? 20 : near, borderBottomRightRadius: tail ? 5 : near }
    : { borderTopLeftRadius: head ? 20 : near, borderBottomLeftRadius: tail ? 5 : near };
  return (
    <View
      className="flex-row items-end gap-[8px]"
      style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "86%", marginTop: head ? 12 : 2 }}
    >
      {/* 相手のまとまりの最後にだけアイコン（ほかは同じ幅をあけてそろえる） */}
      {!mine ? (
        <View style={{ width: 30 }}>
          {tail ? (
            <Pressable accessibilityRole="button" accessibilityLabel="プロフィールを開く" onPress={() => router.push(`/user/${m.peer}`)}>
              <Avatar pubkey={m.peer} size={30} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View className="shrink gap-[3px]" style={{ alignItems: mine ? "flex-end" : "flex-start" }}>
        {head && m.proto === "nip04" ? <Tag kind="legacy" label="NIP-04 旧形式" size={9} /> : null}
        {stampUri ? (
          <Image
            source={stampUri}
            style={{ width: 120, height: 120, opacity: pending || failed ? 0.55 : 1 }}
            contentFit="contain"
            accessibilityLabel={`スタンプ ${code}`}
          />
        ) : body ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${mine ? "あなた" : "相手"}、${clockTime(m.createdAt)}：${body}`}
            onPress={failed ? () => openFailedMenu(m) : undefined}
            onLongPress={() => {
              feedback.tap();
              void Clipboard.setStringAsync(m.content).then(() => toast("コピーしました"));
            }}
            delayLongPress={350}
            accessibilityHint="長押しでコピー"
            style={{
              backgroundColor: failed ? colors.soft : mine ? colors.accent : colors.chip,
              borderWidth: failed ? 1.5 : 0,
              borderColor: colors.hot,
              borderRadius: 20,
              ...corners,
              paddingVertical: 9,
              paddingHorizontal: 14,
              // 届くまでは少し淡く
              opacity: pending ? 0.7 : 1,
              boxShadow: mine && !failed ? `0 2px 8px ${colors.accent}38` : undefined,
            }}
          >
            <BodyText tone={mine && !failed ? "panel" : "fg"}>
              {segments.map((seg, i) => (
                <DmSegment key={i} seg={seg} tone={mine && !failed ? "panel" : "accent"} />
              ))}
            </BodyText>
          </Pressable>
        ) : null}
        {images.length > 0 ? (
          <View style={{ width: 240 }}>
            <Gallery images={images.map((url) => ({ url }))} />
          </View>
        ) : null}
        {/* 時刻はまとまりの最後にだけ。自分のものは、届いたかどうかと並べる */}
        {mine && m.status ? (
          <DeliveryMark m={m} last={last} />
        ) : tail ? (
          <View className="flex-row items-center gap-[6px] px-[4px]">
            <Txt tone="sub" className="text-[11px]">
              {clockTime(m.createdAt)}
            </Txt>
            {mine ? <DeliveryMark m={m} last={last} /> : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** 会話のいちばん上：相手のアイコンと名前、暗号化されていること */
function ChatIntro({ peer, name, nip05 }: { peer: string; name: string; nip05?: string }) {
  // 相手が DM 用リレー（kind 10050）を公開していないと、代わりのリレーへ送る。相手のクライアントがそこを読んでいないと届いたことに気づけない
  const inbox = useDmStore((s) => s.inbox[peer]);
  return (
    <View className="items-center gap-[6px] px-[24px] pb-[8px] pt-[18px]">
      <Pressable accessibilityRole="button" accessibilityLabel={`${name} のプロフィール`} onPress={() => router.push(`/user/${peer}`)}>
        <Avatar pubkey={peer} size={68} border="accent" />
      </Pressable>
      <Txt round className="text-[17px]" numberOfLines={1}>
        {name}
      </Txt>
      {nip05 ? (
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {nip05}
        </Txt>
      ) : null}
      <View className="mt-[4px] flex-row items-center gap-[6px] rounded-full bg-soft px-[12px] py-[5px]">
        <Icon name="lock" size={12} tone="accent" />
        <Txt tone="accent" className="text-[11.5px] font-bold">
          暗号化された会話（NIP-17）
        </Txt>
      </View>
      <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
        本文はあなたと相手にしか読めません。送った時刻もリレーにはわからないようにしています
      </Txt>
      {inbox?.source === "fallback" ? (
        <View className="mt-[6px] flex-row items-start gap-[6px] rounded-[12px] bg-soft px-[12px] py-[8px]">
          <Icon name="flag" size={13} tone="hot" />
          <Txt tone="sub" className="flex-1 text-[11.5px] leading-[17px]">
            {name} は DM を受け取るリレー（kind 10050）を公開していません。代わりに相手の読み込みリレーへ送りますが、相手のアプリによっては届いたことに気づけません
          </Txt>
        </View>
      ) : null}
      <LoadOlderDms compact />
    </View>
  );
}

/** 会話がまだないときの、最初のひとこと */
const OPENERS = ["こんにちは！", "はじめまして", "よろしくお願いします"];

export default function DmChatScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ pubkey: string }>();
  const peer = pubkeyFromInput(params.pubkey ?? "") ?? "";
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const profile = useProfileValue(peer || undefined);
  const peerName = displayName(profile, peer);
  const messages = useDmStore((s) => s.byPeer[peer] ?? EMPTY);
  const [text, setText] = useState("");
  const [inputFocused, setInputFocused] = useState(false);
  const [uploading, setUploading] = useState(false);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const { wide } = useWide();
  const listRef = useRef<FlatList<Row>>(null);

  // 見えている間だけ（上にプロフィールなどを重ねていないとき）新着の触覚を鳴らさず、既読にする
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      useDmStore.setState({ activePeer: peer });
      return () => {
        setFocused(false);
        useDmStore.setState({ activePeer: null });
      };
    }, [peer]),
  );
  useEffect(() => {
    if (focused) markRead(peer);
  }, [peer, messages.length, focused]);
  // 相手の DM 用リレーを先に調べておく（押してから待たないように）
  useEffect(() => {
    if (peer && canSign) prepareDm(peer);
  }, [peer, canSign]);
  // いちばん新しい自分のメッセージ（「送信済み」を出す）
  const lastMineId = useMemo(() => [...messages].reverse().find((m) => m.sender === me && !m.status)?.id, [messages, me]);

  // 新しい順に並べ、inverted の一覧で下から積む
  const rows = useMemo(() => {
    const out: Row[] = [];
    let lastDay = "";
    messages.forEach((m, i) => {
      const day = dateLabel(m.createdAt);
      const newDay = day !== lastDay;
      if (newDay) {
        out.push({ kind: "date", key: `d${m.createdAt}`, label: day });
        lastDay = day;
      }
      const prev = messages[i - 1];
      const next = messages[i + 1];
      const joins = (a?: DmMessage, b?: DmMessage) =>
        !!a && !!b && a.sender === b.sender && b.createdAt - a.createdAt < GROUP_GAP && dateLabel(a.createdAt) === dateLabel(b.createdAt);
      out.push({ kind: "msg", key: m.id, m, head: newDay || !joins(prev, m), tail: !joins(m, next) });
    });
    return out.reverse();
  }, [messages]);

  // 押したらすぐ入力欄を空にして「送信中」の吹き出しを出す。届かなかったときは吹き出しに出して残す（押すと送り直せる）
  const send = async (stamp?: EmojiChoice) => {
    const body = stamp ? stamp.label : text.trim();
    if (!body) return;
    if (!stamp) setText("");
    try {
      if (stamp) {
        const { emoji } = await resolveChoice(stamp);
        usePrefs.getState().pushRecentEmoji({ label: stamp.label, url: stamp.custom?.url });
        await sendDm(peer, body, emoji ? [["emoji", emoji.shortcode, emoji.url]] : []);
      } else {
        await sendDm(peer, body);
      }
      feedback.sent();
      announce("送信しました");
    } catch {
      feedback.error();
      announce("送れませんでした");
    }
  };

  // スタンプ（のろしスタンプ・自分の絵文字）はそれだけで送り、大きく出す。Unicode の絵文字は入力欄に足す
  const openStamps = () =>
    openSheet({
      title: "スタンプ・絵文字",
      header: (
        <EmojiPicker
          onPick={(c) => {
            if (c.stamp || c.custom) closeSheet(() => void send(c));
            else setText((t) => t + (c.label === "+" ? "❤️" : c.label));
          }}
        />
      ),
      items: [],
    });

  // DM の画像は暗号化されずに公開サーバーへ置かれるので、毎回ことわってから選ぶ
  const attach = () =>
    Alert.alert("画像を送る", "画像は暗号化されずに公開サーバーに置かれ、URL を知っている人は誰でも見られます。", [
      { text: "やめる", style: "cancel" },
      {
        text: "選ぶ",
        onPress: async () => {
          try {
            const picked = await pickMedia();
            if (picked.length === 0) return;
            setUploading(true);
            const urls: string[] = [];
            for (const item of picked) urls.push((await uploadMedia(item, mediaServer)).url);
            setText((t) => [t.trim(), ...urls].filter(Boolean).join("\n"));
          } catch (e) {
            feedback.error();
            toast(e instanceof Error ? e.message : String(e), "error");
          } finally {
            setUploading(false);
          }
        },
      },
    ]);

  // 相手の公開鍵が読めない URL（壊れたリンクなど）では、送れる入力欄を出さない
  if (!peer)
    return (
      <ScreenFrame>
        <Window title="メッセージ" onClose={goBack}>
          <EmptyState title="相手が見つかりません" body="リンクが壊れているか、npub の形が正しくないようです" />
        </Window>
      </ScreenFrame>
    );

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={keyboardAvoidBehavior}>
        <Window
          title={peerName}
          status="暗号化された会話"
          onClose={goBack}
          right={
            <Pressable accessibilityRole="button" accessibilityLabel={`${peerName} のプロフィール`} onPress={() => router.push(`/user/${peer}`)} hitSlop={6}>
              <Avatar pubkey={peer} size={32} />
            </Pressable>
          }
        >
          <FlatList
            ref={listRef}
            data={rows}
            inverted
            keyExtractor={(r) => r.key}
            contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 14 }}
            renderItem={({ item }) =>
              item.kind === "date" ? (
                <View className="mt-[16px] flex-row items-center gap-[10px] px-[24px]">
                  <View className="h-px flex-1 bg-line" />
                  <Txt tone="sub" className="text-[11px] font-bold">
                    {item.label}
                  </Txt>
                  <View className="h-px flex-1 bg-line" />
                </View>
              ) : (
                <Bubble m={item.m} mine={item.m.sender === me} last={item.m.id === lastMineId} head={item.head} tail={item.tail} />
              )
            }
            // 一覧はさかさまに積むので、いちばん上に出すものはフッターに置く
            ListFooterComponent={<ChatIntro peer={peer} name={peerName} nip05={typeof profile?.nip05 === "string" ? profile.nip05 : undefined} />}
          />
          {messages.length === 0 ? (
            <View className="flex-row flex-wrap justify-center gap-[8px] px-[12px] pb-[10px]">
              {canSign ? (
                OPENERS.map((t) => (
                  <Pressable
                    key={t}
                    accessibilityRole="button"
                    accessibilityLabel={`「${t}」を入れる`}
                    onPress={() => setText(t)}
                    className="rounded-[16px] rounded-bl-[6px] bg-soft px-[12px] py-[7px]"
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                  >
                    <Txt tone="accent" className="text-[13px] font-bold">
                      {t}
                    </Txt>
                  </Pressable>
                ))
              ) : (
                <Txt tone="sub" className="text-[13px]">
                  DM は署名方式でログインすると使えます
                </Txt>
              )}
            </View>
          ) : null}
          <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] pb-[8px] pt-[8px]">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zapを送る"
              onPress={canSign ? () => router.push({ pathname: "/zap", params: { pubkey: peer } }) : explainReadonly}
              hitSlop={4}
              className="h-[40px] w-[40px] items-center justify-center rounded-full bg-soft"
              style={({ pressed }) => ({ opacity: !canSign ? 0.45 : pressed ? 0.6 : 1 })}
            >
              <Icon name="zap" size={20} tone="accent" />
            </Pressable>
            <View
              className="min-h-[40px] flex-1 flex-row items-center gap-[8px] rounded-[20px] pl-[14px] pr-[8px]"
              style={{ backgroundColor: inputFocused ? colors.panel : colors.chip, borderWidth: 1.5, borderColor: inputFocused ? colors.accent : "transparent" }}
            >
              <TextInput
                underlineColorAndroid="transparent"
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                value={text}
                onChangeText={setText}
                placeholder={wide ? "メッセージ（Enter で送信・Shift + Enter で改行）" : "メッセージ"}
                placeholderTextColor={colors.sub}
                selectionColor={colors.accent}
                accessibilityLabel="メッセージ"
                editable={canSign}
                multiline
                // パソコンでは Enter で送る（Shift + Enter で改行。日本語の変換中の Enter は送らない）
                onKeyPress={
                  wide
                    ? (e) => {
                        const ev = e as unknown as { key: string; shiftKey?: boolean; nativeEvent: { isComposing?: boolean; keyCode?: number }; preventDefault: () => void };
                        if (ev.key !== "Enter" || ev.shiftKey || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return;
                        ev.preventDefault();
                        void send();
                      }
                    : undefined
                }
                style={{
                  flex: 1,
                  minWidth: 0,
                  maxHeight: 120,
                  color: colors.fg,
                  fontSize: 16,
                  lineHeight: 22,
                  paddingVertical: 9,
                  paddingHorizontal: 0,
                  outlineWidth: 0,
                  outlineStyle: "none" as never,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="スタンプ・絵文字"
                onPress={canSign ? openStamps : explainReadonly}
                hitSlop={6}
                className="h-[40px] w-[34px] items-center justify-center"
                style={{ opacity: canSign ? 1 : 0.45 }}
              >
                <Icon name="smile" size={21} tone="sub" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="画像を送る"
                onPress={!canSign ? explainReadonly : uploading ? () => toast("アップロードが終わるまで待ってください") : attach}
                hitSlop={6}
                className="h-[40px] w-[34px] items-center justify-center"
                style={{ opacity: canSign && !uploading ? 1 : 0.45 }}
              >
                <Icon name="image-plus" size={21} tone="sub" />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="送信"
              disabled={!text.trim()}
              onPress={canSign ? () => void send() : explainReadonly}
              className="h-[40px] w-[40px] items-center justify-center rounded-full bg-accent"
              style={({ pressed }) => ({ opacity: !canSign || !text.trim() ? 0.4 : pressed ? 0.7 : 1 })}
            >
              <Icon name="send" size={19} tone="panel" />
            </Pressable>
          </View>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
