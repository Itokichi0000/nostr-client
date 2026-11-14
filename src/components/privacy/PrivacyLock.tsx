// プライバシーロックの覆い（ルートに 1 つ）。ロック中・離れているあいだは、画面の上に不透明な覆いをかけて中身を見せない
// （画面の部品は捨てずに残すので、開いたときに読んでいた位置はそのまま）。
// アプリ全体のロックはどの画面でも、DM だけのロックは DM の画面（/dm…）のときだけ覆う
import { usePathname } from "expo-router";
import { useEffect, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { closeSheet } from "@/components/overlay/ActionSheet";
import { Txt } from "@/components/Txt";
import { t } from "@/i18n";
import { goBack } from "@/lib/nav";
import { inWords, unlockPrivacy, useLockRuntime, usePrivacyLock } from "@/lib/privacyLock";
import { useAccount } from "@/nostr/account";
import { useTheme } from "@/theme/ThemeProvider";

/** DM の画面か（DM の一覧・会話・DM で送る・スター・グループの作成など） */
export const isDmPath = (path: string) => /^\/dm(\/|-|$)/.test(path);

const NAME = Platform.OS === "web" ? "Touch ID" : Platform.OS === "android" ? "指紋・顔の認証" : "Face ID"; // i18n-ignore（出すときに t() を通す）

export function PrivacyLock() {
  const mode = usePrivacyLock((s) => s.mode);
  const me = useAccount((s) => s.pubkey);
  const { locked, covered, authing, failed } = useLockRuntime();
  const path = usePathname();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const onDm = isDmPath(path);
  const guards = !!me && (mode === "app" || (mode === "dm" && onDm));
  const show = guards && (locked || covered);
  const reason = mode === "dm" ? "dm" : "app";

  // 覆いが出て、ロックしていれば、すぐに 1 回だけ確かめる（断ったら、ボタンを押すまで聞き直さない）
  const asked = useRef(false);
  useEffect(() => {
    if (!show || !locked || covered) {
      if (!locked) asked.current = false;
      return;
    }
    if (asked.current) return;
    asked.current = true;
    // 開いていた下からのメニューは閉じる（メニューは覆いより上に出るので、中身が見えてしまう）
    closeSheet();
    void unlockPrivacy(reason);
  }, [show, locked, covered, reason]);

  if (!show) return null;
  return (
    <View
      // Android は elevation の大きいもの（浮いたボタンなど）が上に出るので、elevation も上げる
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.page, zIndex: 1000, elevation: 1000, paddingTop: insets.top, paddingBottom: insets.bottom }]}
      accessibilityViewIsModal
      aria-modal
      accessibilityLabel={mode === "dm" ? t("DM はロック中です") : t("Noroshi はロック中です")}
      testID="privacy-lock"
    >
      {/* 離れているあいだ（切り替え画面に写るもの）は、絵だけを出す */}
      <View className="flex-1 items-center justify-center gap-[14px] px-[28px]">
        <View className="h-[72px] w-[72px] items-center justify-center rounded-full bg-soft">
          <Icon name="lock" size={32} tone="accent" />
        </View>
        {covered && !locked ? null : (
          <>
            <Txt round className="text-center text-[19px]">
              {mode === "dm" ? t("DM はロック中です") : t("Noroshi はロック中です")}
            </Txt>
            <Txt tone="sub" className="text-center text-[13px] leading-[20px]">
              {t("{name}で本人を確かめると開きます", { name: inWords(t(NAME)) }).trim()}
            </Txt>
            <Button
              icon="key"
              variant="primary"
              size="lg"
              label={authing ? t("確かめています…") : t("{name}で開く", { name: inWords(t(NAME)) }).trim()}
              disabled={authing}
              onPress={() => void unlockPrivacy(reason)}
            />
            {failed ? (
              <Txt tone="hot" className="text-center text-[12.5px] leading-[19px]" accessibilityLiveRegion="polite">
                {t(failed)}
              </Txt>
            ) : null}
            {mode === "dm" ? <Button icon="chevron-left" label={t("もどる")} onPress={goBack} /> : null}
            <Txt tone="sub" className="text-center text-[11.5px] leading-[17px]">
              {Platform.OS === "web"
                ? t("Touch ID が出ないときは、Mac のふたを開けるか、Touch ID のキーボードで。失敗が続いたときは、Mac をロックしてパスワードで解除してから")
                : t("確かめられないときは、端末をロックしてパスコードで解除してから、もう一度お試しください")}
            </Txt>
          </>
        )}
      </View>
    </View>
  );
}
