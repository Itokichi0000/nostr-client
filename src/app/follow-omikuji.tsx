// フォローおみくじ（遊び機能 followOmikuji。初期オフ）：1 日 1 人、フォローの外のおすすめから、日付で決まる人を出す。
// 候補は「見つける」と同じ（nostr/discover.ts：フォローの人が 2 人以上フォローしている人。署名を確かめたフォロー一覧から数える）。
// 選び方は lib/play/collectMath.ts の omikujiPick（日本時間の日付と自分の公開鍵。候補が届く順によらない）。押すとプロフィール
import { useFollows } from "@nostr-dev-kit/react";
import { ScrollView, View } from "react-native";

import { PlayOff } from "@/components/collect/PlayOff";
import { Icon } from "@/components/icons/Icon";
import { FollowButton, PersonRow } from "@/components/PersonRow";
import { EmptyState, SkeletonRows } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { t } from "@/i18n";
import { useMinuteNow } from "@/lib/clock";
import { goBack } from "@/lib/nav";
import { jstDay, omikujiPick } from "@/lib/play/collectMath";
import { usePlay } from "@/lib/play/flags";
import { useAccount } from "@/nostr/account";
import { useFriendsOfFriends } from "@/nostr/discover";

/** 候補にする数（よくフォローされている順に上から） */
const CANDIDATES = 40;

export default function FollowOmikujiScreen() {
  const on = usePlay("followOmikuji");
  const me = useAccount((s) => s.pubkey);
  const follows = useFollows();
  const { list, loading } = useFriendsOfFriends(me, follows, CANDIDATES, { enabled: on });
  const day = jstDay(useMinuteNow());
  // 読み終わってから選ぶ（読み込みの途中で候補が増えると、選ばれる人が変わってしまう）
  const pick = !loading && me ? omikujiPick(list.map((s) => s.pubkey), day, me) : null;
  const why = pick ? list.find((s) => s.pubkey === pick) : undefined;
  return (
    <ScreenFrame>
      <Window title={t("フォローおみくじ")} onClose={goBack}>
        {!on ? (
          <PlayOff name={t("フォローおみくじ")} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 14, gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }}>
            <View className="items-center gap-[6px] pt-[6px]">
              <Icon name="compass" size={28} tone="accent" />
              <Txt round className="text-[20px] font-bold">
                {t("今日のご縁")}
              </Txt>
              <Txt tone="sub" className="text-center text-[12.5px] leading-[18px]">
                {t("フォローしている人たちがよくフォローしている人から、1 日 1 人を選びます（{day}）", { day })}
              </Txt>
            </View>
            {loading ? (
              <SkeletonRows count={1} />
            ) : pick ? (
              <View testID="follow-omikuji-pick" className="overflow-hidden rounded-[18px] border border-line bg-panel">
                <PersonRow pubkey={pick} sub={why ? <Txt tone="sub" className="text-[12px]">{t("フォローしている {n} 人がフォローしています", { n: why.count })}</Txt> : undefined} right={<FollowButton pubkey={pick} />} />
              </View>
            ) : (
              <EmptyState title={t("今日のご縁はまだ見つかりません")} body={follows.size === 0 ? t("まず何人かフォローすると、そのつながりから見つけられます") : t("フォローしている人のフォロー一覧が届いていません")} />
            )}
            <Txt tone="sub" className="text-center text-[11.5px]">
              {t("明日になると、別の人に変わります")}
            </Txt>
          </ScrollView>
        )}
      </Window>
    </ScreenFrame>
  );
}
