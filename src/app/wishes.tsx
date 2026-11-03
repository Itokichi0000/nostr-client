// 絵馬とだるまを書く（nostr/wishes.ts）。マイページの「絵馬とだるま」・プロフィールの編集から開く
import { type ReactNode, useState } from "react";
import { ScrollView, View } from "react-native";

import { Button } from "@/components/Button";
import { explainReadonly, runAction } from "@/components/note/noteMenu";
import { DarumaArt, darumaEyes, EmaPlaque } from "@/components/profile/WishCards";
import { ScreenFrame } from "@/components/ScreenFrame";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { goBack } from "@/lib/nav";
import { stopIfSecret } from "@/lib/secretGuard";
import { useAccount, useCanSign } from "@/nostr/account";
import { MAX_WISH, publishDaruma, publishEma, useWishes } from "@/nostr/wishes";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-[12px] rounded-[18px] border border-line bg-panel px-[14px] py-[14px]">
      <Txt round accessibilityRole="header" className="text-[16px]">
        {title}
      </Txt>
      {children}
    </View>
  );
}

export default function WishesScreen() {
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const { ema, daruma, emaAt, darumaAt, loading } = useWishes(me);
  const [wish, setWish] = useState("");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  // 読み込めたら、いまの文を欄に入れる（1 回だけ）。読み込みの前に打ち始めていたら、打った文を消さない
  const [filled, setFilled] = useState(false);
  if (!loading && !filled) {
    setFilled(true);
    if (!wish) setWish(ema?.wish ?? "");
    if (!goal) setGoal(daruma?.goal ?? "");
  }

  const act = (fn: (owner: string) => Promise<unknown>, done: string) => {
    if (!me) return;
    if (!canSign) return explainReadonly();
    // 秘密鍵（nsec1…）が入っていたら公開しない（lib/secretGuard.ts）
    if (stopIfSecret(wish, goal)) return;
    setBusy(true);
    feedback.send();
    runAction(async () => {
      try {
        await fn(me);
      } finally {
        setBusy(false);
      }
    }, done);
  };

  return (
    <ScreenFrame>
      <Window title="絵馬とだるま" onClose={goBack}>
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" contentContainerStyle={{ padding: 16, gap: 14 }}>
          <Txt tone="sub" className="text-[12.5px] leading-[19px]">
            プロフィールに飾れます。リレーに公開します（ほかのアプリでは見えないことがあります）
          </Txt>

          <Section title="絵馬（願いごと）">
            <View className="items-center">
              <EmaPlaque ema={wish.trim() ? { wish: wish.trim(), at: 0 } : null} width={180} />
            </View>
            <TextField
              value={wish}
              // 字数で切る前に見る（切ると秘密鍵の形でなくなり、見つけられない）
              onChangeText={(t) => {
                if (!stopIfSecret(t)) setWish([...t].slice(0, MAX_WISH).join(""));
              }}
              placeholder="例：今年こそ富士山に登れますように"
              accessibilityLabel="絵馬の願いごと"
            />
            <Txt tone="sub" className="text-right text-[11px]">
              {[...wish].length} / {MAX_WISH}
            </Txt>
            <View className="flex-row flex-wrap gap-[8px]">
              <Button
                variant="primary"
                icon="send"
                label="絵馬を掛ける"
                disabled={busy || !wish.trim()}
                onPress={() => act((o) => publishEma(o, wish, emaAt), "絵馬を掛けました")}
              />
              {ema ? <Button icon="trash" label="下ろす" disabled={busy} onPress={() => act((o) => publishEma(o, "", emaAt).then(() => setWish("")), "絵馬を下ろしました")} /> : null}
            </View>
          </Section>

          <Section title="だるま（目標）">
            <View className="items-center gap-[4px]">
              <DarumaArt eyes={darumaEyes(daruma)} size={100} />
              <Txt tone="sub" className="text-[12px]">
                {!daruma ? "目標を書くと、片目を入れます" : daruma.done ? "かないました。両目が入っています" : "願かけ中。かなったら、もう片方の目を入れましょう"}
              </Txt>
            </View>
            <TextField
              value={goal}
              onChangeText={(t) => {
                if (!stopIfSecret(t)) setGoal([...t].slice(0, MAX_WISH).join(""));
              }}
              placeholder="例：毎日 1 回はのろしを上げる"
              accessibilityLabel="だるまの目標"
            />
            <View className="flex-row flex-wrap gap-[8px]">
              <Button
                variant={daruma && !daruma.done && daruma.goal === goal.trim() ? "outline" : "primary"}
                label={daruma ? "目標を書き直す（片目）" : "片目を入れる"}
                disabled={busy || !goal.trim() || (!!daruma && !daruma.done && daruma.goal === goal.trim())}
                onPress={() => act((o) => publishDaruma(o, goal, false, darumaAt), "だるまに片目を入れました")}
              />
              {daruma && !daruma.done ? (
                <Button variant="primary" label="かなった！両目を入れる" disabled={busy} onPress={() => act((o) => publishDaruma(o, daruma.goal, true, darumaAt), "おめでとうございます。両目を入れました")} />
              ) : null}
              {daruma ? <Button icon="trash" label="下ろす" disabled={busy} onPress={() => act((o) => publishDaruma(o, "", false, darumaAt).then(() => setGoal("")), "だるまを下ろしました")} /> : null}
            </View>
          </Section>
        </ScrollView>
      </Window>
    </ScreenFrame>
  );
}
