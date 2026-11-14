// Web 版：パスワードで暗号化して保存した鍵を開くときに、パスワードを聞く（src/nostr/keyUnlock.ts）。ルートに 1 つだけ置く
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { useState } from "react";
import { Modal, View } from "react-native";

import { t, tc } from "@/i18n";
import { displayName } from "@/lib/format";
import { useOverlayOpen } from "@/lib/overlay";
import { answerPassword, declinePassword, useUnlockRequest } from "@/nostr/keyUnlock";
import { ThemeScope, useTheme } from "@/theme/ThemeProvider";
import { Avatar } from "../Avatar";
import { Button } from "../Button";
import { Icon } from "../icons/Icon";
import { PopIn } from "../motion";
import { TextField } from "../TextField";
import { Txt } from "../Txt";

export function UnlockPrompt() {
  const request = useUnlockRequest((s) => s.request);
  const profile = useUserProfilesStore((s) => (request ? s.profiles.get(request.pubkey) : undefined));
  const { colors } = useTheme();
  const [password, setPassword] = useState("");
  useOverlayOpen(!!request);

  // 答えたら入れた文字は消す（間違えて聞き直すときも空から）
  const submit = () => {
    if (!password) return;
    setPassword("");
    answerPassword(password);
  };
  const decline = () => {
    setPassword("");
    declinePassword();
  };

  return (
    <Modal visible={!!request} transparent animationType="none" onRequestClose={decline} statusBarTranslucent>
      <ThemeScope>
        <View style={{ flex: 1, backgroundColor: "rgba(10,6,24,0.45)", alignItems: "center", justifyContent: "center", padding: 16 }}>
          {request ? (
            <PopIn from={12} style={{ width: "100%", maxWidth: 400 }}>
              <View
                accessibilityViewIsModal
                className="gap-[12px] rounded-[22px] bg-panel p-[18px]"
                style={{ boxShadow: "0 18px 50px rgba(20,10,40,0.28)" }}
              >
                <View className="flex-row items-center gap-[10px]">
                  <View>
                    <Avatar pubkey={request.pubkey} size={40} />
                    <View className="absolute bottom-[-2px] right-[-2px] h-[20px] w-[20px] items-center justify-center rounded-full bg-accent">
                      <Icon name="lock" size={12} tone="panel" />
                    </View>
                  </View>
                  <View className="flex-1">
                    <Txt round accessibilityRole="header" className="text-[16px]">
                      {t("鍵のロックを解除")}
                    </Txt>
                    <Txt tone="sub" className="text-[12px]" numberOfLines={1}>
                      {displayName(profile, request.pubkey)}
                    </Txt>
                  </View>
                </View>
                <Txt tone="sub" className="text-[13px] leading-[20px]">
                  {t("署名・DM を読むために、このブラウザに暗号化して保存した秘密鍵を開きます。保存したときのパスワードを入れてください。")}
                </Txt>
                <TextField
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t("パスワード")}
                  accessibilityLabel={t("パスワード")}
                  secureTextEntry
                  textContentType="password"
                  autoFocus
                  returnKeyType="go"
                  onSubmitEditing={submit}
                />
                {request.error ? (
                  <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
                    {request.error}
                  </Txt>
                ) : null}
                <View className="flex-row justify-end gap-[8px]">
                  <Button label={t("あとで")} onPress={decline} />
                  <Button label={tc("unlock", "解除")} variant="primary" disabled={!password} onPress={submit} />
                </View>
                <Txt tone="sub" className="text-[11px] leading-[16px]" style={{ color: colors.sub }}>
                  {t("パスワードを忘れたときは、控えておいた nsec で「アカウントを追加」からログインし直してください。")}
                </Txt>
              </View>
            </PopIn>
          ) : null}
        </View>
      </ThemeScope>
    </Modal>
  );
}
