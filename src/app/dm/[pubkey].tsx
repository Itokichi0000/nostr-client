import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";

import { Avatar } from "@/components/Avatar";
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
import { Alert } from "@/lib/alert";
import { parseContent, type Segment } from "@/lib/content";
import { announce, feedback } from "@/lib/feedback";
import { clockTime, displayName, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { markRead, sendDm, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { useMyLists } from "@/nostr/lists";
import { stampByShortcode } from "@/nostr/stamps";
import { useTheme } from "@/theme/ThemeProvider";
import { goBack } from "@/lib/nav";

type Row = { kind: "date"; key: string; label: string } | { kind: "msg"; key: string; m: DmMessage };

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

function Bubble({ m, mine }: { m: DmMessage; mine: boolean }) {
  const { colors } = useTheme();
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
  return (
    <View
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: "80%",
        alignItems: mine ? "flex-end" : "flex-start",
      }}
      className="gap-[3px]"
    >
      <View className="flex-row items-center gap-[6px] px-[4px]">
        {m.proto === "nip04" ? <Tag kind="legacy" label="NIP-04" size={9} /> : null}
        <Txt tone="sub" className="text-[11px]">
          {clockTime(m.createdAt)}
        </Txt>
      </View>
      {stampUri ? (
        <Image source={stampUri} style={{ width: 120, height: 120 }} contentFit="contain" accessibilityLabel={`スタンプ ${code}`} />
      ) : body ? (
        <Pressable
          onLongPress={() => Clipboard.setStringAsync(m.content).then(() => toast("コピーしました"))}
          delayLongPress={350}
          accessibilityHint="長押しでコピー"
          style={{
            backgroundColor: mine ? colors.accent : colors.chip,
            borderRadius: 20,
            borderBottomRightRadius: mine ? 6 : 20,
            borderBottomLeftRadius: mine ? 20 : 6,
            paddingVertical: 9,
            paddingHorizontal: 14,
          }}
        >
          <BodyText tone={mine ? "panel" : "fg"}>
            {segments.map((seg, i) => (
              <DmSegment key={i} seg={seg} tone={mine ? "panel" : "accent"} />
            ))}
          </BodyText>
        </Pressable>
      ) : null}
      {images.length > 0 ? (
        <View style={{ width: 240 }}>
          <Gallery images={images.map((url) => ({ url }))} />
        </View>
      ) : null}
    </View>
  );
}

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
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const mediaServer = usePrefs((s) => s.mediaServer);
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

  // 新しい順に並べ、inverted の一覧で下から積む
  const rows = useMemo(() => {
    const out: Row[] = [];
    let lastDay = "";
    for (const m of messages) {
      const day = dateLabel(m.createdAt);
      if (day !== lastDay) {
        out.push({ kind: "date", key: `d${m.createdAt}`, label: day });
        lastDay = day;
      }
      out.push({ kind: "msg", key: m.id, m });
    }
    return out.reverse();
  }, [messages]);

  const send = async (stamp?: EmojiChoice) => {
    const body = stamp ? stamp.label : text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      if (stamp) {
        const { emoji } = await resolveChoice(stamp);
        await sendDm(peer, body, emoji ? [["emoji", emoji.shortcode, emoji.url]] : []);
        usePrefs.getState().pushRecentEmoji({ label: stamp.label, url: stamp.custom?.url });
      } else {
        // 送り始めたら入力欄を空にする（署名を待つあいだに次の文を打てるように）。送れなかったら元の文を戻す
        setText("");
        try {
          await sendDm(peer, body);
        } catch (e) {
          setText((t) => (t.trim() ? `${body}\n${t}` : body));
          throw e;
        }
      }
      feedback.sent();
      announce("送信しました");
    } catch (e) {
      feedback.error();
      Alert.alert("送信できませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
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

  return (
    <ScreenFrame>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window
          title={peerName}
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
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 14, gap: 12 }}
            renderItem={({ item }) =>
              item.kind === "date" ? (
                <View className="self-center rounded-full bg-chip px-[10px] py-[3px]">
                  <Txt tone="sub" className="text-[11px] font-bold">
                    {item.label}
                  </Txt>
                </View>
              ) : (
                <Bubble m={item.m} mine={item.m.sender === me} />
              )
            }
            ListEmptyComponent={
              <Txt tone="sub" className="self-center text-[13px]">
                {canSign ? "最初のメッセージを送ってみましょう" : "DM は署名方式でログインすると使えます"}
              </Txt>
            }
          />
          <View className="flex-row items-end gap-[8px] border-t border-line px-[10px] pb-[8px] pt-[8px]">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zapを送る"
              disabled={!canSign}
              onPress={() => router.push({ pathname: "/zap", params: { pubkey: peer } })}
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
                onFocus={() => setInputFocused(true)}
                onBlur={() => setInputFocused(false)}
                value={text}
                onChangeText={setText}
                placeholder="メッセージ"
                placeholderTextColor={colors.sub}
                selectionColor={colors.accent}
                accessibilityLabel="メッセージ"
                editable={canSign}
                multiline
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
                disabled={!canSign || sending}
                onPress={openStamps}
                hitSlop={6}
                style={{ opacity: canSign ? 1 : 0.45 }}
              >
                <Icon name="smile" size={21} tone="sub" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="画像を送る"
                disabled={!canSign || uploading}
                onPress={attach}
                hitSlop={6}
                style={{ opacity: canSign && !uploading ? 1 : 0.45 }}
              >
                <Icon name="image-plus" size={21} tone="sub" />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="送信"
              disabled={!canSign || sending || !text.trim()}
              onPress={() => send()}
              className="h-[40px] w-[40px] items-center justify-center rounded-full bg-accent"
              style={({ pressed }) => ({ opacity: !canSign || sending || !text.trim() ? 0.4 : pressed ? 0.7 : 1 })}
            >
              <Icon name="send" size={19} tone="panel" />
            </Pressable>
          </View>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
