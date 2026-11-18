// 焚き火部屋（遊び機能 campfireRoom。初期オフ）：同じ部屋の名前で入っている人の顔を、焚き火のまわりに並べる。
// 入っているあいだ 1 分ごとに「いる」を公開の一時イベントで出し、2 分来なければ消える（components/live/campfire.ts）。
// 見せるのは、初めはフォローしている人だけ（出す「いる」は公開なので、だれでも読める。そのことを画面に書く）。
// 乾杯（遊び機能 kanpai）：同じ 10 秒のあいだに押した人どうしで、紙吹雪と「〇〇さんと乾杯！」
import { useFollows, useProfileValue } from "@nostr-dev-kit/react";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { playFx } from "@/components/fx/fxBus";
import { Icon } from "@/components/icons/Icon";
import { useCampfire, sendKanpai } from "@/components/live/campfire";
import { LiveOff, PublicNotice } from "@/components/live/LiveParts";
import { explainReadonly } from "@/components/note/noteMenu";
import { ScreenFrame } from "@/components/ScreenFrame";
import { SwitchRow } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePlay } from "@/lib/play/flags";
import { cleanRoom, DEFAULT_ROOM, KANPAI_WINDOW, kanpaiPartners, presentNow, seatAngles } from "@/lib/play/liveMath";
import { useAccount, useCanSign } from "@/nostr/account";

const RING = 280;
const FACE = 46;

function Seat({ pubkey, x, y, me }: { pubkey: string; x: number; y: number; me: boolean }) {
  const name = displayName(useProfileValue(pubkey), pubkey);
  return (
    <View
      testID="campfire-seat"
      accessible
      accessibilityLabel={me ? t("{name}（自分）", { name }) : name}
      style={{ position: "absolute", left: x - 40, top: y - FACE / 2, width: 80, alignItems: "center", gap: 2 }}
    >
      <Avatar pubkey={pubkey} size={FACE} />
      <Txt className="text-[11px] font-bold" numberOfLines={1} style={{ maxWidth: 80 }}>
        {name}
      </Txt>
    </View>
  );
}

export default function CampfireScreen() {
  const on = usePlay("campfireRoom");
  return (
    <ScreenFrame>
      <Window title={t("焚き火部屋")} onClose={goBack}>
        {on ? <Campfire /> : <LiveOff title={t("焚き火部屋")} />}
      </Window>
    </ScreenFrame>
  );
}

