// 会場チェックイン（遊び機能 checkin。初期オフ）：主催者の画面。自分のバッジ（NIP-58）を選ぶか作り、会場に出す QR
// （satsosnostr://checkin/<バッジの naddr>）を出す。参加者が QR を開いて「チェックインする」を押すと、主催者に DM（NIP-17）が届く。
// 届いたチェックインを一覧にし、主催者が確かめてから 1 人ずつバッジを贈る（自動では贈らない。QR は写せば何人でも開けるため）
import * as Clipboard from "expo-clipboard";
import { useProfileValue } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useShallow } from "zustand/react/shallow";

import { Button } from "@/components/Button";
import { LiveOff, PersonLine } from "@/components/live/LiveParts";
import { toast } from "@/components/overlay/Toast";
import { QrCode } from "@/components/QrCode";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { findNaddr } from "@/lib/play/liveMath";
import { useAccount, useCanSign } from "@/nostr/account";
import { useBadgeAwards } from "@/nostr/badgeAwards";
import { awardBadge, badgeNaddr, coordFromBadgeParam, createBadge, useMyBadgeDefs, type Badge } from "@/nostr/badges";
import { useDmStore } from "@/nostr/dm/store";

/** QR の地（どの着せ替えでも読めるように白。絵の色） */
const QR_PAPER = "#ffffff";
const checkinLink = (naddr: string) => `satsosnostr://checkin/${naddr}`;

export default function CheckinHostScreen() {
  const on = usePlay("checkin");
  return (
    <ScreenFrame>
      <Window title={t("会場チェックイン")} onClose={goBack}>
        {on ? <Host /> : <LiveOff title={t("会場チェックイン")} />}
      </Window>
    </ScreenFrame>
  );
}

function Host() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const [nonce, setNonce] = useState(0);
  const defs = useMyBadgeDefs(me, nonce);
  const [picked, setPicked] = useState<Badge | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const b = await createBadge(name, t("会場でチェックインした人に贈るバッジ"));
      setPicked(b);
      setName("");
      setNonce((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  if (!canSign) {
    return (
      <View className="p-[18px]">
        <Txt tone="sub" className="text-[13px]">
          {t("会場の QR を出すには、署名方式でログインしてください")}
        </Txt>
      </View>
    );
  }
  if (picked) return <Venue badge={picked} onBack={() => setPicked(null)} />;
  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }} keyboardShouldPersistTaps="handled">
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("会場で贈るバッジを選ぶと、会場に出す QR が出ます。参加者が QR を開いてチェックインすると、あなたに DM が届きます。バッジは、届いた一覧から確かめて贈ります")}
      </Txt>
      <Txt className="text-[13px] font-bold">{t("自分のバッジ")}</Txt>
      {defs.loading ? (
        <Txt tone="sub" className="text-[12px]">
          {t("読み込んでいます…")}
        </Txt>
      ) : defs.list.length === 0 ? (
        <Txt tone="sub" className="text-[12px]">
          {t("まだバッジを作っていません")}
        </Txt>
      ) : (
        defs.list.map((b) => (
          <Pressable
            key={b.coord}
            accessibilityRole="button"
            accessibilityLabel={t("「{name}」で会場の QR を出す", { name: b.name })}
            onPress={() => setPicked(b)}
            className="flex-row items-center gap-[8px] rounded-[14px] border border-line bg-panel px-[12px] py-[10px]"
          >
            <Txt className="flex-1 text-[14px] font-bold" numberOfLines={1}>
              {b.name}
            </Txt>
            <Txt tone="accent" className="text-[12px] font-bold">
              {t("QR を出す")}
            </Txt>
          </Pressable>
        ))
      )}
      <Txt className="text-[13px] font-bold">{t("新しく作る")}</Txt>
      <TextField value={name} onChangeText={setName} maxLength={60} accessibilityLabel={t("バッジの名前")} placeholder={t("例：のろし会 2026")} />
      <Button icon="award" label={t("バッジを作って QR を出す")} variant="primary" disabled={!name.trim() || busy} onPress={create} />
    </ScrollView>
  );
}

