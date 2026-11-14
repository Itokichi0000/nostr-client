// 投稿の「⋯」→「そのほか」に足す 1 行：ブックマークを公開・非公開のどちらで入れるかを、そのつど選ぶ
// （上の段の「ブックマーク」は、設定の「はじめから非公開」に従う）。非公開は自分あてに暗号化して、ほかの人には見えない
import type { NDKEvent } from "@nostr-dev-kit/ndk";

import { feedback } from "@/lib/feedback";
import { isBookmarked, isPrivateBookmark, setBookmark, useListPrefs } from "@/nostr/lists";
import { toast } from "../overlay/Toast";
import type { SheetItem } from "../overlay/ActionSheet";
import { bookmarkedToast } from "./noteMenu";
import { t } from "@/i18n";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 入れていなければ「既定でないほう」で入れる、入れていれば公開・非公開を入れ替える */
export function bookmarkPrivacyItem(event: NDKEvent): SheetItem {
  const saved = isBookmarked(event.id);
  const toPrivate = saved ? !isPrivateBookmark(event.id) : !useListPrefs.getState().bookmarkPrivate;
  const label = saved ? (toPrivate ? t("ブックマークを非公開にする") : t("ブックマークを公開にする")) : toPrivate ? t("非公開でブックマーク") : t("公開でブックマーク");
  return {
    label,
    icon: toPrivate ? "lock" : "bookmark",
    hint: toPrivate ? t("自分あてに暗号化して入れます（ほかの人には見えません）") : t("だれでも見られる形で入れます"),
    onPress: () => {
      feedback.pop(true);
      setBookmark(event, true, toPrivate)
        .then(() => bookmarkedToast(toPrivate ? t("非公開でブックマークしました") : t("公開でブックマークしました")))
        .catch((e: unknown) => {
          feedback.error();
          toast(errText(e), "error");
        });
    },
  };
}
