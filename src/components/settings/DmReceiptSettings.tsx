// 設定 →「DM」：既読と入力中…を送る・見る（nostr/dm/receipts.ts）。はじめからオン（2026-11-20 本人の選択）
import { Card, SwitchRow } from "@/components/settings/parts";
import { usePrefs } from "@/lib/prefs";
import { t } from "@/i18n";

export function DmReceiptSettings() {
  const readReceipts = usePrefs((s) => s.readReceipts);
  const setReadReceipts = usePrefs((s) => s.setReadReceipts);
  const typing = usePrefs((s) => s.typingIndicator);
  const setTyping = usePrefs((s) => s.setTypingIndicator);
  return (
    <Card
      title={t("既読と入力中（1 対 1 の DM）")}
      footer={t(
        "相手も Noroshi で、オンにしているときだけ伝わります。オフにすると自分からは送らず、相手の既読・入力中も見えません（LINE と同じ考え方）。送るのは秘密鍵でログインしているときだけで、署名アプリ・ブラウザ拡張では受け取ったものを見せるだけです。",
      )}
      more={t("既読・入力中は DM と同じく暗号化して、その相手にだけ届けます（自分の控えは残しません）。既読は 3 日、入力中は 1 分でリレーから消えるよう印を付けます。グループの DM では使いません。")}
    >
      <SwitchRow label={t("既読を送る・見る")} hint={t("読んだことを相手に知らせ、相手の既読も見ます")} value={readReceipts} onChange={setReadReceipts} />
      <SwitchRow label={t("入力中を送る・見る")} hint={t("打っているあいだ「入力中…」を知らせます")} value={typing} onChange={setTyping} />
    </Card>
  );
}
