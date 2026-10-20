import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";

import { Button } from "@/components/Button";
import { Gallery } from "@/components/note/Gallery";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Tag } from "@/components/Tag";
import { BodyText, Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { announce, feedback } from "@/lib/feedback";
import { clockTime, displayName, pubkeyFromInput } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { markRead, sendDm, useDmStore } from "@/nostr/dm/store";
import type { DmMessage } from "@/nostr/dm/types";
import { FONT_DOT } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { goBack } from "@/lib/nav";

type Row = { kind: "date"; key: string; label: string } | { kind: "msg"; key: string; m: DmMessage };

function dateLabel(unix: number) {
  const d = new Date(unix * 1000);
  return `── ${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")} ──`;
}

const EMPTY: DmMessage[] = [];

const IMAGE_URL = /https?:\/\/[^\s<>"]+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s<>"]*)?/gi;

function Bubble({ m, mine, peerName }: { m: DmMessage; mine: boolean; peerName: string }) {
  const { colors } = useTheme();
  // 画像の URL は吹き出しの下に画像として出す
  const images = m.content.match(IMAGE_URL) ?? [];
  const body = images.length > 0 ? m.content.replace(IMAGE_URL, "").trim() : m.content;
  return (
    <View
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: "80%",
        alignItems: mine ? "flex-end" : "flex-start",
      }}
      className="gap-[3px]"
    >
      <View className="flex-row items-center gap-[6px]">
        {m.proto === "nip04" ? <Tag kind="legacy" label="NIP-04" size={9} /> : null}
        <Txt tone="dim" className="text-[11px]">
          {mine ? "you" : peerName} · {clockTime(m.createdAt)}
        </Txt>
      </View>
      {body ? (
        <Pressable
          onLongPress={() => Clipboard.setStringAsync(m.content).then(() => toast("コピーしました"))}
          delayLongPress={350}
          accessibilityHint="長押しでコピー"
          style={
            mine
              ? {
                  backgroundColor: colors.encre,
                  boxShadow: `4px 4px 0 ${colors.rouille}`,
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                }
              : {
                  backgroundColor: colors.grid,
                  borderWidth: 2,
                  borderColor: colors.line,
                  paddingVertical: 8,
                  paddingHorizontal: 10,
                }
          }
        >
          <BodyText tone={mine ? "papier" : "creme"}>{body}</BodyText>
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
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const mediaServer = usePrefs((s) => s.mediaServer);
  const listRef = useRef<FlatList<Row>>(null);

  // 開いている間は新着の触覚を鳴らさず、既読にする
  useEffect(() => {
    useDmStore.setState({ activePeer: peer });
    return () => useDmStore.setState({ activePeer: null });
  }, [peer]);
  useEffect(() => {
    markRead(peer);
  }, [peer, messages.length]);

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

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await sendDm(peer, body);
      setText("");
      feedback.sent();
      announce("送信しました");
    } catch (e) {
      feedback.error();
      Alert.alert("送信できませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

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
      <PathBar path={["dm.enc", peerName]} back="一覧" />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window title={peerName} onClose={goBack} status="■ encrypted">
          <FlatList
            ref={listRef}
            data={rows}
            inverted
            keyExtractor={(r) => r.key}
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 14, gap: 12 }}
            renderItem={({ item }) =>
              item.kind === "date" ? (
                <Txt tone="dim" className="self-center text-[11px]">
                  {item.label}
                </Txt>
              ) : (
                <Bubble m={item.m} mine={item.m.sender === me} peerName={peerName} />
              )
            }
            ListEmptyComponent={
              <Txt tone="dim" className="self-center text-[12px]">
                {canSign ? "最初のメッセージを送ってみましょう" : "DM は署名方式でログインすると使えます"}
              </Txt>
            }
          />
          <View className="flex-row gap-[8px] border-t-[3px] border-encre p-[10px]">
            <View className="h-[44px] flex-1 flex-row items-center gap-[6px] border-2 border-line bg-bg-lo px-[10px]">
              <Txt tone="encre" accessible={false}>
                {">"}
              </Txt>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder="message_"
                placeholderTextColor={colors.dim}
                selectionColor={colors.encre}
                accessibilityLabel="メッセージ"
                editable={canSign}
                returnKeyType="send"
                onSubmitEditing={send}
                style={{
                  flex: 1,
                  minWidth: 0,
                  color: colors.creme,
                  fontFamily: FONT_DOT,
                  fontSize: 14,
                  padding: 0,
                  outlineWidth: 0,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="画像を送る"
                disabled={!canSign || uploading}
                onPress={attach}
                hitSlop={8}
                style={{ opacity: canSign && !uploading ? 1 : 0.45 }}
              >
                <Icon name="image-plus" size={18} tone={uploading ? "dim" : "encre"} />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Zapを送る"
              disabled={!canSign}
              onPress={() => router.push({ pathname: "/zap", params: { pubkey: peer } })}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderWidth: 2,
                borderColor: colors.encre,
                backgroundColor: pressed ? colors.encre : "transparent",
                alignItems: "center",
                justifyContent: "center",
                opacity: canSign ? 1 : 0.45,
              })}
            >
              {({ pressed }) => <Icon name="zap" size={24} tone={pressed ? "papier" : "encre"} />}
            </Pressable>
            <Button
              label={sending ? "…" : "send"}
              variant="primary"
              size="lg"
              disabled={!canSign || sending || !text.trim()}
              onPress={send}
            />
          </View>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
