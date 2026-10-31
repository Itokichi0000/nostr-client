// 設定 → プライバシーロック。アプリを開くとき（または DM を開くときだけ）に、Face ID・指紋・Touch ID で本人を確かめる
import { useEffect, useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/Button";
import { toast } from "@/components/overlay/Toast";
import { Group, Note } from "@/components/settings/parts";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { lockSupport, type LockSupport } from "@/lib/privacyAuth";
import { changeLock, inWords, LOCK_AFTER, usePrivacyLock, type LockMode } from "@/lib/privacyLock";

export function PrivacySettings() {
  const mode = usePrivacyLock((s) => s.mode);
  const afterSec = usePrivacyLock((s) => s.afterSec);
  const [support, setSupport] = useState<LockSupport | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void lockSupport().then((s) => alive && setSupport(s));
    return () => {
      alive = false;
    };
  }, []);

  if (!support) return null;
  // 使えない端末（ブラウザの Web 版など）は、わけを 1 文だけ出す
  if (!support.ok && mode === "off") {
    return (
      <Group title="プライバシーロック" icon="lock">
        <Note>{support.reason}</Note>
      </Group>
    );
  }
  const name = support.ok ? support.name : "本人の確かめ";

  const modes: { id: LockMode; label: string; desc: string }[] = [
    { id: "off", label: "使わない", desc: "ロックしません" },
    { id: "app", label: `アプリを開くときに${inWords(name)}で確かめる`, desc: "開いたときと、しばらく離れて戻ったときに確かめます" },
    { id: "dm", label: "DM を開くときだけ確かめる", desc: "DM の一覧・会話を開くときだけ確かめます" },
  ];

  const change = async (next: { mode?: LockMode; afterSec?: number }) => {
    setBusy(true);
    setProblem(null);
    const why = await changeLock(next);
    setBusy(false);
    if (why) {
      feedback.error();
      setProblem(why);
      return;
    }
    feedback.tap();
    if (next.mode) toast(next.mode === "off" ? "プライバシーロックをやめました" : "プライバシーロックを使います");
  };

  return (
    <Group title="プライバシーロック" icon="lock">
      <View className="gap-[6px]">
        {modes.map((m) => {
          const on = m.id === mode;
          return (
            <Button
              key={m.id}
              size="sm"
              label={m.label}
              variant={on ? "selected" : "outline"}
              accessibilityRole="radio"
              accessibilityLabel={`プライバシーロック：${m.label}`}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              disabled={busy}
              style={{ alignSelf: "flex-start" }}
              onPress={() => void change({ mode: m.id })}
            />
          );
        })}
      </View>
      <Note>{modes.find((m) => m.id === mode)?.desc}</Note>
      {mode !== "off" ? (
        <View className="gap-[6px] pt-[4px]">
          <Txt className="text-[14px]">離れていても確かめ直さない時間</Txt>
          <View className="flex-row flex-wrap gap-[6px]">
            {LOCK_AFTER.map((l) => {
              const on = l.sec === afterSec;
              return (
                <Button
                  key={l.sec}
                  size="sm"
                  label={l.label}
                  variant={on ? "selected" : "outline"}
                  accessibilityRole="radio"
                  accessibilityLabel={`確かめ直すまで：${l.label}`}
                  accessibilityState={{ checked: on }}
                  aria-checked={on}
                  disabled={busy}
                  onPress={() => void change({ afterSec: l.sec })}
                />
              );
            })}
          </View>
        </View>
      ) : null}
      {problem ? <Note tone="hot">{problem}</Note> : null}
      {!support.ok ? <Note tone="hot">{support.reason}</Note> : null}
      <Note>
        変えるときにも本人を確かめます（ほかの人が切れないように）。離れるときは画面を隠して、アプリの切り替え画面に中身が写らないようにします（Android は、アプリの一覧に写ることがあります）。
      </Note>
    </Group>
  );
}
