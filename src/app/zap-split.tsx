// 割り勘 Zap（遊び機能 splitZap。初期オフ）：Zap の画面から開く。受け取る人を足して（フォローから選ぶ）、割合を決めて分けて送る。
// - 払い方は今のもの（nostr/wallet.ts の sendZap。宛先の確かめ・請求書の額の確かめ・preimage の確かめはそちらがする）を、1 人ずつ順に呼ぶ
// - お金が動くので、送る前に必ず「だれにいくら」を確かめる（Alert）。払えた分だけを数え、払えなかった人を知らせる
// - つないだウォレット（NWC）があるときだけ。名前を出さない Zap はしない（Zap の画面で選んだときは、ここへの入り口を出さない）
// - もとの相手（投稿への Zap なら投稿に、人への Zap ならその人に）はいつも 1 人目。足せるのはフォローしている人から 4 人まで
// - 額・ひとことが URL（アプリの外のリンク satsosnostr://zap-split?sats=…）から入ったときは、そのことを画面と確かめのダイアログに出す
//   （アプリの中の Zap の画面からは、URL ではなく splitZapHandoff.ts で渡す）
import { useProfileValue, useUserProfilesStore } from "@nostr-dev-kit/react";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { TextField } from "@/components/TextField";
import { toast } from "@/components/overlay/Toast";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { splitZapHandoff } from "@/lib/play/splitZapHandoff";
import { MAX_SPLIT_PEOPLE, MAX_SPLIT_WEIGHT, splitSats } from "@/lib/play/reactMath";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount } from "@/nostr/account";
import { useNote } from "@/nostr/eventCache";
import { ndk } from "@/nostr/ndk";
import { loadWallet, sendZap, useWallet } from "@/nostr/wallet";

type Person = { pubkey: string; weight: number };

/** 確かめのダイアログ・知らせに出す名前（読めた名前。描き直しを呼ばない） */
const profileNameNow = (pk: string) => displayName(useUserProfilesStore.getState().profiles.get(pk), pk);

const HEX64 = /^[0-9a-f]{64}$/;

export default function ZapSplitScreen() {
  const on = usePlay("splitZap");
  return (
    <ScreenFrame>
      <Window title={t("割り勘 Zap")} onClose={goBack}>
        {on ? (
          <SplitZap />
        ) : (
          <EmptyState
            title={t("割り勘 Zap はいまは使えません")}
          />
        )}
      </Window>
    </ScreenFrame>
  );
}

