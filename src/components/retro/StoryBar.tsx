// ストーリーの列（Mac 版のレトロ表示のホームの上）。デスクトップのアイコンのように、写真を大きな四角で並べる。
// まだ見ていない人の写真はオレンジの枠、見終わった人は灰色の枠。自分の欄の「＋」で写真を上げられる
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { gradient } from "@/lib/gradient";
import { displayName } from "@/lib/format";
import { coverOf } from "@/lib/media";
import { usePrefs } from "@/lib/prefs";
import { useAccount } from "@/nostr/account";
import { openStory, storyPeople, useStories, type StoryPerson } from "@/nostr/stories";
import { Avatar } from "../Avatar";
import { DARK, FACE, lightDesk, RAISED, SUNKEN } from "./bevel";
import { DotText } from "./Retro";

const TILE = 92;

function PersonTile({ person, me }: { person: StoryPerson; me: boolean }) {
  const profile = useProfileValue(person.pubkey);
  const desk = usePrefs((s) => s.retroDesk);
  const [hover, setHover] = useState(false);
  const name = me ? "あなた" : displayName(profile, person.pubkey);
  const cover = coverOf(person.items[0].event);
  const onDesk = lightDesk(desk) ? "#000000" : "#ffffff";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}のストーリー、${person.items.length} 枚${person.unseen ? "、まだ見ていません" : ""}`}
      onPress={() => openStory(person.pubkey)}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={{ width: TILE + 12, alignItems: "center", gap: 4 }}
    >
      <View
        style={{
          width: TILE + 8,
          height: TILE + 8,
          padding: 4,
          ...(person.unseen ? gradient("linear-gradient(135deg, #ffb347, #e8601c 55%, #ff5268)") : null),
          backgroundColor: person.unseen ? undefined : FACE,
          boxShadow: person.unseen ? `inset 0 0 0 1px ${DARK}` : RAISED,
          transform: [{ translateY: hover ? -3 : 0 }],
        }}
      >
        <View style={{ flex: 1, backgroundColor: "#ffffff", boxShadow: SUNKEN, padding: 2 }}>
          {cover ? (
            <Image source={cover.url} placeholder={cover.meta?.blurhash ? { blurhash: cover.meta.blurhash } : undefined} style={{ flex: 1 }} contentFit="cover" transition={0} />
          ) : null}
        </View>
        <View style={{ position: "absolute", left: -4, bottom: -4 }}>
          <Avatar pubkey={person.pubkey} size={30} border="panel" />
        </View>
        {person.items.length > 1 ? (
          <View style={{ position: "absolute", right: 6, top: 6, paddingHorizontal: 4, backgroundColor: "rgba(0,0,0,0.6)" }}>
            <DotText style={{ fontSize: 11, color: "#ffffff" }}>{person.items.length}</DotText>
          </View>
        ) : null}
      </View>
      <View style={{ paddingHorizontal: 3, backgroundColor: hover ? "#000080" : "transparent", maxWidth: TILE + 12 }}>
        <DotText numberOfLines={1} style={{ fontSize: 12, color: hover ? "#ffffff" : onDesk }}>
          {name}
        </DotText>
      </View>
    </Pressable>
  );
}

function AddTile() {
  const desk = usePrefs((s) => s.retroDesk);
  const onDesk = lightDesk(desk) ? "#000000" : "#ffffff";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="写真を投稿してストーリーに出す"
      onPress={() => router.push("/compose")}
      style={({ pressed }) => ({ width: TILE + 12, alignItems: "center", gap: 4, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: TILE + 8, height: TILE + 8, alignItems: "center", justifyContent: "center", backgroundColor: FACE, boxShadow: RAISED }}>
        <DotText style={{ fontSize: 36, lineHeight: 40 }}>＋</DotText>
        <DotText style={{ fontSize: 11 }}>写真を上げる</DotText>
      </View>
      <DotText numberOfLines={1} style={{ fontSize: 12, color: onDesk }}>
        ストーリー
      </DotText>
    </Pressable>
  );
}

/** ホームの上のストーリーの列（ストーリーがない人は出さない。自分の欄はいつも出す） */
export function StoryBar() {
  const me = useAccount((s) => s.pubkey);
  const byPerson = useStories((s) => s.byPerson);
  const seen = usePrefs((s) => s.seenStories);
  const people = useMemo(() => storyPeople(byPerson, me, seen), [byPerson, me, seen]);
  const mine = people[0]?.pubkey === me;
  return (
    <ScrollView
      horizontal
      accessibilityLabel="ストーリー"
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 }}
    >
      {mine ? null : <AddTile />}
      {people.map((p) => (
        <PersonTile key={p.pubkey} person={p} me={p.pubkey === me} />
      ))}
    </ScrollView>
  );
}
