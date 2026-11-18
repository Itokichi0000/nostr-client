// パソコン通信モード（modePasocom）：黒い地に緑（または琥珀）の等幅の文字だけ。「No.0123 名前 26/11/17 12:34」の見出しと本文。
// 色は着せ替えでなく、このモードの中だけのもの（文字が読める濃さ）。新しい書き込みが上。番号は出している中の古いものから 1。押すとスレッド
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { memo, useMemo } from "react";
import { FlatList, Platform, Pressable, Text, View } from "react-native";

import { t } from "@/i18n";
import { usePlayOpt, setPlayOpt } from "@/lib/play/opts";
import { FONT_MONO } from "@/theme/fonts";
import { registerViewMode, type ViewModeProps } from "../registry";
import { useLiveFeed } from "../modes2Feed";
import { modeText, openThread, useModeNotes, useName } from "../modeFeed";
import { numberOldestFirst, pasocomDate, pasocomNo } from "../modesMath";

/** モードの中だけの色（黒い地に緑・琥珀。どちらも 7:1 より濃い差） */
const SCREEN = { bg: "#000000", green: "#33ff66", amber: "#ffb000", dim: { green: "#1f9c3e", amber: "#a87400" } } as const; // i18n-ignore
type Ink = "green" | "amber";

const WRAP = Platform.OS === "web" ? ({ overflowWrap: "anywhere", wordBreak: "break-word" } as object) : null;

type Post = { event: NDKEvent; no: number };

const PostRow = memo(function PostRow({ post, ink }: { post: Post; ink: Ink }) {
  const name = useName(post.event.pubkey);
  const color = SCREEN[ink];
  const mono = { fontFamily: FONT_MONO, color, fontSize: 14, lineHeight: 20 };
  return (
    <Pressable
      testID="mode-pasocom-post"
      accessibilityRole="link"
      accessibilityLabel={t("{no}：{name}。押すと投稿へ", { no: pasocomNo(post.no), name })}
      onPress={() => openThread(post.event.id)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingHorizontal: 12, paddingVertical: 8 })}
    >
      <Text style={[mono, { fontWeight: "700" }]} numberOfLines={1}>
        {`${pasocomNo(post.no)}  ${name}  ${pasocomDate(post.event.created_at ?? 0)}`}
      </Text>
      <Text style={[mono, WRAP]}>{modeText(post.event)}</Text>
      <Text style={[mono, { color: SCREEN.dim[ink] }]} numberOfLines={1} accessible={false}>
        {"----------------------------------------"}
      </Text>
    </Pressable>
  );
});

function PasocomMode({ feed }: ViewModeProps) {
  // 開いているあいだも新着を入れる（タイムラインは外れるときに feed を止めるので、そのままだと新着が溜まるだけだった）
  useLiveFeed(feed);
  const ink: Ink = usePlayOpt<string>("modePasocom", "ink", "green") === "amber" ? "amber" : "green";
  const { shown, more } = useModeNotes(feed, { step: 40 });
  const list = useMemo<Post[]>(() => {
    const no = numberOldestFirst(shown.map((e) => e.id));
    return shown.map((e) => ({ event: e, no: no.get(e.id) ?? 0 }));
  }, [shown]);
  const color = SCREEN[ink];
  const mono = { fontFamily: FONT_MONO, color, fontSize: 14, lineHeight: 20 };
  const header = (
    <View style={{ paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, gap: 6 }}>
      <Text style={[mono, { fontWeight: "700" }]}>{"*** NOROSHI-NET ***"}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={mono}>{t("文字の色：")}</Text>
        {(["green", "amber"] as const).map((c) => (
          <Pressable
            key={c}
            accessibilityRole="radio"
            accessibilityLabel={t("文字の色：{name}", { name: c === "green" ? t("緑") : t("琥珀") })}
            accessibilityState={{ checked: ink === c }}
            aria-checked={ink === c}
            onPress={() => setPlayOpt("modePasocom", "ink", c)}
            hitSlop={8}
            style={{ borderWidth: 1, borderColor: SCREEN[c], paddingHorizontal: 8, paddingVertical: 2, backgroundColor: ink === c ? SCREEN[c] : "transparent" }}
          >
            <Text style={[mono, { color: ink === c ? SCREEN.bg : SCREEN[c] }]}>{c === "green" ? t("緑") : t("琥珀")}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[mono, { color: SCREEN.dim[ink] }]}>{t("新しい書き込みから表示します。番号を押すと読めます")}</Text>
    </View>
  );
  return (
    <FlatList
      testID="mode-pasocom"
      style={{ backgroundColor: SCREEN.bg }}
      data={list}
      keyExtractor={(p) => p.event.id}
      renderItem={({ item }) => <PostRow post={item} ink={ink} />}
      ListHeaderComponent={header}
      contentContainerStyle={{ paddingBottom: 100 }}
      onEndReached={more}
      onEndReachedThreshold={1.5}
      ListEmptyComponent={<Text style={[mono, { padding: 12 }]}>{feed.eose ? t("書き込みはありません") : t("接続中...")}</Text>}
    />
  );
}

registerViewMode({ id: "pasocom", label: "パソコン通信モード", icon: "server", play: "modePasocom", Component: PasocomMode }); // i18n-ignore
