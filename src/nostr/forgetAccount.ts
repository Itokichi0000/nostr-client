// アカウントを、この端末から消してログアウトする（設定の「ログアウト」と同じものを消す）。
// アカウントを消す（NIP-62）のあとに使う。ほかのアカウントがあればそちらへ、なければログイン画面へ
import { useNDKSessionLogout } from "@nostr-dev-kit/react";
import { useCallback } from "react";

import { useDrafts } from "@/lib/drafts";
import { forgetHashtags } from "@/lib/hashtagHistory";
import { kv } from "@/lib/kv";
import { forgetMeetings } from "@/lib/meetings";
import { forgetPersonNotes } from "@/lib/personNotes";
import { clearSearchHistory } from "@/lib/searchHistory";
import { useAccount, useAccounts, useSwitchAccount } from "./account";
import { forgetBadges } from "./badges";
import { NDKBiometricKeySigner } from "./biometricSigner";
import { forgetBlockedRelays } from "./blockedRelays";
import { forgetDms } from "./dm/store";
import { forgetFootprints } from "./footprints";
import { forgetRemoteSigner } from "./nip46";
import { unregisterPush } from "./push";
import { forgetReminders } from "./reminders";
import { forgetScheduled } from "./schedule";
import { forgetStories } from "./stories";
import { disconnectWallet } from "./wallet";

const DRAFTS_KEY = "noroshi.drafts.v1";

/** 消してログアウトする関数を返す。返り値は、次に使うアカウント（なければ null） */
export function useForgetAndLogout(): (pubkey: string) => Promise<string | null> {
  const logout = useNDKSessionLogout();
  const switchAccount = useSwitchAccount();
  const accounts = useAccounts();
  return useCallback(
    async (pubkey: string) => {
      const current = useAccount.getState().pubkey === pubkey;
      // 通知サーバーへの登録は、いま使っているアカウントのもの
      if (current) await unregisterPush().catch(() => {});
      forgetDms(pubkey);
      forgetScheduled(pubkey);
      forgetStories(pubkey);
      forgetBadges(pubkey);
      forgetFootprints(pubkey);
      forgetPersonNotes(pubkey);
      forgetMeetings(pubkey);
      forgetReminders(pubkey);
      forgetBlockedRelays(pubkey);
      // 保存した鍵は、ログインの方式によらず消す
      await NDKBiometricKeySigner.forget(pubkey);
      forgetRemoteSigner(pubkey);
      logout(pubkey);
      const next = accounts.find((a) => a.pubkey !== pubkey)?.pubkey ?? null;
      if (!next) {
        // 最後のアカウント：つないだウォレット・最近の検索・タグの候補・下書きも消す（次にこの端末を使う人に残さない）
        await disconnectWallet();
        clearSearchHistory();
        forgetHashtags();
        useDrafts.setState({ drafts: [] });
        try {
          kv.removeItem(DRAFTS_KEY);
        } catch {}
      }
      if (current || !next) switchAccount(next);
      return next;
    },
    [logout, switchAccount, accounts],
  );
}
