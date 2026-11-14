// 設定 → 投稿：送信の取り消し・アプリの名前（NIP-89）・書き直しの出し方（kind 1010）・下書きをそろえる（NIP-37）
import { t } from "@/i18n";
import { usePrefs } from "@/lib/prefs";
import { usePostOptions, type EditMode } from "@/lib/postOptions";
import { Card, ChoiceRow, SwitchRow } from "./parts";

const editModes = (): { id: EditMode; label: string; desc: string }[] => [
  { id: "edit", label: t("編集として出す"), desc: t("元の投稿を残して中身を直します。いいね・返信は残ります（編集に対応していないアプリでは、元の文のまま見えます）") },
  { id: "rewrite", label: t("消して出し直す"), desc: t("新しく上げてから元の投稿を消します。どのアプリでも新しい文が見えますが、反応は引き継がれません") },
];

export function PostingSettings() {
  const o = usePostOptions();
  const undoSend = usePrefs((s) => s.undoSend);
  const setUndoSend = usePrefs((s) => s.setUndoSend);
  return (
    <>
      <Card title={t("送るとき")} footer={t("アプリの名前を付けると、どのアプリを使っているかがほかの人にわかります（初めはオフ）。")}>
        <SwitchRow label={t("投稿を 5 秒待ってから上げる")} hint={t("「取り消す」で下書きに戻せます")} value={undoSend} onChange={setUndoSend} />
        <SwitchRow
          label={t("投稿にアプリの名前（Noroshi）を付ける")}
          hint={t("ほかの人のアプリに「via Noroshi」と出ます")}
          value={o.clientTag}
          onChange={(v) => o.set({ clientTag: v })}
        />
      </Card>
      <Card title={t("書き直すとき")}>
        <ChoiceRow label={t("初めの出し方")} title={t("書き直すときの初めの出し方")} options={editModes()} value={o.editMode} onChange={(id) => o.set({ editMode: id })} />
      </Card>
      <Card
        title={t("下書き")}
        footer={t("自分だけが読めるように暗号化して置き、90 日で消えます。")}
        more={t("リモート署名・ブラウザ拡張でログインしていると、そろえるときに暗号化の確認が出ます。送るのは投稿画面を閉じたとき、読むのは下書きの一覧を開いたときだけです。")}
      >
        <SwitchRow label={t("下書きをほかの端末とそろえる")} hint={t("iPhone・Mac・Web のどこでも続きを書けます")} value={o.syncDrafts} onChange={(v) => o.set({ syncDrafts: v })} />
      </Card>
    </>
  );
}