function Venue({ badge, onBack }: { badge: Badge; onBack: () => void }) {
  const me = useAccount((s) => s.pubkey);
  const naddr = badgeNaddr(badge.coord);
  const link = naddr ? checkinLink(naddr) : null;
  // 届いた DM のうち、本文にこのバッジの naddr があるもの（1 人につきいちばん早いもの）
  const byPeer = useDmStore(useShallow((s) => s.byPeer));
  const checkins = useMemo(() => {
    const first = new Map<string, number>();
    for (const list of Object.values(byPeer)) {
      for (const m of list) {
        if (m.sender === me || m.status || m.react) continue;
        const found = findNaddr(m.content);
        if (!found || coordFromBadgeParam(found) !== badge.coord) continue;
        const prev = first.get(m.sender);
        if (prev === undefined || m.createdAt < prev) first.set(m.sender, m.createdAt);
      }
    }
    return [...first.entries()].sort((a, b) => b[1] - a[1]);
  }, [byPeer, me, badge.coord]);
  const [nonce, setNonce] = useState(0);
  const awards = useBadgeAwards(badge.coord, nonce);
  const got = useMemo(() => new Set(awards.people.map((p) => p.pubkey)), [awards.people]);
  const [sending, setSending] = useState<string | null>(null);

  const give = async (pubkey: string) => {
    setSending(pubkey);
    try {
      await awardBadge(badge, [pubkey]);
      toast(t("バッジを贈りました"));
      setNonce((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setSending(null);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center", paddingBottom: 48 }}>
      <View className="flex-row items-center gap-[8px]">
        <Txt className="flex-1 text-[15px] font-bold" round numberOfLines={1}>
          {badge.name}
        </Txt>
        <Button icon="chevron-left" label={t("選び直す")} size="sm" onPress={onBack} />
      </View>
      {link ? (
        <View className="items-center gap-[8px]">
          <View testID="checkin-qr" className="rounded-[16px] p-[12px]" style={{ backgroundColor: QR_PAPER }}>
            <QrCode value={link} size={220} />
          </View>
          <Txt tone="sub" selectable className="text-center text-[11px]" numberOfLines={2}>
            {link}
          </Txt>
          <Button
            icon="copy"
            label={t("リンクをコピー")}
            size="sm"
            onPress={() => {
              void Clipboard.setStringAsync(link).then(() => toast(t("リンクをコピーしました")));
            }}
          />
        </View>
      ) : (
        <Txt tone="hot" className="text-[12px]">
          {t("このバッジでは QR を作れません")}
        </Txt>
      )}
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("QR はスマホのカメラで読むと Noroshi が開きます。写真に撮れば会場の外からも開けるので、バッジは顔ぶれを確かめてから贈ってください")}
      </Txt>
      <Txt className="text-[14px] font-bold">{t("チェックインした人（{n} 人）", { n: checkins.length })}</Txt>
      {checkins.length === 0 ? (
        <Txt tone="sub" className="text-[12px]">
          {t("まだだれもチェックインしていません（届いた DM から数えます）")}
        </Txt>
      ) : (
        checkins.map(([pk]) => <CheckinRow key={pk} pubkey={pk} given={got.has(pk)} busy={sending === pk} onGive={() => void give(pk)} />)
      )}
    </ScrollView>
  );
}

function CheckinRow({ pubkey, given, busy, onGive }: { pubkey: string; given: boolean; busy: boolean; onGive: () => void }) {
  const name = displayName(useProfileValue(pubkey), pubkey);
  return (
    <View testID="checkin-row" className="flex-row items-center gap-[8px] rounded-[14px] border border-line bg-panel px-[12px] py-[8px]">
      <View style={{ flex: 1 }}>
        <PersonLine pubkey={pubkey} />
      </View>
      {given ? (
        <Txt tone="sub" className="text-[12px] font-bold">
          {t("贈りました")}
        </Txt>
      ) : (
        <Button icon="award" label={t("贈る")} accessibilityLabel={t("{name} にバッジを贈る", { name })} size="sm" disabled={busy} onPress={onGive} />
      )}
    </View>
  );
}
