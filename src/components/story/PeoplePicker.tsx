// フォローの人から何人かを選ぶ画面（上に重ねる）。けむりを「選んだ人だけ」に見せるとき（MAX_CHOSEN 人まで）、バッジを贈るときに使う。
// 選んだ人は上にまとめて並べる
import type { NDKUserProfile } from "@nostr-dev-kit/ndk";
import { useFollows, useUserProfilesStore } from "@nostr-dev-kit/react";
import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast, ToastHost } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { useKeyboardInset } from "@/hooks/useKeyboardInset";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { useOverlayOpen } from "@/lib/overlay";
import { usePreloadProfiles } from "@/nostr/directory";
import { MAX_CHOSEN } from "@/nostr/stories";
import { ThemeScope } from "@/theme/ThemeProvider";
import { t } from "@/i18n";

function Row({ pubkey, on, onPress }: { pubkey: string; on: boolean; onPress: () => void }) {
  const profile = useUserProfilesStore((s) => s.profiles.get(pubkey));
  const name = displayName(profile, pubkey);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={name}
      onPress={onPress}
      className={`flex-row items-center gap-[10px] px-[14px] py-[9px] ${on ? "bg-soft" : ""}`}
    >
      <Avatar pubkey={pubkey} size={38} />
      <Txt className="flex-1 text-[14.5px] font-bold" numberOfLines={1}>
        {name}
      </Txt>
      <View className={`h-[24px] w-[24px] items-center justify-center rounded-full ${on ? "bg-accent" : "border-line"}`} style={{ borderWidth: on ? 0 : 2 }}>
        {on ? <Icon name="check" size={14} tone="panel" weight={3} /> : null}
      </View>
    </Pressable>
  );
}

const NO_PEOPLE: string[] = [];
const NO_PROFILES = new Map<string, NDKUserProfile>();

export function PeoplePicker({
  visible,
  initial,
  onDone,
  onClose,
  title = t("見せる人を選ぶ"),
  searchLabel = t("見せる人を名前でさがす"),
  max = MAX_CHOSEN,
  doneLabel = (n) => t("{n} 人に決める", { n }),
}: {
  visible: boolean;
  initial: string[];
  onDone: (people: string[]) => void;
  onClose: () => void;
  title?: string;
  searchLabel?: string;
  max?: number;
  doneLabel?: (n: number) => string;
}) {
  useOverlayOpen(visible);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const follows = useFollows();
  const [picked, setPicked] = useState<string[]>(initial);
  const [q, setQ] = useState("");
  // 開くたびに、渡された選び方から始める（openedAt は開いた回数。並べ替えの決め直しにも使う）
  const [wasVisible, setWasVisible] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setPicked(initial);
      setQ("");
      setOpenedAt((n) => n + 1);
    }
  }
  // 閉じているあいだは何も作らない（呼ぶ側は置いたままにすることがあり、そのたびにフォローの全員を並べ直していた）
  const people = useMemo(() => (visible ? [...new Set([...initial, ...follows])] : NO_PEOPLE), [visible, initial, follows]);
  usePreloadProfiles(visible ? people.slice(0, 300) : NO_PEOPLE);
  // 名簿は開いているあいだだけ見る（閉じているあいだに名前が届いても描き直さない）
  const profiles = useUserProfilesStore((s) => (visible ? s.profiles : NO_PROFILES));
  const set = useMemo(() => new Set(picked), [picked]);
  const shown = useMemo(() => {
    if (!visible) return NO_PEOPLE;
    const needle = q.trim().toLowerCase();
    return people
      .filter((p) => !needle || displayName(profiles.get(p), p).toLowerCase().includes(needle) || p.startsWith(needle))
      .sort((a, b) => Number(set.has(b)) - Number(set.has(a)))
      .slice(0, 300);
    // 選ぶたびに並びが動かないよう、並べ替えは開いたとき・さがしたときの選び方で決める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, people, q, profiles, openedAt]);
  const toggle = (pk: string) => {
    if (set.has(pk)) return setPicked(picked.filter((p) => p !== pk));
    if (picked.length >= max) return toast(t("選べるのは {n} 人までです", { n: max }), "error");
    feedback.tap();
    setPicked([...picked, pk]);
  };
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <ThemeScope>
        <View style={{ flex: 1, backgroundColor: "rgba(10,6,24,0.45)", justifyContent: "flex-end" }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("閉じる")} onPress={onClose} style={{ flex: 1 }} />
          <View
            accessibilityViewIsModal
            className="self-center overflow-hidden rounded-t-[24px] bg-panel"
            style={{ width: "100%", maxWidth: 560, height: "78%", paddingBottom: Math.max(insets.bottom, 12) + keyboard }}
          >
            <View className="gap-[10px] px-[16px] pb-[8px] pt-[16px]">
              <View className="flex-row items-center gap-[8px]">
                <Txt round accessibilityRole="header" className="flex-1 text-[17px]">
                  {title}
                </Txt>
                <Txt tone="sub" className="text-[12.5px]">
                  {t("{k} / {n} 人", { k: picked.length, n: max })}
                </Txt>
              </View>
              <TextField value={q} onChangeText={setQ} placeholder={t("名前でさがす")} accessibilityLabel={searchLabel} />
            </View>
            <FlatList
              data={shown}
              keyExtractor={(p) => p}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => <Row pubkey={item} on={set.has(item)} onPress={() => toggle(item)} />}
              ListEmptyComponent={
                <Txt tone="sub" className="px-[16px] py-[20px] text-center text-[13px]">
                  {follows.size === 0 ? t("フォローしている人から選べます") : t("見つかりませんでした")}
                </Txt>
              }
            />
            <View className="flex-row gap-[8px] px-[16px] pt-[10px]">
              {picked.length > 0 ? <Button label={t("選び直す")} onPress={() => setPicked([])} /> : null}
              <View className="flex-1">
                <Button variant="primary" icon="check" label={picked.length > 0 ? doneLabel(picked.length) : t("閉じる")} onPress={() => (picked.length > 0 ? onDone(picked) : onClose())} />
              </View>
            </View>
          </View>
        </View>
        {/* 知らせ（「選べるのは N 人まで」など）は、この Modal の上に出す（ルートの置き場は Modal の下に隠れる。hostStack.ts） */}
        {visible ? <ToastHost /> : null}
      </ThemeScope>
    </Modal>
  );
}
