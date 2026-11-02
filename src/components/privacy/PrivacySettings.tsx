// 設定 → プライバシーロック。アプリを開くとき（または DM を開くときだけ）に、Face ID・指紋・Touch ID で本人を確かめる
import { useEffect, useState } from "react";
import { toast } from "@/components/overlay/Toast";
import { Block, Card, ChoiceRow, Footnote, RadioRow } from "@/components/settings/parts";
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
      <Card>
        <Block>
          <Txt tone="sub" className="text-[13.5px] leading-[20px]">
            {support.reason}
          </Txt>
        </Block>
      </Card>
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
    <>
      <Card
        title="ロックのしかた"
        footer={
          <>
            {problem ? <Footnote tone="hot">{problem}</Footnote> : null}
            {!support.ok ? <Footnote tone="hot">{support.reason}</Footnote> : null}
            <Footnote>変えるときにも本人を確かめます（ほかの人が切れないように）。</Footnote>
          </>
        }
        more="離れるときは画面を隠して、アプリの切り替え画面に中身が写らないようにします（Android は、アプリの一覧に写ることがあります）。"
      >
        {modes.map((m) => (
          <RadioRow
            key={m.id}
            label={m.label}
            desc={m.desc}
            on={m.id === mode}
            accessibilityLabel={`プライバシーロック：${m.label}`}
            disabled={busy}
            onPress={() => void change({ mode: m.id })}
          />
        ))}
      </Card>
      {mode !== "off" ? (
        <Card title="確かめ直すまで" footer="この時間より短く離れて戻ったときは、確かめ直しません。">
          <ChoiceRow
            label="離れていても確かめ直さない時間"
            title="確かめ直すまで"
            options={LOCK_AFTER.map((l) => ({ id: l.sec, label: l.label }))}
            value={afterSec}
            disabled={busy}
            onChange={(sec) => void change({ afterSec: sec })}
          />
        </Card>
      ) : null}
    </>
  );
}
