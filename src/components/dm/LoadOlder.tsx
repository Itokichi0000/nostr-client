// 「もっと前の DM を読む」。購読は新しい封筒を 500 件までしか読まないので、それより前はここから遡って読む
import { ActivityIndicator, Pressable, View } from "react-native";

import { Txt } from "@/components/Txt";
import { useTheme } from "@/theme/ThemeProvider";
import { useCanSign } from "@/nostr/account";
import { Alert } from "@/lib/alert";
import { loadOlderDms, rereadAllDms, useDmStore } from "@/nostr/dm/store";
import { t } from "@/i18n";
import { useSimpleMode } from "@/lib/simpleMode";

export function LoadOlderDms({ compact = false }: { compact?: boolean }) {
  const { colors } = useTheme();
  const canSign = useCanSign();
  const older = useDmStore((s) => s.older);
  const ready = useDmStore((s) => s.ready);
  const hasAny = useDmStore((s) => Object.keys(s.byPeer).length > 0);
  if (!canSign || !ready) return null;
  const showOlder = hasAny && older !== "done";
  // 会話の中（compact）は「もっと前」だけ。一覧では、会話が 1 つもなくても「最初から読み直す」を出す
  // かんたん表示で会話が 1 つもないあいだは、取り戻しの入り口を出さない（はじめての人には関係がない）
  const simple = useSimpleMode();
  if (!showOlder && compact) return null;
  if (!showOlder && simple && !hasAny) return null;
  return (
    <View
      className={`items-center ${compact ? "pb-[6px] pt-[2px]" : "py-[14px]"}`}
    >
      {showOlder ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("もっと前の DM を読む")}
          disabled={older === "loading"}
          onPress={() => void loadOlderDms()}
          hitSlop={6}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          className="flex-row items-center gap-[8px] rounded-full bg-chip px-[14px] py-[7px]"
        >
          {older === "loading" ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : null}
          <Txt tone="sub" className="text-[12.5px] font-bold">
            {older === "loading"
              ? t("前の DM を読んでいます…")
              : t("もっと前の DM を読む")}
          </Txt>
        </Pressable>
      ) : null}
      {compact ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("DM を最初から読み直す")}
          onPress={confirmReread}
          hitSlop={6}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          // 取り戻しのための入り口なので残すが、主ボタン（メッセージを書く・もっと前の DM を読む）と並んで迷わせないよう、離して小さく
          className={`${hasAny ? "mt-[10px]" : "mt-[36px]"} px-[10px] py-[4px]`}
        >
          <Txt tone="sub" className="text-center text-[11.5px]">
            {t("前の DM が見つからないとき：最初から読み直す")}
          </Txt>
        </Pressable>
      )}
    </View>
  );
}

/** 「DM を最初から読み直す」の確かめ（ほかの画面からも呼べる） */
export function confirmReread() {
  Alert.alert(
    t("DM を最初から読み直す"),
    t("届いている DM をすべてもう一度開きます。署名アプリ・ブラウザ拡張に、DM の数だけ復号の確認が出ることがあります。読めている DM はそのまま残ります。"),
    [
      { text: t("やめる"), style: "cancel" },
      { text: t("読み直す"), onPress: () => rereadAllDms() },
    ],
  );
}
