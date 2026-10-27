// 足あと：自分のプロフィールを見た人（新しい順）。見た人のアプリが、自分にだけ暗号化して知らせたもの（nostr/footprints.ts）
import { FlashList } from "@shopify/flash-list";
import { useEffect } from "react";
import { Pressable, View } from "react-native";

import { Icon } from "@/components/icons/Icon";
import { ListGuard } from "@/components/ListGuard";
import { PersonRow } from "@/components/PersonRow";
import { EmptyState } from "@/components/Placeholders";
import { ScreenFrame } from "@/components/ScreenFrame";
import { Txt } from "@/components/Txt";
import { Window } from "@/components/Window";
import { feedback } from "@/lib/feedback";
import { relativeTime } from "@/lib/format";
import { goBack } from "@/lib/nav";
import { usePrefs } from "@/lib/prefs";
import { RECYCLE_POOL } from "@/lib/recyclePool";
import { useAccount, useSignerMode } from "@/nostr/account";
import { markFootprintsSeen, useFootprintList, type Footprint } from "@/nostr/footprints";

/** 足あとを残すかどうかの切り替えと、しくみの説明 */
function About() {
  const on = usePrefs((s) => s.leaveFootprints);
  const setOn = usePrefs((s) => s.setLeaveFootprints);
  const mode = useSignerMode();
  const silent = mode === "local";
  return (
    <View className="gap-[10px] border-b border-line px-[14px] py-[12px]">
      <View className="flex-row items-start gap-[8px] rounded-[16px] bg-soft px-[12px] py-[10px]">
        <Icon name="footprints" size={15} tone="accent" />
        <Txt className="flex-1 text-[12.5px] leading-[19px]">
          Noroshi を使っている人があなたのプロフィールを見ると、ここに残ります。届くのはあなたにだけで（DM と同じ暗号化）、ほかの人にはわかりません
        </Txt>
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="自分も足あとを残す"
        accessibilityState={{ checked: on }}
        onPress={() => {
          feedback.tap();
          setOn(!on);
        }}
        className="flex-row items-center gap-[12px]"
      >
        <View className="flex-1 gap-[2px]">
          <Txt className="text-[14px] font-bold">自分も足あとを残す</Txt>
          <Txt tone="sub" className="text-[11.5px] leading-[16px]">
            {silent
              ? "ほかの人のプロフィールを 3 秒ほど見ると、その人にだけ知らせます（同じ人には 6 時間に 1 回）"
              : "いまのログインのしかたでは残しません（リモート署名・ブラウザ拡張は、そのたびに確認が出るため）"}
          </Txt>
        </View>
        <View className={`h-[30px] w-[50px] justify-center rounded-full px-[3px] ${on ? "bg-accent" : "bg-line"}`}>
          <View className="h-[24px] w-[24px] rounded-full bg-panel" style={{ alignSelf: on ? "flex-end" : "flex-start", boxShadow: "0 1px 3px rgba(0,0,0,0.25)" }} />
        </View>
      </Pressable>
    </View>
  );
}

function Row({ item, isNew }: { item: Footprint; isNew: boolean }) {
  return (
    <View className={isNew ? "bg-soft" : undefined}>
      <PersonRow
        pubkey={item.pubkey}
        sub={
          <View className="flex-row items-center gap-[6px]">
            <Icon name="footprints" size={12} tone={isNew ? "accent" : "sub"} />
            <Txt tone={isNew ? "accent" : "sub"} className="text-[12px]" numberOfLines={1}>
              {relativeTime(item.at)}
              {item.count > 1 ? ` · ${item.count} 回` : ""}
            </Txt>
          </View>
        }
        right={
          isNew ? (
            <View className="rounded-full bg-accent px-[8px] py-[2px]">
              <Txt tone="panel" className="text-[10.5px] font-bold">
                NEW
              </Txt>
            </View>
          ) : null
        }
      />
    </View>
  );
}

export default function FootprintsScreen() {
  const me = useAccount((s) => s.pubkey);
  const { items, seenAt } = useFootprintList(me);
  // 開いたときの「見た」の印で、新しいものに色を付けたままにする（離れるときに印を進める）
  useEffect(() => {
    if (!me) return;
    return () => markFootprintsSeen(me);
  }, [me]);
  return (
    <ScreenFrame>
      <Window title="足あと" onClose={goBack}>
        <ListGuard>
          <FlashList
            maxItemsInRecyclePool={RECYCLE_POOL}
            data={items}
            keyExtractor={(f) => f.pubkey}
            ListHeaderComponent={
              <View>
                <About />
                {items.length > 0 ? (
                  <Txt tone="sub" className="px-[14px] pb-[2px] pt-[10px] text-[11.5px]">
                    この 90 日で {items.length} 人
                  </Txt>
                ) : null}
              </View>
            }
            renderItem={({ item }) => <Row item={item} isNew={item.at > seenAt} />}
            ListEmptyComponent={<EmptyState title="まだ足あとはありません" body="だれかがあなたのプロフィールを見ると、ここに並びます" />}
          />
        </ListGuard>
      </Window>
    </ScreenFrame>
  );
}
