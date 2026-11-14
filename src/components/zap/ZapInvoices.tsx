// ウォレットをつないでいないときの Zap：受け取った請求書を、ウォレットのアプリで払う・コピーする・QR コードで読む。
// 払えたかは、届いた受領（kind 9735）で知らせる（nostr/zapWatch.ts）。しばらく届かなければ「払えたかわかりません」
import { useProfileValue } from "@nostr-dev-kit/react";
import * as Clipboard from "expo-clipboard";
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Enter } from "@/components/Enter";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { QrCode } from "@/components/QrCode";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName, formatNumber } from "@/lib/format";
import { openLightningInvoice } from "@/lib/openUrl";
import type { ZapInvoice } from "@/nostr/wallet";
import { t } from "@/i18n";

/** 請求書をウォレットのアプリに渡す。開けなければ、コピー・QR コードで払ってもらう */
export async function payInWalletApp(pr: string) {
  feedback.press();
  if (!(await openLightningInvoice(pr))) toast(t("ウォレットのアプリを開けませんでした。請求書をコピーするか、QR コードを読んでください"), "error");
}

export async function copyInvoice(pr: string) {
  feedback.tap();
  try {
    await Clipboard.setStringAsync(pr);
    toast(t("請求書をコピーしました"));
  } catch {
    toast(t("コピーできませんでした"), "error");
  }
}

function Recipient({ pubkey, sats }: { pubkey: string; sats: number }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="flex-row items-center gap-[8px]">
      <Avatar pubkey={pubkey} size={26} />
      <Txt className="flex-1 text-[13.5px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
      <Txt tone="accent" className="text-[13.5px] font-bold">{`${formatNumber(sats)} sats`}</Txt>
    </View>
  );
}

function InvoiceCard({ invoice, paid, late, many }: { invoice: ZapInvoice; paid: boolean; late: boolean; many: boolean }) {
  return (
    <View className="gap-[10px] rounded-[18px] border border-line bg-panel px-[14px] py-[12px]">
      {many ? <Recipient pubkey={invoice.recipient} sats={invoice.sats} /> : null}
      {paid ? (
        // 受領が届いた（本当に払えた）ときだけ、ぽんっと出る（届くまでは QR コードのまま）
        <Enter playKey={invoice.requestId} kind="pop" style={{ alignSelf: "flex-start" }}>
          <View className="flex-row items-center gap-[8px]">
            <Icon name="check" size={18} tone="accent" weight={3} />
            <Txt tone="accent" className="text-[14px] font-bold">
              {t("送りました")}
            </Txt>
          </View>
        </Enter>
      ) : (
        <>
          <View className="items-center" accessible accessibilityLabel={t("請求書の QR コード（{n} sats）", { n: formatNumber(invoice.sats) })}>
            {/* ウォレットのアプリ・カメラが読める形（lightning:＋請求書） */}
            <QrCode value={`lightning:${invoice.pr.toLowerCase()}`} size={many ? 168 : 216} />
          </View>
          <View className="flex-row flex-wrap justify-center gap-[8px]">
            <Button icon="zap" variant="primary" label={t("ウォレットのアプリで払う")} onPress={() => void payInWalletApp(invoice.pr)} />
            <Button icon="copy" label={t("請求書をコピー")} onPress={() => void copyInvoice(invoice.pr)} />
          </View>
          <Txt tone={late ? "hot" : "sub"} className="text-center text-[12px] leading-[18px]">
            {late ? t("払えたかわかりません。ウォレットのアプリの履歴を確かめてください（届いたらここに出ます）") : t("払われるのを待っています…")}
          </Txt>
        </>
      )}
    </View>
  );
}

/** 受け取った請求書の一覧（Zap を分けた投稿では、分けた先ごとに 1 つ） */
export function ZapInvoices({
  invoices,
  paid,
  late,
  failed,
  onRetry,
}: {
  invoices: ZapInvoice[];
  /** 払われた請求書（Zap のリクエストの id） */
  paid: Set<string>;
  late: boolean;
  /** 請求書を受け取れなかった分のわけ */
  failed: string[];
  onRetry: () => void;
}) {
  const many = invoices.length > 1;
  const done = invoices.every((i) => paid.has(i.requestId));
  const total = invoices.reduce((n, i) => n + i.sats, 0);
  return (
    <View className="gap-[10px] px-[16px] py-[12px]">
      <Txt round className="text-center text-[16px]">
        {done
          ? t("⚡ {n} sats を送りました", { n: formatNumber(total) })
          : many
            ? t("{people} 人に分けて払います（合わせて {n} sats）", { people: invoices.length, n: formatNumber(total) })
            : t("{n} sats の請求書", { n: formatNumber(total) })}
      </Txt>
      {done ? null : (
        <Txt tone="sub" className="text-center text-[12px] leading-[18px]">
          {t("ウォレットのアプリで払うと、届いたことがここに出ます")}
        </Txt>
      )}
      {invoices.map((invoice) => (
        <InvoiceCard key={invoice.requestId} invoice={invoice} paid={paid.has(invoice.requestId)} late={late} many={many} />
      ))}
      {failed.length > 0 ? (
        <Txt tone="hot" className="text-[12px] leading-[18px]">
          {t("{n} 人の分は請求書を受け取れませんでした：{reason}", { n: failed.length, reason: failed[0] })}
        </Txt>
      ) : null}
      {done ? null : (
        <View className="flex-row justify-center">
          <Button size="sm" icon="chevron-left" label={t("金額を選び直す")} onPress={onRetry} />
        </View>
      )}
    </View>
  );
}
