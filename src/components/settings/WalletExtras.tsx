// 設定 → ウォレット（NWC）に足すもの：ワンタップでつなぐ（NWC-07）・最近の出入り（list_transactions）
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";

import { Loading } from "@/components/Cursor";
import { Icon } from "@/components/icons/Icon";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { formatNumber, relativeTime } from "@/lib/format";
import { startNwcPairing } from "@/nostr/nwcPairing";
import { canListTransactions, listWalletTransactions, useWallet, type WalletTx } from "@/nostr/wallet";
import { Block, Card, Row, RowLine } from "./parts";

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
        t("つなげるウォレットのアプリが見つかりません"),
        t("Alby Go・Primal など、NWC のつなぎ方に対応したウォレットのアプリを入れてから押してください。入れない場合は、ウォレットで発行した接続文字列を下に貼り付けます。"),
      );
  };
  return (
    <Row
      icon="zap"
      iconColor="#f7931a"
      bold
      label={busy ? t("開いています…") : t("ウォレットのアプリでつなぐ")}
      // 接続文字列は satsosnostr:// で戻ってくる。同じ名前を名乗るほかのアプリに横取りされることがあるので、上限を小さく（2026-11-03 の点検）
      hint={t("Alby Go・Primal などが開きます。ウォレットの側で、使える金額の上限（予算）を小さめに決めてください")}
      disabled={busy}
      onPress={() => void pair()}
    />
  );
}

function TxRow({ tx }: { tx: WalletTx }) {
  const incoming = tx.dir === "in";
  const label = incoming ? t("受け取り +{n} sats", { n: formatNumber(tx.sats) }) : t("支払い −{n} sats", { n: formatNumber(tx.sats) });
  return (
    <View
      accessible
      accessibilityLabel={`${label}${tx.pending ? t("（処理中）") : ""}${tx.note ? t("。{note}", { note: tx.note }) : ""}`}
      className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[9px]"
    >
      <RowLine inset={58} />
      <View className={`h-[30px] w-[30px] items-center justify-center rounded-full ${incoming ? "bg-soft" : "bg-chip"}`}>
        <Icon name={incoming ? "zap-filled" : "send"} size={15} tone={incoming ? "accent" : "sub"} />
      </View>
      <View className="min-w-0 flex-1 gap-[1px]">
        <Txt className="text-[14.5px] font-bold" numberOfLines={1}>
          {label}
          {tx.pending ? <Txt tone="sub" className="text-[12px]">{t("（処理中）")}</Txt> : null}
        </Txt>
        <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
          {[relativeTime(tx.at), tx.fee ? t("手数料 {n} sats", { n: formatNumber(tx.fee) }) : "", tx.note ?? ""].filter(Boolean).join(" · ")}
        </Txt>
      </View>
    </View>
  );
}

/** 最近の出入り（設定のカード）。ウォレットが list_transactions に答えると言っているときだけ出す */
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
    <Card title={t("最近の出入り")}>
      <Row
        icon="repost"
        label={t("読み込み直す")}
        chevron={false}
        accessibilityLabel={t("最近の出入りを読み込み直す")}
        disabled={loading}
        onPress={() => {
          feedback.tap();
          setLoading(true);
          setRound((n) => n + 1);
        }}
      />
      {error ? (
        <Block>
          <Txt tone="hot" className="text-[12.5px] leading-[18px]">
            {t("読み込めませんでした：{error}", { error })}
          </Txt>
        </Block>
      ) : txs === null ? (
        <Block>
          <Loading />
        </Block>
      ) : txs.length === 0 ? (
        <Row label={t("まだ出入りはありません")} tone="sub" />
      ) : (
        txs.map((tx) => <TxRow key={tx.id} tx={tx} />)
      )}
    </Card>
  );
}
