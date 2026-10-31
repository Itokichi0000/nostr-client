// 設定 → 安全（スパム・荒らし対策）。Nostr にはだれかが代わりに消すしくみがないので、自分の Noroshi で止める
import { useProfileValue } from "@nostr-dev-kit/react";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { SwitchFace } from "@/components/motion";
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
import { Group, Note } from "./parts";

function Switch({ value, onChange, label, hint }: { value: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => {
        feedback.tap();
        onChange(!value);
      }}
      className="min-h-[36px] flex-row items-center justify-between gap-[12px]"
    >
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px]">{label}</Txt>
        {hint ? (
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {hint}
          </Txt>
        ) : null}
      </View>
      <SwitchFace on={value} />
    </Pressable>
  );
}

/** 名前の札を横に並べ、選んでいるものの説明だけを 1 行出す */
function Choice<T extends string | number>({
  title,
  items,
  value,
  onChange,
}: {
  title: string;
  items: { id: T; label: string; desc: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const current = items.find((i) => i.id === value) ?? items[0];
  return (
    <View className="gap-[6px]">
      <Txt className="text-[15px]">{title}</Txt>
      <View className="flex-row flex-wrap gap-[6px]">
        {items.map((it) => {
          const on = it.id === value;
          return (
            <Button
              key={String(it.id)}
              size="sm"
              label={it.label}
              variant={on ? "selected" : "outline"}
              accessibilityRole="radio"
              accessibilityLabel={`${title}：${it.label}`}
              accessibilityState={{ checked: on }}
              aria-checked={on}
              onPress={() => {
                feedback.tap();
                onChange(it.id);
              }}
            />
          );
        })}
      </View>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        {current.desc}
      </Txt>
    </View>
  );
}

const left = (sec: number) => (sec >= 3600 ? `あと ${Math.floor(sec / 3600)} 時間 ${Math.floor((sec % 3600) / 60)} 分` : `あと ${Math.max(1, Math.ceil(sec / 60))} 分`);

/** 籠城モード：荒らしに遭ったときに、決めた時間だけ知らない人を全部止める */
export function FortressCard() {
  const until = useShieldPrefs((s) => s.fortressUntil);
  const now = useNow();
  const rest = fortressLeft(until, now);
  return (
    <View className={`gap-[10px] rounded-[18px] border px-[14px] py-[12px] ${rest > 0 ? "border-accent bg-soft" : "border-line bg-panel"}`}>
      <View className="flex-row items-center gap-[10px]">
        <View className={`h-[38px] w-[38px] items-center justify-center rounded-full ${rest > 0 ? "bg-accent" : "bg-chip"}`}>
          <Icon name="castle" size={20} tone={rest > 0 ? "panel" : "accent"} />
        </View>
        <View className="flex-1 gap-[1px]">
          <Txt round className="text-[16px]">
            籠城モード{rest > 0 ? "（籠城中）" : ""}
          </Txt>
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {rest > 0 ? `${left(rest)}。知らない人の返信・通知・DM をすべて止めています` : "荒らしに遭ったときに。決めた時間だけ、知らない人をすべて止めます"}
          </Txt>
        </View>
      </View>
      {rest > 0 ? (
        <Button
          icon="close"
          label="城門を開ける（解除）"
          onPress={() => {
            stopFortress();
            feedback.tap();
            toast("籠城モードを解除しました");
          }}
        />
      ) : (
        <View className="flex-row flex-wrap gap-[6px]">
          {[1, 6, 24, 72].map((h) => (
            <Button
              key={h}
              size="sm"
              label={h < 24 ? `${h} 時間` : `${h / 24} 日`}
              accessibilityLabel={`籠城モードを ${h < 24 ? `${h} 時間` : `${h / 24} 日`}`}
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
  );
}

function PersonRow({ pubkey, onRemove, note }: { pubkey: string; onRemove: () => void; note?: string }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="flex-row items-center gap-[8px]">
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {name}
      </Txt>
      {note ? (
        <Txt tone="sub" className="text-[11.5px]">
          {note}
        </Txt>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={`${name} を外す`} hitSlop={10} onPress={onRemove}>
        <Icon name="close" size={16} tone="sub" />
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
    <View className="gap-[8px]">
      <Txt className="text-[15px]">ミュート一覧を借りる</Txt>
      <Txt tone="sub" className="text-[12px] leading-[17px]">
        信頼する人が公開しているミュート一覧（NIP-51）の人・言葉を、自分のミュートに足します。{total > 0 ? `いま ${total} 人を借りています。` : ""}
      </Txt>
      <View className="flex-row items-center gap-[6px]">
        <View className="flex-1">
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
        <Button size="sm" label={busy ? "探しています" : "借りる"} disabled={busy} onPress={() => void add()} />
      </View>
      {borrow.map((p) => (
        <PersonRow
          key={p}
          pubkey={p}
          note={from[p] === undefined ? "読み込み中" : from[p] < 0 ? "一覧なし" : `${from[p]} 件`}
          onRemove={() => useShieldPrefs.getState().set({ borrow: borrow.filter((x) => x !== p) })}
        />
      ))}
    </View>
  );
}

const POW_ITEMS = POW_LEVELS.map((n) => ({
  id: n,
  label: n === 0 ? "使わない" : `${n}`,
  desc:
    n === 0
      ? "PoW（NIP-13）は見ません"
      : `知らない人でも、${n} ビット以上の PoW をした投稿は通します（スパムを大量に送る人には重い計算です）`,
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
    <Group title="安全（スパム・荒らし対策）" icon="shield">
      <Note>
        Nostr には、だれかが代わりに投稿を消すしくみがありません。ここでは、あなたの Noroshi で何を見せるかを決めます（リレーには何も送りません）。「知らない人」は、フォローの人もフォローしていない人のことです。
      </Note>
      <FortressCard />
      <Choice title="知らない人の返信・通知" items={STRANGER_RULES} value={sp.strangers} onChange={(v) => set({ strangers: v })} />
      <Switch
        value={sp.dmRequests}
        onChange={(v) => set({ dmRequests: v })}
        label="知らない人の DM をリクエストに分ける"
        hint="未読の数・音に入れず、DM の一覧の「リクエスト」に置きます"
      />
      <Switch
        value={sp.spamGuess}
        onChange={(v) => set({ spamGuess: v })}
        label="スパムらしい投稿をたたむ"
        hint="たくさんの人へのメンション・多すぎるハッシュタグ・同じ文の連投・知らない人のリンクだけの投稿"
      />
      <Choice title="フォローしている人の通報" items={REPORT_ITEMS} value={sp.reportsFrom} onChange={(v) => set({ reportsFrom: v })} />
      <BorrowEditor />
      <Choice title="PoW で通す" items={POW_ITEMS} value={sp.minPow} onChange={(v) => set({ minPow: v })} />
      {sp.trusted.length > 0 ? (
        <View className="gap-[6px]">
          <Txt className="text-[15px]">「この人は大丈夫」にした人</Txt>
          {sp.trusted.map((p) => (
            <PersonRow key={p} pubkey={p} onRemove={() => setTrusted(p, false)} />
          ))}
        </View>
      ) : null}
    </Group>
  );
}

/** ほかの画面に出す、籠城中の小さな札（ホームの上など） */
export function useFortressLeft(): number {
  const until = useShieldPrefs((s) => s.fortressUntil);
  const now = useNow();
  return until > 0 ? Math.max(0, until - now) : 0;
}

