// 投稿・プロフィールを DM で送る（X の「ダイレクトメッセージで送る」、Instagram の「シェア」）。
// 最近の会話とフォローの人から選び（MAX_TARGETS 件まで）、ひとこと添えて送る。相手の DM では、投稿の中身がカードで出る
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { nip19 } from "nostr-tools";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { DmProfileCard } from "@/components/dm/DmCards";
import { ConversationAvatar, useConversationName } from "@/components/dm/DmParts";
import { Icon } from "@/components/icons/Icon";
import { QuoteCard } from "@/components/note/NoteContent";
import { explainReadonly } from "@/components/note/noteMenu";
import { toast } from "@/components/overlay/Toast";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { resolvePubkey } from "@/nostr/actions";
import { useAccount, useCanSign } from "@/nostr/account";
import { searchDirectory, usePreloadProfiles } from "@/nostr/directory";
import { sendDm, useDmStore } from "@/nostr/dm/store";
// Amethyst・細かい動き（書く）：秘密鍵（nsec1…）を書いたまま送らない
import { stopIfSecret } from "@/lib/secretGuard";
import { t } from "@/i18n";

/** 一度に送れる会話の数（1 件ずつ封をして送るので、多すぎると署名アプリの確認が続く） */
const MAX_TARGETS = 10;
const HEX = /^[0-9a-f]{64}$/;

/** 送る中身（文に入れる nostr: の参照と、付けるタグ） */
function shareBody(params: { note?: string; ref?: string; author?: string; profile?: string }) {
  if (params.note && HEX.test(params.note)) {
    const author = params.author && HEX.test(params.author) ? params.author : undefined;
    // 渡された nevent が同じ投稿を指しているときだけ使う（中のリレーの手がかりごと送る）
    let ref: string = nip19.noteEncode(params.note);
    try {
      const d = params.ref ? nip19.decode(params.ref) : null;
      if (d?.type === "nevent" && d.data.id === params.note) ref = params.ref!;
    } catch {
      /* 読めなければ note1 で送る */
    }
    // q タグは NIP-18 の引用の形（p タグは NIP-17 では宛先になるので付けない）
    return { ref, tags: [["q", params.note, "", ...(author ? [author] : [])]], kind: "note" as const, id: params.note };
  }
  if (params.profile && HEX.test(params.profile)) return { ref: nip19.npubEncode(params.profile), tags: [], kind: "profile" as const, id: params.profile };
  return null;
}

function PickedChip({ conv, onRemove }: { conv: string; onRemove: () => void }) {
  const name = useConversationName(conv);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("{name} を外す", { name })}
      onPress={onRemove}
      className="flex-row items-center gap-[6px] rounded-full bg-soft py-[4px] pl-[4px] pr-[10px]"
    >
      <ConversationAvatar conv={conv} size={22} />
      <Txt className="max-w-[140px] text-[13px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      <Icon name="close" size={12} tone="sub" />
    </Pressable>
  );
}

