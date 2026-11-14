import { HighlightsList, useHighlightsFeed } from "@/components/home/HighlightsList";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { t } from "@/i18n";

/** 今日のハイライト：フォローの人のこの 24 時間の投稿を、反応の多い順に 10 件（スマホはホームのタブ「ハイライト」） */
export default function HighlightsScreen() {
  const feed = useHighlightsFeed();
  return (
    <ScreenFrame>
      <Window title={t("今日のハイライト")} onClose={goBack}>
        <HighlightsList feed={feed} />
      </Window>
    </ScreenFrame>
  );
}
