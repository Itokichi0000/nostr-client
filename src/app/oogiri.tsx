// 大喜利：みんなが出したお題（#oogiri ＋ noroshi-oogiri の印のある投稿）の一覧。
// お題を開くと、スレッドの「回答」で座布団の多い順に回答が並ぶ
import { NDKKind } from "@nostr-dev-kit/ndk";
import { router } from "expo-router";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { NoteList } from "@/components/NoteList";
import { explainReadonly } from "@/components/note/noteMenu";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";
import { useCanSign } from "@/nostr/account";
import { isOdai, OOGIRI_T } from "@/nostr/oogiri";
import { useNoteFeed } from "@/nostr/useNoteFeed";
import { t } from "@/i18n";

const FILTER = { kinds: [NDKKind.Text], "#t": [OOGIRI_T] };

export default function OogiriScreen() {
  const canSign = useCanSign();
  // 一覧（NoteList）に出すときに確かめる
  const feed = useNoteFeed(FILTER, "oogiri", undefined, { verifyOnShow: true });
  const ask = () => (canSign ? router.push({ pathname: "/compose", params: { oogiri: "1" } }) : explainReadonly());
  return (
    <ScreenFrame>
      <Window
        title={t("大喜利")}
        onClose={goBack}
        right={
          <Pressable accessibilityRole="button" accessibilityLabel={t("お題を出す")} hitSlop={6} onPress={ask} className="flex-row items-center gap-[4px] rounded-full bg-accent px-[12px] py-[6px]">
            <Icon name="plus" size={14} tone="panel" />
            <Txt tone="panel" className="text-[12.5px] font-bold">
              {t("お題を出す")}
            </Txt>
          </Pressable>
        }
      >
        <NoteList
          feed={feed}
          only={isOdai}
          header={
            <View className="flex-row items-start gap-[8px] border-b border-line px-[16px] py-[10px]">
              <Icon name="smile" size={15} tone="accent" />
              <Txt tone="sub" className="flex-1 text-[12.5px] leading-[18px]">
                {t("みんなが出したお題です。返信で答えると回答になり、おもしろい回答には「座布団一枚！」を贈れます")}
              </Txt>
            </View>
          }
          emptyText={t("まだお題がありません")}
          emptyAction={{ label: t("お題を出す"), icon: "plus", onPress: ask }}
        />
      </Window>
    </ScreenFrame>
  );
}
