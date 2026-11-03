// 公開のチャンネル（NIP-28）：だれでも読めて書ける、話題ごとのおしゃべりの部屋。入っているもの・にぎやかなもの・新しいもの・さがす
import { router } from "expo-router";
import { Image } from "expo-image";
import { useState } from "react";
import { FlatList, Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { createChannel, localJoined, useChannelDirectory, useMyChannels, useWatchMyChannels, type Channel, type ChannelMode } from "@/nostr/channels28";

const TABS: { id: ChannelMode; label: string }[] = [
  { id: "joined", label: "入っている" },
  { id: "active", label: "にぎやか" },
  { id: "new", label: "新しい" },
  { id: "search", label: "さがす" },
];

function ChannelRow({ c, recent, joined }: { c: Channel; recent: number; joined: boolean }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`チャンネル ${c.name}${joined ? "（入っている）" : ""}`}
      onPress={() => router.push(`/channel/${c.id}`)}
      className="flex-row items-center gap-[12px] rounded-[18px] border border-line bg-panel px-[12px] py-[10px]"
      style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
    >
      <View className="h-[44px] w-[44px] items-center justify-center overflow-hidden rounded-[14px] bg-soft">
        {c.picture ? <Image source={c.picture} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="megaphone" size={20} tone="accent" />}
      </View>
      <View className="flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Txt className="shrink text-[15px] font-bold" numberOfLines={1}>
            {c.name}
          </Txt>
          {joined ? (
            <View className="rounded-full bg-soft px-[7px] py-[1px]">
              <Txt tone="accent" className="text-[10.5px] font-bold">
                入っている
              </Txt>
            </View>
          ) : null}
        </View>
        {c.about ? (
          <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
            {c.about}
          </Txt>
        ) : null}
        {recent > 0 ? (
          <Txt tone="sub" className="text-[11px]">
            この 3 日で {recent} 件の発言
          </Txt>
        ) : null}
      </View>
      <Icon name="chevron-right" size={16} tone="sub" />
    </Pressable>
  );
}

function CreateForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
      <Txt className="text-[13px] font-bold">新しいチャンネル</Txt>
      <TextField
        value={name}
        // 字数で切る前に秘密鍵を見る（入力欄の maxLength で切られると、秘密鍵の形でなくなり見つけられない）
        onChangeText={(t) => {
          if (!stopIfSecret(t)) setName([...t].slice(0, 60).join(""));
        }}
        placeholder="チャンネルの名前"
        accessibilityLabel="チャンネルの名前"
      />
      <TextField value={about} onChangeText={setAbout} placeholder="どんな話をするところか（なくてもよい）" accessibilityLabel="チャンネルの説明" maxLength={400} />
      <Txt tone="sub" className="text-[11.5px] leading-[17px]">
        チャンネルは公開です。だれでも読めて、書けます
      </Txt>
      <View className="flex-row gap-[8px]">
        <Button label="やめる" onPress={onDone} disabled={busy} />
        <Button
          variant="primary"
          icon="plus"
          label={busy ? "作っています…" : "作る"}
          disabled={busy}
          onPress={async () => {
            // 名前・説明は公開される。秘密鍵が入っていたら作らない
            if (stopIfSecret(name, about)) return;
            setBusy(true);
            try {
              const ch = await createChannel(name, about);
              feedback.sent();
              onDone();
              router.push(`/channel/${ch.id}`);
            } catch (e) {
              feedback.error();
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </View>
  );
}

/** 入っているチャンネルがまだないとき（毎回新しい [] を返すと、置き場から読むたびに違う値になり、描き直しが止まらない） */
const NO_CHANNELS: string[] = [];

export default function ChannelsScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  useWatchMyChannels(me);
  const joined = useMyChannels((s) => (s.owner === me ? s.ids : NO_CHANNELS));
  const [tab, setTab] = useState<ChannelMode>(() => (localJoined(me).length > 0 ? "joined" : "active"));
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const { items, loading } = useChannelDirectory(tab, query, joined);
  const joinedSet = new Set(joined);
  return (
    <ScreenFrame>
      <Window
        title="チャンネル"
        onClose={goBack}
        right={
          <Button
            label="作る"
            accessibilityLabel="チャンネルを作る"
            icon="plus"
            size="sm"
            variant="accent"
            onPress={() => {
              if (!canSign) return explainReadonly();
              setCreating(true);
            }}
          />
        }
      >
        <FlatList
          data={items}
          keyExtractor={(i) => i.channel.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ padding: 14, gap: 8 }}
          ListHeaderComponent={
            <View className="gap-[10px] pb-[4px]">
              <Txt tone="sub" className="text-[12.5px] leading-[19px]">
                だれでも読めて書ける、公開のおしゃべりの部屋（NIP-28）。グループ（NIP-29）とちがい、いつものリレーに置かれます
              </Txt>
              {creating ? <CreateForm onDone={() => setCreating(false)} /> : null}
              <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 6 }}>
                {TABS.map((t) => (
                  <Button
                    key={t.id}
                    size="sm"
                    label={t.label}
                    variant={t.id === tab ? "selected" : "outline"}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: t.id === tab }}
                    onPress={() => {
                      feedback.tap();
                      setTab(t.id);
                    }}
                  />
                ))}
              </ScrollView>
              {tab === "search" ? (
                <TextField value={query} onChangeText={setQuery} placeholder="チャンネルの名前・説明" accessibilityLabel="チャンネルを検索" returnKeyType="search" />
              ) : null}
            </View>
          }
          renderItem={({ item }) => <ChannelRow c={item.channel} recent={item.recent} joined={joinedSet.has(item.channel.id)} />}
          ListEmptyComponent={
            loading && tab !== "joined" ? (
              <SkeletonRows count={3} />
            ) : (
              <EmptyState
                title={tab === "joined" ? "まだ入っているチャンネルはありません" : tab === "search" && !query.trim() ? "言葉を入れてさがします" : "チャンネルが見つかりません"}
                body={tab === "joined" ? "「にぎやか」「新しい」から、気になるチャンネルを開いて「入る」を押すと、ここに並びます" : undefined}
              />
            )
          }
        />
      </Window>
    </ScreenFrame>
  );
}