function SplitZap() {
  const params = useLocalSearchParams<{ event?: string; pubkey?: string; sats?: string; comment?: string }>();
  const note = useNote(params.event);
  const first = note?.pubkey ?? (params.pubkey && HEX64.test(params.pubkey) ? params.pubkey : undefined);
  const me = useAccount((a) => a.pubkey);
  const wallet = useWallet();
  useEffect(() => {
    void loadWallet();
  }, []);
  // アプリの中の Zap の画面から渡されたもの。なければ、URL の額・ひとことは外のリンクから入ったもの
  const [handoff] = useState(() => splitZapHandoff(params.event, params.pubkey));
  const [linked] = useState(() => ({
    sats: typeof params.sats === "string" && /^[0-9]{1,9}$/.test(params.sats) ? params.sats : undefined,
    comment: typeof params.comment === "string" && params.comment.trim() ? params.comment.slice(0, 280) : undefined,
  }));
  const fromLink = !handoff && (linked.sats !== undefined || linked.comment !== undefined);
  const [total, setTotal] = useState(() => (handoff ? String(handoff.sats) : (linked.sats ?? "210")));
  const [comment, setComment] = useState(() => (handoff ? handoff.comment.slice(0, 280) : (linked.comment ?? "")));
  const [extra, setExtra] = useState<Person[]>([]);
  const [firstWeight, setFirstWeight] = useState(1);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  if (!first) return <EmptyState title={t("送る相手が見つかりません")} />;
  const people: Person[] = [{ pubkey: first, weight: firstWeight }, ...extra];
  const sum = Number(total) || 0;
  const shares = splitSats(sum, people.map((p) => p.weight));
  const ready = wallet.status === "ready";

  const setWeight = (pk: string, w: number) => {
    feedback.tap();
    const v = Math.max(1, Math.min(MAX_SPLIT_WEIGHT, w));
    if (pk === first) setFirstWeight(v);
    else setExtra((prev) => prev.map((p) => (p.pubkey === pk ? { ...p, weight: v } : p)));
  };

  const confirmSend = () => {
    if (busy) return;
    if (!ready) return toast(t("割り勘 Zap は、ウォレットをつないでいるときだけ送れます"), "error");
    if (extra.length === 0) return toast(t("分ける人を足してください"), "error");
    if (!shares) return toast(t("{n} 人で分けるには、{n} sats 以上が要ります", { n: people.length }), "error");
    // ひとことは Zap のリクエストに入り、受領で公開される
    if (stopIfSecret(comment)) return;
    const lines = people.map((p, i) => t("・{name}：{sats} sats", { name: profileNameNow(p.pubkey), sats: formatNumber(shares[i]) })).join("\n");
    const body = t("次の {n} 人に、1 人ずつ順に送ります。\n{lines}", { n: people.length, lines });
    Alert.alert(t("割り勘で {sats} sats を送りますか？", { sats: formatNumber(sum) }), fromLink ? `${t("額とひとことは、リンクから入ったものです。")}\n${body}` : body, [
      { text: t("やめる"), style: "cancel" },
      { text: t("送る"), onPress: () => void send(shares) },
    ]);
  };

  const send = async (amounts: number[]) => {
    setBusy(true);
    feedback.press();
    let paid = 0;
    let paidPeople = 0;
    const failed: string[] = [];
    for (let i = 0; i < people.length; i++) {
      const p = people[i];
      try {
        // 1 人目は、もとの相手（投稿への Zap なら、その投稿へ）
        const target = i === 0 && note ? note : ndk.getUser({ pubkey: p.pubkey });
        await sendZap(target, amounts[i], comment);
        paid += amounts[i];
        paidPeople += 1;
      } catch (e) {
        failed.push(t("{name}（{error}）", { name: profileNameNow(p.pubkey), error: e instanceof Error ? e.message : String(e) }));
      }
    }
    if (!alive.current) return;
    setBusy(false);
    if (paidPeople > 0) feedback.zap(paid);
    else feedback.error();
    if (failed.length === 0) {
      toast(t("⚡ {n} 人に合わせて {sats} sats を送りました", { n: paidPeople, sats: formatNumber(paid) }), "ok");
      goBack();
    } else {
      // 払えた分だけを数え、払えなかった人を知らせる（続けて払い直さないよう、この画面は閉じない）
      Alert.alert(
        paidPeople > 0 ? t("{n} 人に {sats} sats を送りました。送れなかった人がいます", { n: paidPeople, sats: formatNumber(paid) }) : t("割り勘 Zap を送れませんでした"),
        failed.join("\n"),
      );
    }
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }}>
      {/* 送っているあいだは、はらって閉じない */}
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <Txt tone="sub" className="text-[12.5px] leading-[18px]">
        {t("合計の額を、割合で分けて 1 人ずつ Zap します。だれも 1 sats より少なくはなりません")}
      </Txt>
      {fromLink ? (
        <View className="flex-row items-center gap-[8px] rounded-[14px] bg-chip px-[12px] py-[8px]">
          <Icon name="link" size={14} tone="sub" />
          <Txt tone="hot" className="flex-1 text-[12px] leading-[17px]">
            {t("額とひとことはリンクから入ったものです。送る前に、額と相手を確かめてください")}
          </Txt>
        </View>
      ) : null}
      <TextField value={total} onChangeText={(v) => setTotal(v.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""))} placeholder="210" accessibilityLabel={t("合計の額（sats）")} keyboardType="number-pad" maxLength={9} />
      <TextField value={comment} onChangeText={setComment} placeholder={t("ひとこと（なくても大丈夫）")} accessibilityLabel={t("割り勘のひとこと")} />
      <View className="gap-[10px] rounded-[18px] bg-chip px-[12px] py-[12px]">
        {people.map((p, i) => (
          <SplitPersonRow
            key={p.pubkey}
            person={p}
            share={shares ? shares[i] : 0}
            me={p.pubkey === me}
            fixed={i === 0}
            onWeight={(w) => setWeight(p.pubkey, w)}
            onRemove={() => setExtra((prev) => prev.filter((x) => x.pubkey !== p.pubkey))}
          />
        ))}
        {people.length < MAX_SPLIT_PEOPLE ? <Button size="sm" icon="user-plus" label={t("分ける人を足す")} onPress={() => setPicking(true)} /> : null}
      </View>
      {!ready ? (
        <Txt tone="hot" className="text-[12.5px] leading-[18px]">
          {t("割り勘 Zap は、ウォレットをつないでいるときだけ送れます")}
        </Txt>
      ) : null}
      <Button
        icon="zap"
        variant="primary"
        size="lg"
        label={busy ? t("送っています…") : t("{sats} sats を割り勘で送る", { sats: formatNumber(sum) })}
        disabled={busy}
        onPress={confirmSend}
      />
      {picking ? (
        <PeoplePicker
          visible
          initial={extra.map((p) => p.pubkey)}
          onDone={(picked) => {
            setPicking(false);
            const chosen = picked.filter((pk) => pk !== first).slice(0, MAX_SPLIT_PEOPLE - 1);
            setExtra((prev) => chosen.map((pk) => prev.find((p) => p.pubkey === pk) ?? { pubkey: pk, weight: 1 }));
          }}
          onClose={() => setPicking(false)}
          title={t("割り勘で分ける人を選ぶ")}
          searchLabel={t("分ける人を名前でさがす")}
          max={MAX_SPLIT_PEOPLE - 1}
          doneLabel={(n) => (n === 0 ? t("足さない") : t("{n} 人を足す", { n }))}
        />
      ) : null}
    </ScrollView>
  );
}

