// 設定 → ウォレット（NWC）に足すもの：ワンタップでつなぐ（NWC-07）・最近の出入り（list_transactions）
import { useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { formatNumber, relativeTime } from "@/lib/format";
import { startNwcPairing } from "@/nostr/nwcPairing";
import { canListTransactions, listWalletTransactions, useWallet, type WalletTx } from "@/nostr/wallet";

/**
 * ウォレットのアプリを開いてつなぐ（Alby Go・Primal など、NWC のつなぎ方に対応したもの）。
 * 同じ端末のアプリどうしでつなぐしくみなので、iPhone・Android だけに出す（Web 版・Mac 版は貼り付け）
 */
export function WalletPairButton() {
  const [busy, setBusy] = useState(false);
  if (Platform.OS === "web") return null;
  const pair = async () => {
    setBusy(true);
    feedback.press();
    const opened = await startNwcPairing().catch(() => false);
    setBusy(false);
    if (!opened)
      Alert.alert(
        "つなげるウォレットのアプリが見つかりません",
        "Alby Go・Primal など、NWC のつなぎ方に対応したウォレットのアプリを入れてから押してください。入れない場合は、ウォレットで発行した接続文字列を下に貼り付けます。",
      );
  };
  return (
    <View className="gap-[6px]">
      <View className="flex-row">
        <Button icon="zap" variant="primary" label={busy ? "開いています…" : "ウォレットのアプリでつなぐ"} disabled={busy} onPress={() => void pair()} />
      </View>
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        ウォレットのアプリが開きます。つなぐと Noroshi に戻ってきます。または、接続文字列を下に貼り付けます
      </Txt>
    </View>
  );
}

function TxRow({ tx }: { tx: WalletTx }) {
  const incoming = tx.dir === "in";
  const label = `${incoming ? "受け取り" : "支払い"} ${incoming ? "+" : "−"}${formatNumber(tx.sats)} sats`;
  return (
    <View
      accessible
      accessibilityLabel={`${label}${tx.pending ? "（処理中）" : ""}${tx.note ? `。${tx.note}` : ""}`}
      className="flex-row items-center gap-[10px] border-t border-line py-[8px]"
    >
      <View className={`h-[30px] w-[30px] items-center justify-center rounded-full ${incoming ? "bg-soft" : "bg-chip"}`}>
        <Icon name={incoming ? "zap-filled" : "send"} size={15} tone={incoming ? "accent" : "sub"} />
      </View>
      <View className="flex-1 gap-[1px]">
        <Txt className="text-[13.5px] font-bold" numberOfLines={1}>
          {label}
          {tx.pending ? <Txt tone="sub" className="text-[12px]">（処理中）</Txt> : null}
        </Txt>
        <Txt tone="sub" className="text-[11.5px]" numberOfLines={1}>
          {[relativeTime(tx.at), tx.fee ? `手数料 ${formatNumber(tx.fee)} sats` : "", tx.note ?? ""].filter(Boolean).join(" · ")}
        </Txt>
      </View>
    </View>
  );
}

/** 最近の出入り。ウォレットが list_transactions に答えると言っているときだけ出す */
export function WalletHistory() {
  const wallet = useWallet();
  const can = wallet.status === "ready" && canListTransactions(wallet.methods);
  const [txs, setTxs] = useState<WalletTx[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 読み込み直すたびに 1 つ増やす
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!can) return;
    let alive = true;
    listWalletTransactions(20).then(
      (list) => {
        if (!alive) return;
        setTxs(list);
        setError(null);
        setLoading(false);
      },
      (e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [can, round]);
  if (!can) return null;
  return (
    <View className="gap-[2px] pt-[6px]">
      <View className="flex-row items-center justify-between pb-[4px]">
        <Txt className="text-[13px] font-bold">最近の出入り</Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="最近の出入りを読み込み直す"
          hitSlop={10}
          disabled={loading}
          onPress={() => {
            feedback.tap();
            setLoading(true);
            setRound((n) => n + 1);
          }}
          className="h-[28px] flex-row items-center gap-[4px] rounded-full bg-chip px-[10px]"
        >
          <Icon name="repost" size={13} tone="sub" />
          <Txt tone="sub" className="text-[11.5px]">
            読み込み直す
          </Txt>
        </Pressable>
      </View>
      {error ? (
        <Txt tone="hot" className="text-[12px] leading-[18px]">
          {`読み込めませんでした：${error}`}
        </Txt>
      ) : txs === null ? (
        <Loading />
      ) : txs.length === 0 ? (
        <Txt tone="sub" className="text-[12px]">
          まだ出入りはありません
        </Txt>
      ) : (
        txs.map((tx) => <TxRow key={tx.id} tx={tx} />)
      )}
    </View>
  );
}