function TargetRow({ conv, on, onPress }: { conv: string; on: boolean; onPress: () => void }) {
  const name = useConversationName(conv);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={name}
      onPress={onPress}
      className={`flex-row items-center gap-[12px] rounded-[14px] px-[10px] py-[8px] ${on ? "bg-soft" : ""}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
    >
      <ConversationAvatar conv={conv} size={40} />
      <Txt className="flex-1 text-[15px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      <View className={`h-[24px] w-[24px] items-center justify-center rounded-full ${on ? "bg-accent" : "border-line"}`} style={{ borderWidth: on ? 0 : 2 }}>
        {on ? <Icon name="check" size={14} tone="panel" weight={3} /> : null}
      </View>
    </Pressable>
  );
}

export default function DmShareScreen() {
  const params = useLocalSearchParams<{ note?: string; ref?: string; author?: string; profile?: string }>();
  const body = useMemo(() => shareBody(params), [params]);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const follows = useFollows();
  usePreloadProfiles(follows);
  const profiles = useUserProfilesStore((s) => s.profiles);
  const byPeer = useDmStore((s) => s.byPeer);
  const [comment, setComment] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  // 最近やりとりした会話（グループも）
  const recent = useMemo(
    () =>
      Object.entries(byPeer)
        .filter(([, list]) => list.length > 0)
        .sort((a, b) => (b[1].at(-1)?.createdAt ?? 0) - (a[1].at(-1)?.createdAt ?? 0))
        .slice(0, 20)
        .map(([k]) => k),
    [byPeer],
  );
  // 名前で探したフォローの人（会話がまだなくても選べる）
  const found = useMemo(
    () => (query.trim() ? searchDirectory(query, follows, 8).filter((c) => c.pubkey !== me) : []),
    // 名簿が増えたら探し直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query, follows, profiles.size, me],
  );
  const set = useMemo(() => new Set(picked), [picked]);

  const toggle = (conv: string) => {
    if (set.has(conv)) return setPicked(picked.filter((c) => c !== conv));
    if (picked.length >= MAX_TARGETS) return toast(t("一度に送れるのは {n} 件までです", { n: MAX_TARGETS }), "error");
    feedback.tap();
    setPicked([...picked, conv]);
  };

  /** npub・name@domain を打ったときは、それで選ぶ */
  const pickTyped = async () => {
    const pubkey = await resolvePubkey(query);
    const target = pubkey ?? found[0]?.pubkey;
    if (!target) return toast(t("見つかりませんでした（名前・npub・name@domain で探せます）"), "error");
    if (target === me) return;
    if (!set.has(target)) toggle(target);
    setQuery("");
  };

  const send = () => {
    if (!body || picked.length === 0) return;
    if (!canSign) return explainReadonly();
    // 秘密鍵（nsec1…）が入っていたら送らずに、わけを出す（Amethyst・細かい動き（書く））
    if (stopIfSecret(comment)) return;
    const content = comment.trim() ? `${comment.trim()}\n\nnostr:${body.ref}` : `nostr:${body.ref}`;
    const targets = [...picked];
    goBack();
    toast(targets.length === 1 ? t("送っています…") : t("{n} 件に送っています…", { n: targets.length }));
    // 署名アプリに同時に頼まないよう、1 件ずつ送る。届かなかったものは、その会話の吹き出しから送り直せる
    void (async () => {
      let ok = 0;
      for (const conv of targets) {
        try {
          await sendDm(conv, content, body.tags);
          ok += 1;
        } catch {
          /* 会話の中に「送れませんでした」が残る */
        }
      }
      if (ok === targets.length) {
        feedback.sent();
        toast(targets.length === 1 ? t("DM で送りました") : t("{n} 件に DM で送りました", { n: ok }));
      } else {
        feedback.error();
        toast(t("{n} 件に送れませんでした（DM の画面から送り直せます）", { n: targets.length - ok }), "error");
      }
    })();
  };

  if (!body)
    return (
      <ScreenFrame>
        <Window title={t("DM で送る")} onClose={goBack}>
          <Txt tone="sub" className="p-[24px] text-center text-[13px]">
            {t("送るものが見つかりません")}
          </Txt>
        </Window>
      </ScreenFrame>
    );

  const list = query.trim() ? found.map((c) => c.pubkey) : recent;
  return (
    <ScreenFrame>
      <Window title={t("DM で送る")} onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View pointerEvents="none">
            {body.kind === "note" ? <QuoteCard id={body.id} refId={body.ref} depth={0} /> : <DmProfileCard pubkey={body.id} />}
          </View>
          <TextField value={comment} onChangeText={setComment} placeholder={t("ひとこと添える（なくてもよい）")} accessibilityLabel={t("添えるひとこと")} multiline />
          <View className="gap-[8px]">
            <View className="flex-row items-center">
              <Txt tone="sub" className="flex-1 text-[12.5px] font-bold">
                {t("送る相手")}
              </Txt>
              <Txt tone="sub" className="text-[12px]">
                {picked.length} / {MAX_TARGETS}
              </Txt>
            </View>
            {picked.length > 0 ? (
              <View className="flex-row flex-wrap gap-[6px]">
                {picked.map((c) => (
                  <PickedChip key={c} conv={c} onRemove={() => toggle(c)} />
                ))}
              </View>
            ) : null}
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder={t("名前 / npub1… / name@domain でさがす")}
              accessibilityLabel={t("送る相手をさがす")}
              returnKeyType="done"
              onSubmitEditing={() => void pickTyped()}
            />
            {!query.trim() && recent.length > 0 ? (
              <Txt tone="sub" className="px-[4px] pt-[2px] text-[12px] font-bold">
                {t("最近の会話")}
              </Txt>
            ) : null}
            {list.map((c) => (
              <TargetRow key={c} conv={c} on={set.has(c)} onPress={() => toggle(c)} />
            ))}
            {list.length === 0 ? (
              <View className="items-center py-[16px]">
                <Txt tone="sub" className="text-center text-[13px]">
                  {query.trim() ? t("見つかりませんでした") : t("まだ会話がありません。上で名前をさがして選べます")}
                </Txt>
              </View>
            ) : null}
          </View>
        </ScrollView>
        <View className="border-t border-line px-[16px] pb-[14px] pt-[10px]">
          <Button
            label={picked.length === 0 ? t("送る相手を選んでください") : picked.length === 1 ? t("送る") : t("{n} 件に送る", { n: picked.length })}
            icon="send"
            variant="primary"
            size="lg"
            disabled={picked.length === 0}
            onPress={send}
          />
        </View>
      </Window>
    </ScreenFrame>
  );
}
