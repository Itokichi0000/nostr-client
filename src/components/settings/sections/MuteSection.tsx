// 設定 → ミュート：ミュートする言葉・ミュートした人・リポストを非表示にした人・ミュート一覧をそろえる
import { useProfileValue } from "@nostr-dev-kit/react";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { untilText } from "@/components/SendTimePicker";
// Amethyst・リスト：ミュート一覧をそろえる
import { MuteSyncSettings } from "@/components/settings/ListSyncSettings";
import { Block, ButtonRow, Card, Row, RowLine } from "@/components/settings/parts";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useMuteUntil } from "@/nostr/mute";

/** ミュート・リポストの非表示にした人の 1 行（カードの中）。右に期限と × */
function MutedUser({ pubkey, onUnmute, what: whatProp }: { pubkey: string; onUnmute: () => void; what?: string }) {
  const what = whatProp ?? t("ミュート");
  const profile = useProfileValue(pubkey);
  const until = useMuteUntil(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
      <RowLine inset={58} />
      <Avatar pubkey={pubkey} size={30} />
      <Txt className="min-w-0 flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      {until ? (
        <Txt tone="sub" className="text-[12px]">
          {untilText(until)}
        </Txt>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name} の{what}を解除", { name, what })} hitSlop={10} onPress={onUnmute} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="close" size={14} tone="sub" weight={2.4} />
      </Pressable>
    </View>
  );
}

export function MuteSection() {
  const prefs = usePrefs();
  const [word, setWord] = useState("");

  const addMutedWord = () => {
    if (!word.trim()) return;
    prefs.addMutedWord(word);
    setWord("");
  };

  return (
    <>
      <Card title={t("ミュートする言葉")} footer={t("この言葉を含む投稿を隠します。")}>
        <Block>
          <View className="flex-row items-center gap-[8px]">
            <View className="min-w-0 flex-1">
              <TextField value={word} onChangeText={setWord} placeholder={t("隠したい言葉")} accessibilityLabel={t("ミュートする言葉")} returnKeyType="done" onSubmitEditing={addMutedWord} />
            </View>
            <Button icon="plus" label={t("足す")} variant="accent" disabled={!word.trim()} onPress={addMutedWord} />
          </View>
          {prefs.mutedWords.length > 0 ? (
            <ButtonRow>
              {prefs.mutedWords.map((w) => (
                <Button
                  key={w}
                  label={`${w} ×`}
                  size="sm"
                  accessibilityHint={t("押すと外します")}
                  onPress={() => {
                    feedback.tap();
                    prefs.removeMutedWord(w);
                  }}
                />
              ))}
            </ButtonRow>
          ) : null}
        </Block>
      </Card>
      <Card title={t("ミュートした人")} footer={t("投稿の「⋯」・プロフィールからミュートできます。NIP-51 のミュート一覧の人も隠します。")}>
        {prefs.mutedPubkeys.length > 0 ? (
          prefs.mutedPubkeys.map((p) => <MutedUser key={p} pubkey={p} onUnmute={() => prefs.toggleMutedPubkey(p)} />)
        ) : (
          <Row label={t("まだいません")} tone="sub" />
        )}
      </Card>
      {prefs.hideRepostsOf.length > 0 ? (
        <Card title={t("リポストを非表示にした人")}>
          {prefs.hideRepostsOf.map((p) => (
            <MutedUser key={`rp:${p}`} pubkey={p} what={t("リポストの非表示")} onUnmute={() => prefs.setHideReposts(p, false)} />
          ))}
        </Card>
      ) : null}
      <MuteSyncSettings />
    </>
  );
}
