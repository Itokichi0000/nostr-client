// アカウントの切り替えメニュー。マイページの「アカウント」と、下のメニューのアイコンの長押しから開く
import { useUserProfilesStore } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useCallback } from "react";

import { t } from "@/i18n";
import { displayName } from "@/lib/format";
import { SIGNER_LABEL, useAccount, useAccounts, useSwitchAccount } from "@/nostr/account";
import { openSheet } from "../overlay/ActionSheet";
import { toast } from "../overlay/Toast";

export function useAccountSwitcher() {
  const me = useAccount((s) => s.pubkey);
  const accounts = useAccounts();
  const switchAccount = useSwitchAccount();
  return useCallback(() => {
    const profiles = useUserProfilesStore.getState().profiles;
    openSheet({
      title: t("アカウントを切り替え"),
      items: [
        ...accounts.map((a) => ({
          label: displayName(profiles.get(a.pubkey), a.pubkey),
          icon: a.pubkey === me ? ("check" as const) : ("user" as const),
          tone: a.pubkey === me ? ("accent" as const) : undefined,
          hint: `${t(SIGNER_LABEL[a.mode])}${a.pubkey === me ? t("・使用中") : ""}`,
          onPress: () => {
            if (a.pubkey === me) return;
            switchAccount(a.pubkey);
            toast(t("{name} に切り替えました", { name: displayName(profiles.get(a.pubkey), a.pubkey) }));
          },
        })),
        { label: t("アカウントを追加・新しく作る"), icon: "plus" as const, onPress: () => router.push("/account-add") },
      ],
    });
  }, [accounts, me, switchAccount]);
}
