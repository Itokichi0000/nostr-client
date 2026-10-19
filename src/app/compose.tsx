import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";

import { Button } from "@/components/Button";
import { DashedLine } from "@/components/DashedLine";
import { NoteBody } from "@/components/note/NoteRow";
import { PathBar } from "@/components/PathBar";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { announce, feedback } from "@/lib/feedback";
import { publishNote } from "@/nostr/actions";
import { useNote } from "@/nostr/eventCache";
import { FONT_DOT } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";

/** 投稿作成（新規・返信）。@npub1… や nostr:npub1… でメンションできる */
export default function ComposeScreen() {
  const { colors } = useTheme();
  const params = useLocalSearchParams<{ reply?: string; text?: string }>();
  const replyTo = useNote(params.reply);
  const [text, setText] = useState(params.text ?? "");
  const [busy, setBusy] = useState(false);
  const isReply = !!params.reply;

  const submit = async () => {
    if (!text.trim() || busy) return;
    if (isReply && !replyTo) return;
    setBusy(true);
    try {
      await publishNote(text, replyTo ?? undefined);
      feedback.sent();
      announce(isReply ? "返信しました" : "投稿しました");
      router.back();
    } catch (e) {
      feedback.error();
      Alert.alert("送信できませんでした", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <PathBar path={["home.feed", isReply ? "reply.note" : "new.note"]} back="やめる" />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <Window title={isReply ? "reply.note" : "new.note"} status={isReply ? "↩ reply" : "■ draft"}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
            {isReply ? (
              <>
                <View className="bg-grid p-[12px]">
                  {replyTo ? (
                    <NoteBody event={replyTo} showStats={false} />
                  ) : (
                    <Txt tone="dim" className="text-[12px]">
                      {replyTo === null ? "[ 返信先が見つかりません ]" : "> loading_"}
                    </Txt>
                  )}
                </View>
                <DashedLine />
              </>
            ) : null}
            <View className="flex-1 flex-row gap-[6px] p-[12px]">
              <Txt tone="encre" accessible={false} className="pt-[2px]">
                {">"}
              </Txt>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={isReply ? "reply_" : "note_"}
                placeholderTextColor={colors.dim}
                selectionColor={colors.encre}
                accessibilityLabel={isReply ? "返信の本文" : "投稿の本文"}
                multiline
                autoFocus
                textAlignVertical="top"
                style={{
                  flex: 1,
                  minHeight: 160,
                  color: colors.creme,
                  fontFamily: FONT_DOT,
                  fontSize: 15,
                  lineHeight: 24,
                  padding: 0,
                  outlineWidth: 0,
                }}
              />
            </View>
          </ScrollView>
          <View className="flex-row items-center justify-between border-t-[3px] border-encre p-[10px]">
            <Txt tone="dim" className="text-[11px]">
              {text.length} chars · @npub1… でメンション
            </Txt>
            <Button
              label={busy ? "sending…" : isReply ? "reply" : "post"}
              variant="primary"
              size="lg"
              disabled={busy || !text.trim() || (isReply && !replyTo)}
              onPress={submit}
            />
          </View>
        </Window>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