function SplitPersonRow({ person, share, me, fixed, onWeight, onRemove }: { person: Person; share: number; me: boolean; fixed: boolean; onWeight: (w: number) => void; onRemove: () => void }) {
  const profile = useProfileValue(person.pubkey);
  const name = me ? t("自分") : displayName(profile, person.pubkey);
  const lightning = !profile || typeof profile.lud16 === "string" || typeof profile.lud06 === "string";
  return (
    <View className="gap-[4px]">
      <View className="flex-row items-center gap-[8px]">
        <Avatar pubkey={person.pubkey} size={30} />
        <Txt className="flex-1 text-[13.5px] font-bold" numberOfLines={1}>
          {name}
        </Txt>
        <StepButton icon="minus" label={t("{name} の割合を減らす", { name })} disabled={person.weight <= 1} onPress={() => onWeight(person.weight - 1)} />
        <Txt tone="accent" className="w-[74px] text-center text-[13.5px] font-bold" accessibilityLabel={t("{name} に {sats} sats", { name, sats: formatNumber(share) })}>
          {`${formatNumber(share)} sats`}
        </Txt>
        <StepButton icon="plus" label={t("{name} の割合を増やす", { name })} disabled={person.weight >= MAX_SPLIT_WEIGHT} onPress={() => onWeight(person.weight + 1)} />
        {fixed ? (
          <View className="w-[26px]" />
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を外す", { name })} hitSlop={8} onPress={onRemove} className="h-[30px] w-[26px] items-center justify-center">
            <Icon name="close" size={14} tone="sub" />
          </Pressable>
        )}
      </View>
      {!lightning ? (
        <Txt tone="hot" className="pl-[38px] text-[11.5px]">
          {t("この人はライトニングアドレスを登録していないため、Zap を受け取れないかもしれません")}
        </Txt>
      ) : null}
    </View>
  );
}

function StepButton({ label, onPress, disabled, icon }: { label: string; onPress: () => void; disabled: boolean; icon: "minus" | "plus" }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      disabled={disabled}
      onPress={onPress}
      className={`h-[30px] w-[30px] items-center justify-center rounded-full bg-panel ${disabled ? "opacity-40" : ""}`}
    >
      <Icon name={icon} size={14} tone="fg" />
    </Pressable>
  );
}