function Campfire() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const kanpaiOn = usePlay("kanpai");
  const focused = useIsFocused();
  const follows = useFollows();
  const [input, setInput] = useState(DEFAULT_ROOM);
  const [room, setRoom] = useState<string | null>(null);
  const [followsOnly, setFollowsOnly] = useState(true);
  const state = useCampfire(room, focused, me);

  // 1 秒ごとに見直す（2 分来なかった人を外す・乾杯の 10 秒）
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!room) return;
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [room]);

  const everyone = presentNow(state.presence, now);
  const shown = everyone.filter((pk) => pk === me || !followsOnly || follows.has(pk));
  const hidden = everyone.length - shown.length;
  const angles = seatAngles(shown.length);

  // 乾杯：自分が押した時刻の前後 10 秒に押した人（あとから届いたものも、10 秒のうちなら数える）
  const [cheeredAt, setCheeredAt] = useState<number | null>(null);
  const celebrated = useRef(new Set<string>());
  const partners = useMemo(
    () => (cheeredAt && me ? kanpaiPartners(state.cheers, cheeredAt, me).filter((pk) => !followsOnly || follows.has(pk)) : []),
    [cheeredAt, me, state.cheers, followsOnly, follows],
  );
  // 新しく乾杯になった人がいたら、紙吹雪（同じ人で 2 回出さない）
  useEffect(() => {
    const fresh = partners.filter((pk) => !celebrated.current.has(pk));
    if (fresh.length === 0) return;
    for (const pk of fresh) celebrated.current.add(pk);
    playFx({ kind: "confetti", strength: 2, sound: "pop" });
  }, [partners]);

  const join = () => {
    if (!canSign) return explainReadonly();
    const r = cleanRoom(input);
    if (!r) return;
    celebrated.current.clear();
    setCheeredAt(null);
    setRoom(r);
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 18, gap: 16, maxWidth: 560, width: "100%", alignSelf: "center", paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <PublicNotice
        text={t("入っているあいだ、「この部屋にいる」ことを 1 分ごとに公開の一時イベントで出します。だれでも読めます（同じ部屋の名前で見れば、だれがいるかがわかります）。出ていく・画面を離れると止まります")}
      />
      {room ? (
        <View className="gap-[14px]">
          <View className="flex-row items-center gap-[8px]">
            <Icon name="flame" size={16} tone="accent" />
            <Txt className="flex-1 text-[15px] font-bold" round numberOfLines={1}>
              {t("部屋「{room}」", { room })}
            </Txt>
            <Button icon="close" label={t("出ていく")} size="sm" onPress={() => setRoom(null)} />
          </View>
          <View testID="campfire-ring" style={{ width: RING, height: RING, alignSelf: "center" }}>
            <View style={{ position: "absolute", left: RING / 2 - 30, top: RING / 2 - 30, width: 60, height: 60, alignItems: "center", justifyContent: "center" }}>
              <Txt className="text-[40px]" maxFontSizeMultiplier={1}>
                🔥
              </Txt>
            </View>
            {shown.map((pk, i) => (
              <Seat key={pk} pubkey={pk} me={pk === me} x={RING / 2 + Math.cos(angles[i]) * (RING / 2 - 42)} y={RING / 2 + Math.sin(angles[i]) * (RING / 2 - 42)} />
            ))}
          </View>
          <Txt tone="sub" className="text-center text-[12px]">
            {hidden > 0
              ? t("{n} 人がいます（フォローしていない {m} 人は出していません）", { n: shown.length, m: hidden })
              : t("{n} 人がいます", { n: shown.length })}
          </Txt>
          {kanpaiOn ? (
            <View className="gap-[8px]">
              <Button
                icon="smile"
                label={t("乾杯！")}
                variant="primary"
                onPress={() => {
                  feedback.pop(true);
                  setCheeredAt(Math.floor(Date.now() / 1000));
                  void sendKanpai(room);
                }}
              />
              <Txt tone="sub" className="text-[11.5px] text-center">
                {t("同じ {n} 秒のあいだに押した人どうしで乾杯になります", { n: KANPAI_WINDOW })}
              </Txt>
              {partners.length > 0 ? <KanpaiLine pubkeys={partners} /> : null}
            </View>
          ) : null}
        </View>
      ) : (
        <View className="gap-[10px]">
          <Txt className="text-[13px] font-bold">{t("部屋の名前")}</Txt>
          <TextField value={input} onChangeText={setInput} maxLength={40} accessibilityLabel={t("部屋の名前")} placeholder={DEFAULT_ROOM} onSubmitEditing={join} />
          <Txt tone="sub" className="text-[11.5px]">
            {t("同じ名前の部屋に入った人どうしが見えます（24 文字まで）")}
          </Txt>
          <Button icon="flame" label={t("部屋に入る")} variant="primary" disabled={!cleanRoom(input)} onPress={join} />
        </View>
      )}
      <SwitchRow label={t("フォローしている人だけ表示")} value={followsOnly} onChange={setFollowsOnly} />
      <Txt tone="sub" className="text-[11.5px]">
        {t("署名アプリ（リモート署名）でログインしていると、1 分ごとに署名の確認が出ることがあります")}
      </Txt>
    </ScrollView>
  );
}

function KanpaiLine({ pubkeys }: { pubkeys: string[] }) {
  return (
    <View testID="kanpai-line" className="items-center gap-[4px] rounded-[14px] border border-line bg-chip px-[12px] py-[10px]">
      {pubkeys.slice(-5).map((pk) => (
        <KanpaiName key={pk} pubkey={pk} />
      ))}
    </View>
  );
}

function KanpaiName({ pubkey }: { pubkey: string }) {
  const name = displayName(useProfileValue(pubkey), pubkey);
  return (
    <Txt className="text-[14px] font-bold" round>
      {t("🍻 {name} さんと乾杯！", { name })}
    </Txt>
  );
}
