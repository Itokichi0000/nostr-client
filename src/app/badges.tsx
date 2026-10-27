// バッジを作って贈る（NIP-58）：自分のバッジ（kind 30009）を作り、フォローの人や npub の人に贈る（kind 8）。
// もらったバッジを飾る・並べるのはプロフィールの編集
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { BadgeArt } from "@/components/ProfileBadges";
import { ScreenFrame } from "@/components/ScreenFrame";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { pubkeyFromInput } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { pickMedia, uploadMedia } from "@/lib/upload";
import { useAccount, useCanSign } from "@/nostr/account";
import { awardBadge, createBadge, useAwardedTo, useMyBadgeDefs, type Badge } from "@/nostr/badges";

/** 一度に贈れる人数（1 つの kind 8 の p タグ） */
const MAX_AWARD = 50;

function MakeForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const server = usePrefs((s) => s.mediaServer);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <View className="gap-[10px] rounded-[18px] border border-line bg-panel p-[14px]">
      <Txt round className="text-[15px]">
        新しいバッジ
      </Txt>
      <View className="flex-row items-center gap-[12px]">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="バッジの絵を選ぶ"
          onPress={async () => {
            try {
              const img = (await pickMedia({ crop: [1, 1] })).find((m) => m.mime.startsWith("image/"));
              if (!img) return;
              setBusy("絵を置いています…");
              setImage((await uploadMedia(img, server, { aspect: 1, maxWidth: 1024 })).url);
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(null);
            }
          }}
          className="items-center justify-center"
        >
          <BadgeArt badge={{ image }} size={72} />
          <View className="absolute bottom-[-4px] right-[-4px] h-[26px] w-[26px] items-center justify-center rounded-full bg-accent">
            <Icon name="image-plus" size={13} tone="panel" />
          </View>
        </Pressable>
        <View className="flex-1 gap-[6px]">
          <TextField value={name} onChangeText={setName} placeholder="名前（例：のろし会 参加）" accessibilityLabel="バッジの名前" maxLength={60} />
          <Txt tone="sub" className="text-[11.5px]">
            絵は正方形に切り取ります（なくてもかまいません）
          </Txt>
        </View>
      </View>
      <TextField value={description} onChangeText={setDescription} placeholder="説明（なくてもよい）" accessibilityLabel="バッジの説明" maxLength={300} multiline className="min-h-[64px]" />
      <View className="flex-row justify-end gap-[8px]">
        <Button label="やめる" onPress={onCancel} />
        <Button
          variant="primary"
          icon="award"
          label={busy ?? "作る"}
          disabled={!!busy}
          onPress={async () => {
            setBusy("作っています…");
            try {
              await createBadge(name, description, image);
              feedback.sent();
              toast("バッジを作りました");
              onDone();
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), "error");
            } finally {
              setBusy(null);
            }
          }}
        />
      </View>
    </View>
  );
}

function MyBadge({ badge, given, onGive }: { badge: Badge; given: number; onGive: (people: string[]) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const give = async (people: string[]) => {
    if (people.length === 0) return;
    setBusy(true);
    try {
      await onGive(people);
      setInput("");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-[10px] rounded-[18px] border border-line bg-panel p-[12px]">
      <View className="flex-row items-center gap-[12px]">
        <BadgeArt badge={badge} size={52} />
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
            {badge.name}
          </Txt>
          {badge.description ? (
            <Txt tone="sub" className="text-[12px]" numberOfLines={2}>
              {badge.description}
            </Txt>
          ) : null}
          <Txt tone="sub" className="text-[11.5px]">
            {given > 0 ? `${given} 人に贈りました` : "まだだれにも贈っていません"}
          </Txt>
        </View>
        <Button size="sm" icon="award" label="贈る" accessibilityLabel={`「${badge.name}」を贈る`} onPress={() => setOpen(!open)} />
      </View>
      {open ? (
        <View className="gap-[8px] rounded-[14px] bg-soft p-[10px]">
          <Button variant="primary" icon="users" label={busy ? "贈っています…" : "フォローの人から選ぶ"} disabled={busy} onPress={() => setPicking(true)} />
          <View className="flex-row items-center gap-[8px]">
            <View className="flex-1">
              <TextField value={input} onChangeText={setInput} placeholder="npub（いくつかは空白で区切る）" accessibilityLabel="贈る人の npub" />
            </View>
            <Button
              label="贈る"
              disabled={busy}
              accessibilityLabel="npub の人に贈る"
              onPress={() => {
                const pks = [...new Set(input.split(/[\s,、]+/).map((x) => pubkeyFromInput(x)).filter((x): x is string => !!x))];
                if (pks.length === 0) return toast("npub の形で入れてください", "error");
                void give(pks.slice(0, MAX_AWARD));
              }}
            />
          </View>
        </View>
      ) : null}
      <PeoplePicker
        visible={picking}
        initial={[]}
        title="バッジを贈る人を選ぶ"
        searchLabel="贈る人を名前でさがす"
        max={MAX_AWARD}
        doneLabel={(n) => `${n} 人に贈る`}
        onClose={() => setPicking(false)}
        onDone={(people) => {
          setPicking(false);
          void give(people);
        }}
      />
    </View>
  );
}

export default function BadgesScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [nonce, setNonce] = useState(0);
  const mine = useMyBadgeDefs(me, nonce);
  const awarded = useAwardedTo(me, nonce);
  const [making, setMaking] = useState(false);
  return (
    <ScreenFrame>
      <Window title="バッジを贈る" onClose={goBack}>
        <ScrollView contentContainerStyle={{ padding: 14, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <View className="flex-row items-start gap-[10px] rounded-[18px] bg-soft px-[14px] py-[12px]">
            <Icon name="award" size={18} tone="accent" />
            <Txt className="flex-1 text-[12.5px] leading-[19px]">
              自分のバッジ（NIP-58）を作って、イベントに来てくれた人・お世話になった人に贈れます。もらった人はプロフィールに飾れます（ほかの Nostr のアプリでも見えます）
            </Txt>
          </View>
          <Pressable accessibilityRole="link" accessibilityLabel="もらったバッジを飾る" onPress={() => router.push("/profile-edit")} className="flex-row items-center gap-[6px] self-start">
            <Txt tone="accent" className="text-[12.5px] font-bold">
              もらったバッジを飾る（プロフィールの編集）→
            </Txt>
          </Pressable>
          {!canSign ? (
            <EmptyState title="署名方式でログインすると使えます" body="バッジを作る・贈るには署名が要ります" />
          ) : (
            <>
              {mine.loading ? (
                <SkeletonRows count={2} />
              ) : mine.list.length === 0 && !making ? (
                <EmptyState title="まだバッジを作っていません" body="下の「バッジを作る」から作れます" />
              ) : (
                mine.list.map((b) => (
                  <MyBadge
                    key={b.coord}
                    badge={b}
                    given={awarded.get(b.coord)?.size ?? 0}
                    onGive={async (people) => {
                      try {
                        await awardBadge(b, people);
                        feedback.sent();
                        toast(`${people.length} 人に「${b.name}」を贈りました`);
                        setNonce((n) => n + 1);
                      } catch (e) {
                        feedback.error();
                        toast(e instanceof Error ? e.message : String(e), "error");
                      }
                    }}
                  />
                ))
              )}
              {making ? (
                <MakeForm
                  onCancel={() => setMaking(false)}
                  onDone={() => {
                    setMaking(false);
                    setNonce((n) => n + 1);
                  }}
                />
              ) : (
                <Button variant="accent" icon="plus" label="バッジを作る" onPress={() => setMaking(true)} />
              )}
            </>
          )}
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
