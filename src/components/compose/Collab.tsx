// 投稿画面の「いっしょに書いた人」（共同投稿。Instagram のコラボ投稿のようなもの）。
// 選んだ人ごとに ["p", 公開鍵] と ["noroshi-collab", 公開鍵] を付ける（nostr/collabTags.ts）。
// 相手の Noroshi には通知に「共同投稿のお願い」が出て、承認すると相手のリポストとして出る（nostr/collab.ts）
import { useProfileValue } from "@nostr-dev-kit/react";
import { useState } from "react";
import { View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/icons/Icon";
import { openSheet } from "@/components/overlay/ActionSheet";
import { PeoplePicker } from "@/components/story/PeoplePicker";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { cleanPeople, MAX_COLLABORATORS } from "@/nostr/collabTags";
import { t } from "@/i18n";

/** 投稿画面が持つ「いっしょに書いた人」と、選ぶ画面を開いているか */
export function useCollabPeople() {
  const [people, setPeople] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  return { people, setPeople, picking, setPicking };
}
export type CollabPeopleState = ReturnType<typeof useCollabPeople>;

/** 「そのほか」の一覧の行・決めたときの札の文（1 人目の名前を出す） */
export function useCollabOptionText(people: readonly string[]): string {
  const first = useProfileValue(people[0]);
  if (people.length === 0) return t("いっしょに書いた人");
  const name = displayName(first, people[0]);
  return people.length === 1 ? t("{name} と共同投稿", { name }) : t("{name} ほか {n} 人と共同投稿", { name, n: people.length - 1 });
}

/** 札・行を押したとき：まだ選んでいなければ選ぶ画面、選んであれば選び直す・やめる */
export function runCollabOption(state: CollabPeopleState) {
  if (state.people.length === 0) return state.setPicking(true);
  openSheet({
    title: t("{n} 人との共同投稿", { n: state.people.length }),
    items: [
      { label: t("いっしょに書いた人を選び直す"), icon: "users", onPress: () => state.setPicking(true) },
      { label: t("共同投稿をやめる"), icon: "close", tone: "hot", onPress: () => state.setPeople([]) },
    ],
  });
}

/** 選ぶ画面（開いているときだけ置く。置いたままだと、投稿画面で 1 文字打つたびにフォローの全員の並びを作り直す） */
export function CollabPickerHost({ state, author }: { state: CollabPeopleState; author: string | null | undefined }) {
  if (!state.picking) return null;
  return (
    <PeoplePicker
      visible
      initial={state.people}
      onDone={(picked) => {
        state.setPicking(false);
        const chosen = cleanPeople(picked, author);
        if (chosen.length > 0) feedback.tap();
        state.setPeople(chosen);
      }}
      onClose={() => state.setPicking(false)}
      title={t("いっしょに書いた人を選ぶ")}
      searchLabel={t("いっしょに書いた人を名前でさがす")}
      max={MAX_COLLABORATORS}
      doneLabel={(n) => (n === 0 ? t("共同投稿にしない") : t("{n} 人と共同投稿にする", { n }))}
    />
  );
}

function PersonChip({ pubkey }: { pubkey: string }) {
  const profile = useProfileValue(pubkey);
  return (
    <View className="max-w-[150px] flex-row items-center gap-[5px] rounded-full bg-chip py-[3px] pl-[3px] pr-[9px]">
      <Avatar pubkey={pubkey} size={22} />
      <Txt className="shrink text-[12.5px] font-bold" numberOfLines={1}>
        {displayName(profile, pubkey)}
      </Txt>
    </View>
  );
}

/** 本文の下に出す、選んだ人の並びと説明（選んでいないとき・使えない投稿の形のときは何も出さない） */
export function CollabPanel({ state, usable }: { state: CollabPeopleState; usable: boolean }) {
  if (state.people.length === 0 || !usable) return null;
  return (
    <View className="gap-[8px] border-t border-line bg-panel px-[12px] py-[10px]" testID="collab-panel">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="users" size={15} tone="accent" />
        <Txt round className="flex-1 text-[13px]">
          {t("いっしょに書いた人")}
        </Txt>
      </View>
      <View className="flex-row flex-wrap" style={{ gap: 6 }}>
        {state.people.map((pk) => (
          <PersonChip key={pk} pubkey={pk} />
        ))}
      </View>
      <Txt tone="sub" className="text-[11px] leading-[16px]">
        {t("相手に通知が届き、承認すると相手のリポストとして出て、名前が並びます。承認するまで相手の名前は出ません")}
      </Txt>
    </View>
  );
}
