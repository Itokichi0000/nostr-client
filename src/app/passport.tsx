// Nostr パスポート：行ったお店・イベントでもらったスタンプ（NIP-58 のバッジ）を集めて、プロフィールに飾る。
// お店・主催者として、自分のスタンプを作って、来てくれた人に渡すこともできる
import { useProfileValue } from "@nostr-dev-kit/react";
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { displayName, pubkeyFromInput } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { awardBadge, createBadge, setBadgeShown, useMyBadgeDefs, useReceivedBadges, type Badge, type Received } from "@/nostr/badges";

function Stamp({ badge, size = 64 }: { badge: Badge; size?: number }) {
  return (
    <View className="items-center justify-center overflow-hidden rounded-full bg-soft" style={{ width: size, height: size, borderWidth: 2, borderStyle: "dashed", borderColor: "rgba(255,122,47,0.6)" }}>
      {badge.thumb || badge.image ? (
        <Image source={{ uri: badge.thumb ?? badge.image }} style={{ width: size - 10, height: size - 10, borderRadius: size }} contentFit="cover" />
      ) : (
        <Icon name="award" size={size * 0.45} tone="accent" />
      )}
    </View>
  );
}

function ReceivedCard({ r, shown, onToggle }: { r: Received; shown: boolean; onToggle: () => void }) {
  const issuer = useProfileValue(r.badge.issuer);
  const d = new Date((r.award.created_at ?? 0) * 1000);
  return (
    <View className="w-[47%] items-center gap-[6px] rounded-[18px] border border-line bg-panel px-[8px] py-[12px]" accessibilityLabel={`スタンプ：${r.badge.name}`}>
      <Stamp badge={r.badge} />
      <Txt className="text-center text-[13.5px] font-bold" numberOfLines={2}>
        {r.badge.name}
      </Txt>
      <Txt tone="sub" className="text-center text-[11px]" numberOfLines={1}>
        {displayName(issuer, r.badge.issuer)} · {d.getMonth() + 1}/{d.getDate()}
      </Txt>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: shown }}
        accessibilityLabel={`${r.badge.name} をプロフィールに飾る`}
        onPress={onToggle}
        className={`rounded-full px-[10px] py-[4px] ${shown ? "bg-accent" : "bg-chip"}`}
      >
        <Txt tone={shown ? "panel" : "sub"} className="text-[11.5px] font-bold">
          {shown ? "飾っている" : "飾る"}
        </Txt>
      </Pressable>
    </View>
  );
}

function GiveForm({ badge, onDone }: { badge: Badge; onDone: () => void }) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-[6px] rounded-[16px] bg-soft p-[10px]">
      <TextField value={input} onChangeText={setInput} placeholder="渡す人の npub（QR を読み取って貼る）" accessibilityLabel="渡す人の npub" autoCapitalize="none" />
      <Button
        variant="primary"
        icon="award"
        label={busy ? "渡しています…" : "スタンプを渡す"}
        disabled={busy}
        onPress={async () => {
          const pks = input
            .split(/[\s,、]+/)
            .map((x) => pubkeyFromInput(x))
            .filter((x): x is string => !!x);
          if (pks.length === 0) {
            toast("npub の形で入れてください", "error");
            return;
          }
          setBusy(true);
          try {
            await awardBadge(badge, pks);
            feedback.sent();
            toast(`${pks.length} 人に「${badge.name}」を渡しました`);
            setInput("");
            onDone();
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          } finally {
            setBusy(false);
          }
        }}
      />
    </View>
  );
}

