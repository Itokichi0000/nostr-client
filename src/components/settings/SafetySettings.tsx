// 設定 → 安全（スパム対策）。Nostr にはだれかが代わりに消すしくみがないので、自分の Noroshi で止める
import { useProfileValue } from "@nostr-dev-kit/react";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { toast } from "@/components/overlay/Toast";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { resolvePubkey } from "@/nostr/actions";
import { useBorrowedMutes } from "@/nostr/borrowedMutes";
import {
  fortressLeft,
  MAX_BORROW,
  POW_LEVELS,
  REPORT_LEVELS,
  setTrusted,
  startFortress,
  stopFortress,
  STRANGER_RULES,
  useShieldPrefs,
} from "@/nostr/shield";
import { useNow } from "@/lib/clock";
import { Block, Card, ChoiceRow, RowLine, SwitchRow } from "./parts";

const left = (sec: number) => (sec >= 3600 ? `あと ${Math.floor(sec / 3600)} 時間 ${Math.floor((sec % 3600) / 60)} 分` : `あと ${Math.max(1, Math.ceil(sec / 60))} 分`);

/** 籠城モード：荒らしに遭ったときに、決めた時間だけ知らない人を全部止める。籠城中は、カードを炎の色の縁で目立たせる */
export function FortressCard() {
  const until = useShieldPrefs((s) => s.fortressUntil);
  const now = useNow();
  const rest = fortressLeft(until, now);
  const on = rest > 0;
  return (
    <View className="mb-[22px]">
      <View className={`mx-[16px] gap-[12px] rounded-[16px] border px-[16px] py-[14px] ${on ? "border-accent bg-soft" : "border-line bg-panel"}`}>
        <View className="flex-row items-center gap-[12px]">
          <View className={`h-[40px] w-[40px] items-center justify-center rounded-[12px] ${on ? "bg-accent" : "bg-soft"}`}>
            <Icon name="castle" size={22} tone={on ? "panel" : "accent"} />
          </View>
          <View className="min-w-0 flex-1 gap-[2px]">
            <Txt round className="text-[16.5px]">
              籠城モード{on ? "（籠城中）" : ""}
            </Txt>
            <Txt tone="sub" className="text-[12.5px] leading-[17px]">
              {on ? `${left(rest)}。知らない人の返信・通知・DM をすべて止めています` : "荒らしに遭ったときに。決めた時間だけ、知らない人をすべて止めます"}
            </Txt>
          </View>
        </View>
        {on ? (
          <View className="flex-row">
            <Button
              icon="close"
              label="城門を開ける（解除）"
              onPress={() => {
                stopFortress();
                feedback.tap();
                toast("籠城モードを解除しました");
              }}
            />
          </View>
        ) : (
          <View className="flex-row gap-[6px]">
            {[1, 6, 24, 72].map((h) => (
              <Button
                key={h}
                size="sm"
                label={h < 24 ? `${h} 時間` : `${h / 24} 日`}
                accessibilityLabel={`籠城モードを ${h < 24 ? `${h} 時間` : `${h / 24} 日`}`}
                style={{ flex: 1 }}
                onPress={() => {
                  startFortress(h);
                  feedback.pop(true);
                  toast("🏯 籠城しました。知らない人を止めています");
                }}
              />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

/** 人の 1 行（カードの中）。右に札と × */
function PersonRow({ pubkey, onRemove, note }: { pubkey: string; onRemove: () => void; note?: string }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
      <RowLine inset={58} />
      <Avatar pubkey={pubkey} size={30} />
      <Txt className="min-w-0 flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      {note ? (
        <Txt tone="sub" className="text-[12px]">
          {note}
        </Txt>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${name} を外す`} hitSlop={10} onPress={onRemove} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="close" size={14} tone="sub" weight={2.4} />
      </Pressable>
    </View>
  );
}

/** ミュート一覧を借りる人 */
function BorrowEditor() {
  const borrow = useShieldPrefs((s) => s.borrow);
  const from = useBorrowedMutes((s) => s.from);
  const total = useBorrowedMutes((s) => s.pubkeys.length);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!text.trim() || busy) return;
    if (borrow.length >= MAX_BORROW) {
      toast(`借りられるのは ${MAX_BORROW} 人までです`, "error");
      return;
    }
    setBusy(true);
    const pk = await resolvePubkey(text).catch(() => null);
    setBusy(false);
    if (!pk) {
      toast("その人が見つかりませんでした（npub・name@domain で探せます）", "error");
      return;
    }
    useShieldPrefs.getState().set({ borrow: [...borrow.filter((p) => p !== pk), pk] });
    setText("");
    feedback.tap();
  };
  return (
    <Card
      title="ミュート一覧を借りる"
      footer={`信頼する人が公開しているミュート一覧（NIP-51）の人・言葉を、自分のミュートに足します（${MAX_BORROW} 人まで）。${total > 0 ? `いま ${total} 人を借りています。` : ""}`}
    >
      <Block>
        <View className="flex-row items-center gap-[8px]">
          <View className="min-w-0 flex-1">
            <TextField
              value={text}
              onChangeText={setText}
              placeholder="npub1… / name@domain"
              accessibilityLabel="ミュート一覧を借りる人"
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={() => void add()}
            />
          </View>
          <Button label={busy ? "探しています" : "借りる"} variant="accent" disabled={busy} onPress={() => void add()} />
        </View>
      </Block>
      {borrow.map((p) => (
        <PersonRow
          key={p}
          pubkey={p}
          note={from[p] === undefined ? "読み込み中" : from[p] < 0 ? "一覧なし" : `${from[p]} 件`}
          onRemove={() => useShieldPrefs.getState().set({ borrow: borrow.filter((x) => x !== p) })}
        />
      ))}
    </Card>
  );
}

const POW_ITEMS = POW_LEVELS.map((n) => ({
  id: n,
  label: n === 0 ? "使わない" : `${n}`,
  desc: n === 0 ? "PoW（NIP-13）は見ません" : `知らない人でも、${n} ビット以上の PoW をした投稿は通します（スパムを大量に送る人には重い計算です）`,
}));

const REPORT_ITEMS = REPORT_LEVELS.map((n) => ({
  id: n,
  label: n === 0 ? "使わない" : `${n} 人から`,
  desc: n === 0 ? "フォローしている人の通報は見ません" : `フォローしている人が ${n} 人以上通報（NIP-56）した人・投稿は出しません`,
}));

export function SafetySettings() {
  const sp = useShieldPrefs();
  const set = sp.set;
  return (
    <>
      <View className="mx-[16px] mb-[18px] flex-row items-start gap-[10px] rounded-[14px] bg-soft px-[14px] py-[12px]">
        <Icon name="shield" size={18} tone="accent" />
        <Txt className="min-w-0 flex-1 text-[13px] leading-[19px]">
          Nostr には、だれかが代わりに投稿を消すしくみがありません。ここで、あなたの Noroshi に何を出すかを決めます（リレーには何も送りません）。
        </Txt>
      </View>
      <FortressCard />
      <Card title="知らない人" footer="「知らない人」は、フォローの人もフォローしていない人のことです。">
        <ChoiceRow label="返信・通知" title="知らない人の返信・通知" options={STRANGER_RULES} value={sp.strangers} onChange={(v) => set({ strangers: v })} />
        <SwitchRow value={sp.dmRequests} onChange={(v) => set({ dmRequests: v })} label="知らない人の DM をリクエストに分ける" hint="未読の数・音に入れず「リクエスト」に置きます" />
        <SwitchRow value={sp.spamGuess} onChange={(v) => set({ spamGuess: v })} label="スパムらしい投稿をたたむ" hint="メンション・タグが多すぎる投稿、連投など" />
      </Card>
      <Card title="通報と PoW">
        <ChoiceRow label="フォローしている人の通報" options={REPORT_ITEMS} value={sp.reportsFrom} onChange={(v) => set({ reportsFrom: v })} />
        <ChoiceRow label="PoW で通す" options={POW_ITEMS} value={sp.minPow} onChange={(v) => set({ minPow: v })} />
      </Card>
      <BorrowEditor />
      {sp.trusted.length > 0 ? (
        <Card title="「この人は大丈夫」にした人" footer="この人たちは、知らない人でもたたみません。">
          {sp.trusted.map((p) => (
            <PersonRow key={p} pubkey={p} onRemove={() => setTrusted(p, false)} />
          ))}
        </Card>
      ) : null}
    </>
  );
}

/** ほかの画面に出す、籠城中の小さな札（ホームの上など） */
export function useFortressLeft(): number {
  const until = useShieldPrefs((s) => s.fortressUntil);
  const now = useNow();
  return until > 0 ? Math.max(0, until - now) : 0;
}
