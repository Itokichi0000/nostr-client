// 署名（遊び機能 signature）：機能がオンで、投稿するアカウントに署名の絵があるとき、投稿の最後に絵の URL を付ける（imeta も）。
// 札は出さない（いつも働く）。返信・コミュニティ・書き直しには付けない。連投に分けられる長さの投稿にも付けない
// （分けると最後の投稿に付くため。lib/signatureText.ts）。署名を描く・外すのは、設定 →「遊び機能」（components/settings/play/signature.tsx）
import { t } from "@/i18n";
import { signatureOf } from "@/lib/signature";
import { withSignature } from "@/lib/signatureText";
import { registerComposePlay } from "./registry";

registerComposePlay({
  id: "signature",
  flag: "signature",
  icon: "pencil",
  label: "署名を付ける", // i18n-ignore
  short: "署名", // i18n-ignore
  ambient: true,
  available: (ctx) => (ctx.plain || ctx.isQuote) && !!signatureOf(ctx.author),
  apply: (draft, _value, ctx) => {
    const sig = signatureOf(ctx.author);
    // 説明（alt）は「署名」。絵を出さないクライアント・読み上げでも、何の絵かがわかるように
    return sig ? withSignature(draft, sig, t("署名")) : draft;
  },
});