function MakeForm({ onDone }: { onDone: () => void }) {
  const server = usePrefs((s) => s.mediaServer);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <View className="gap-[8px] rounded-[18px] bg-soft p-[12px]">
      <Txt className="text-[13px] font-bold">スタンプを作る</Txt>
      <View className="flex-row items-center gap-[10px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="スタンプの絵を選ぶ"
          onPress={async () => {
            try {
              const img = (await pickMedia()).find((m) => m.mime.startsWith("image/"));
              if (!img) return;
              setBusy("絵を置いています…");
              setImage((await uploadMedia(img, server)).url);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(null);
            }
          }}
          className="h-[64px] w-[64px] items-center justify-center overflow-hidden rounded-full bg-panel"
        >
          {image ? <Image source={{ uri: image }} style={{ width: 64, height: 64 }} contentFit="cover" /> : <Icon name="image-plus" size={22} tone="accent" />}
        </Pressable>
        <View className="flex-1 gap-[6px]">
          <TextField value={name} onChangeText={setName} placeholder="名前（例：のろし珈琲 来店）" accessibilityLabel="スタンプの名前" maxLength={60} />
        </View>
      </View>
      <TextField value={description} onChangeText={setDescription} placeholder="説明（なくてもよい）" accessibilityLabel="スタンプの説明" maxLength={300} />
      <Button
        variant="primary"
        icon="plus"
        label={busy ?? "作る"}
        disabled={!!busy}
        onPress={async () => {
          setBusy("作っています…");
          try {
            await createBadge(name, description, image);
            feedback.sent();
            toast("スタンプを作りました");
            onDone();
          } catch (e) {
            toast(e instanceof Error ? e.message : String(e), "error");
          } finally {
            setBusy(null);
          }
        }}
      />
    </View>
  );
}

export default function PassportScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [nonce, setNonce] = useState(0);
  const received = useReceivedBadges(me, nonce);
  const mine = useMyBadgeDefs(me, nonce);
  const [making, setMaking] = useState(false);
  const [giving, setGiving] = useState<string | null>(null);
  const [shownLocal, setShownLocal] = useState<Record<string, boolean>>({});

  const toggle = async (r: Received) => {
    if (!canSign) {
      toast("署名方式でログインすると飾れます", "error");
      return;
    }
    const on = !(shownLocal[r.badge.coord] ?? received.shown.has(r.badge.coord));
    setShownLocal((s) => ({ ...s, [r.badge.coord]: on }));
    try {
      await setBadgeShown(received.profileList, r, on);
      feedback.tap();
      setNonce((n) => n + 1);
    } catch (e) {
      setShownLocal((s) => ({ ...s, [r.badge.coord]: !on }));
      toast(e instanceof Error ? e.message : String(e), "error");
    }
  };

  return (
    <ScreenFrame>
      <Window title="パスポート" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 14 }}>
          <View className="items-center gap-[6px] rounded-[22px] bg-soft px-[14px] py-[16px]">
            <Icon name="passport" size={30} tone="accent" />
            <Txt round className="text-[22px]">
              {received.list.length} 個のスタンプ
            </Txt>
            <Txt tone="sub" className="text-center text-[12.5px] leading-[19px]">
              行ったお店・イベントでもらったスタンプ（NIP-58 のバッジ）。プロフィールに飾れます。もらうときは、マイページの QR を見せてください
            </Txt>
          </View>
          {received.loading ? (
            <SkeletonRows count={2} />
          ) : received.list.length === 0 ? (
            <EmptyState title="まだスタンプがありません" body="お店やイベントで、QR を見せてスタンプをもらいましょう" />
          ) : (
            <View className="flex-row flex-wrap justify-between gap-y-[10px]">
              {received.list.map((r) => (
                <ReceivedCard key={r.award.id} r={r} shown={shownLocal[r.badge.coord] ?? received.shown.has(r.badge.coord)} onToggle={() => void toggle(r)} />
              ))}
            </View>
          )}
          {canSign ? (
            <View className="gap-[10px] pt-[6px]">
              <Txt className="text-[14px] font-bold">お店・主催者として渡す</Txt>
              {mine.list.map((b) => (
                <View key={b.coord} className="gap-[8px] rounded-[18px] border border-line bg-panel p-[10px]">
                  <View className="flex-row items-center gap-[10px]">
                    <Stamp badge={b} size={44} />
                    <View className="flex-1">
                      <Txt className="text-[14px] font-bold" numberOfLines={1}>
                        {b.name}
                      </Txt>
                      {b.description ? (
                        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                          {b.description}
                        </Txt>
                      ) : null}
                    </View>
                    <Button size="sm" icon="award" label="渡す" accessibilityLabel={`「${b.name}」を渡す`} onPress={() => setGiving((g) => (g === b.coord ? null : b.coord))} />
                  </View>
                  {giving === b.coord ? <GiveForm badge={b} onDone={() => setGiving(null)} /> : null}
                </View>
              ))}
              {making ? (
                <MakeForm
                  onDone={() => {
                    setMaking(false);
                    setNonce((n) => n + 1);
                  }}
                />
              ) : (
                <Button variant="accent" icon="plus" label="スタンプを作る" onPress={() => setMaking(true)} />
              )}
            </View>
          ) : null}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
