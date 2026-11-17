// ターミナルモード（modeTerminal）：「$ tail -f home.feed」風に流れる行（新しいものが下）と、下のコマンドの入力欄。
// コマンド：post 本文（確かめてから投稿。秘密鍵が入っていたら止める）・like 番号（いつものリアクション）・open 番号（スレッド）・help・clear。
// Zap のコマンドは入れない（お金が動くため）。色はこのモードの中だけのもの（黒い地に明るい灰色）
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, Text, TextInput, View } from "react-native";

import { explainReadonly, runAction, toggleQuickReaction } from "@/components/note/noteMenu";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { stopIfSecret } from "@/lib/secretGuard";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { useCanSign } from "@/nostr/account";
import { publishNote } from "@/nostr/actions";
import { FONT_MONO } from "@/theme/fonts";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { numberOldestFirst, parseTerminal } from "../modesMath";

const SCREEN = { bg: "#0b0d0e", fg: "#d7dde0", dim: "#7d8a91", prompt: "#5af78e", name: "#57c7ff", err: "#ff6e67" } as const;
const MONO = { fontFamily: FONT_MONO, fontSize: 13, lineHeight: 19 } as const;
const WRAP = Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as object) : null;
/** 出力の行を覚えておく数 */
const MAX_OUT = 40;

type Line = { event: NDKEvent; no: number };
type Out = { text: string; tone: "fg" | "dim" | "err" | "ok" };

const pad3 = (n: number) => String(n).padStart(3, "0");
const hhmm = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

const FeedLine = memo(function FeedLine({ line }: { line: Line }) {
  const name = useName(line.event.pubkey);
  const text = modeText(line.event).split("\n").filter(Boolean).join(" ⏎ ");
  return (
    <Pressable
      testID="mode-terminal-line"
      accessibilityRole="link"
      accessibilityLabel={t("[{no}] {name}。押すと投稿へ", { no: pad3(line.no), name })}
      onPress={() => openThread(line.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingHorizontal: 10, paddingVertical: 2 })}
    >
      <Text style={[MONO, { color: SCREEN.fg }, WRAP]}>
        <Text style={{ color: SCREEN.dim }}>{`[${pad3(line.no)}] ${hhmm(line.event.created_at ?? 0)} `}</Text>
        <Text style={{ color: SCREEN.name }}>{name}</Text>
        <Text style={{ color: SCREEN.dim }}>{"> "}</Text>
        {text}
      </Text>
    </Pressable>
  );
});

function TerminalMode({ feed, feedId }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const canSign = useCanSign();
  // キーボードが出たら、入力欄をその上に（出ていないときは、下のメニューと投稿ボタンの分をあける）
  const keyboard = useKeyboardInset();
  const { shown, more } = useModeNotes(feed, { step: 60 });
  const [input, setInput] = useState("");
  const [out, setOut] = useState<Out[]>(() => [{ text: t("help でコマンドの一覧"), tone: "dim" }]);
  const lines = useMemo<Line[]>(() => {
    const no = numberOldestFirst(shown.map((e) => e.id));
    return shown.map((e) => ({ event: e, no: no.get(e.id) ?? 0 }));
  }, [shown]);
  const print = (...rows: Out[]) => setOut((o) => [...o, ...rows].slice(-MAX_OUT));
  const byNo = (n: number) => lines.find((l) => l.no === n)?.event;

  const run = () => {
    const raw = input;
    setInput("");
    const c = parseTerminal(raw);
    if (c.cmd === "empty") return;
    // 打った文は出力に残す（post の本文に秘密鍵が入っていたら、出力にも残さない）
    if (c.cmd !== "post") print({ text: `$ ${raw.trim()}`, tone: "fg" });
    switch (c.cmd) {
      case "help":
        print(
          { text: t("post <本文>   投稿する（送る前に確かめます）"), tone: "dim" },
          { text: t("like <番号>   いいね（もう一度で取り消し）"), tone: "dim" },
          { text: t("open <番号>   投稿を開く"), tone: "dim" },
          { text: t("clear         出力を消す"), tone: "dim" },
          { text: t("Zap はここではできません（投稿を開いて ⚡ から）"), tone: "dim" },
        );
        return;
      case "clear":
        setOut([]);
        return;
      case "open": {
        const e = byNo(c.n);
        if (!e) return print({ text: t("[{no}] は見つかりません", { no: pad3(c.n) }), tone: "err" });
        openThread(e.id);
        return;
      }
      case "like": {
        const e = byNo(c.n);
        if (!e) return print({ text: t("[{no}] は見つかりません", { no: pad3(c.n) }), tone: "err" });
        if (!canSign) return explainReadonly();
        toggleQuickReaction(e);
        print({ text: t("[{no}] にリアクションしました", { no: pad3(c.n) }), tone: "ok" });
        return;
      }
      case "post": {
        if (stopIfSecret(c.text)) {
          print({ text: t("秘密鍵が入っていたので送りませんでした"), tone: "err" });
          return;
        }
        print({ text: `$ post ${c.text}`, tone: "fg" });
        if (!canSign) return explainReadonly();
        Alert.alert(t("この文で投稿しますか？"), c.text, [
          { text: t("やめる"), style: "cancel", onPress: () => print({ text: t("やめました"), tone: "dim" }) },
          {
            text: t("投稿する"),
            onPress: () =>
              runAction(
                async () => {
                  await publishNote(c.text);
                  print({ text: t("投稿しました"), tone: "ok" });
                },
                null,
                undefined,
                { onFail: () => print({ text: t("投稿できませんでした"), tone: "err" }) },
              ),
          },
        ]);
        return;
      }
      case "bad":
        print({ text: c.usage ? t("使い方：{usage}", { usage: c.usage }) : t("{name}: コマンドが見つかりません（help で一覧）", { name: c.name }), tone: "err" });
        return;
    }
  };

  const tone = (o: Out) => (o.tone === "err" ? SCREEN.err : o.tone === "ok" ? SCREEN.prompt : o.tone === "dim" ? SCREEN.dim : SCREEN.fg);
  return (
    <View testID="mode-terminal" style={{ flex: 1, backgroundColor: SCREEN.bg }}>
      <FlatList
        inverted
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={lines}
        keyExtractor={(l) => l.event.id}
        renderItem={({ item }) => <FeedLine line={item} />}
        onEndReached={more}
        onEndReachedThreshold={1.5}
        contentContainerStyle={{ paddingVertical: 6 }}
        ListFooterComponent={<Text style={[MONO, { color: SCREEN.prompt, paddingHorizontal: 10, paddingVertical: 4 }]}>{`$ tail -f ${feedId}.feed`}</Text>}
      />
      <View style={{ borderTopWidth: 1, borderColor: "#22292d", paddingHorizontal: 10, paddingTop: 4, paddingBottom: keyboard > 0 ? keyboard + 8 : 96 }}>
        {out.slice(-6).map((o, i) => (
          <Text key={`${out.length}-${i}`} testID="mode-terminal-out" style={[MONO, { color: tone(o) }, WRAP]}>
            {o.text}
          </Text>
        ))}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={[MONO, { color: SCREEN.prompt }]}>{"$"}</Text>
          <TextInput
            testID="mode-terminal-input"
            accessibilityLabel={t("コマンド")}
            value={input}
            onChangeText={setInput}
            onSubmitEditing={run}
            submitBehavior="submit"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            placeholder={t("help")}
            placeholderTextColor={SCREEN.dim}
            underlineColorAndroid="transparent"
            returnKeyType="send"
            style={[MONO, { flex: 1, color: SCREEN.fg, paddingVertical: 6 }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
          />
        </View>
      </View>
    </View>
  );
}

registerViewMode({ id: "terminal", label: "ターミナルモード", icon: "edit", play: "modeTerminal", Component: TerminalMode }); // i18n-ignore
