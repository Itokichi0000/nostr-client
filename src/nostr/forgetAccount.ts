// アカウントを、この端末から消してログアウトする（設定の「ログアウト」と同じものを消す）。
// アカウントを消す（NIP-62）のあとに使う。ほかのアカウントがあればそちらへ、なければログイン画面へ
import { useNDKSessionLogout } from "@nostr-dev-kit/react";
import { useCallback } from "react";

import { clearRecordedErrors } from "@/lib/crashGuard";
import { forgetDrafts, useDrafts } from "@/lib/drafts";
import { forgetHashtags } from "@/lib/hashtagHistory";
import { kv } from "@/lib/kv";
import { forgetMeetings } from "@/lib/meetings";
import { forgetMentioned } from "@/lib/mentionHistory";
import { forgetPersonNotes } from "@/lib/personNotes";
import { clearSearchHistory } from "@/lib/searchHistory";
import { useAccount, useAccounts, useSwitchAccount } from "./account";
import { forgetBadges } from "./badges";
import { NDKBiometricKeySigner } from "./biometricSigner";
import { articleDraftKey } from "./articles";
import { forgetBlockedRelays } from "./blockedRelays";
import { forgetEventReminders } from "./calendarEdit";
import { forgetChannels } from "./channels28";
import { forgetDms } from "./dm/store";
import { forgetDraftSync } from "./draftSync";
import { forgetFootprints } from "./footprints";
import { forgetMuteSync } from "./muteSync";
import { forgetRemoteSigner } from "./nip46";
import { forgetNip05Results } from "./nip05";
import { unregisterPush } from "./push";
import { forgetPrivateTags } from "./privateTags";
import { forgetReminders } from "./reminders";
import { forgetScheduled } from "./schedule";
import { forgetStories } from "./stories";
import { disconnectWallet } from "./wallet";
// 細かい動き：開いた投稿・フィードごとの読んでいた位置（このあいだだけ覚えているもの）
import { forgetFeedPositions } from "@/lib/feedPositions";
import { forgetNoteMemory } from "@/lib/noteMemory";
import { forgetPlazaRead } from "@/components/plaza/plazaRead";
import { cancelBackgroundPosts } from "@/components/compose/undoSend";

const DRAFTS_KEY = "noroshi.drafts.v1";

/**
 * そのアカウントについて端末に覚えたものを全部消す（鍵を含む）。ログアウト・アカウントの切り離し・アカウントを消すの 3 か所はここだけを呼ぶ。
 * 端末に何かを覚える機能を足したら、ここに 1 行足す
 */
export async function forgetAccountData(pubkey: string): Promise<void> {
  // 裏で送っている途中の投稿（写真を置いている・署名を待っている・取り消しの時間を待っている）を止める。下書きを消すより先に
  cancelBackgroundPosts(pubkey);
  forgetDms(pubkey);
  forgetScheduled(pubkey);
  forgetStories(pubkey);
  forgetBadges(pubkey);
  forgetFootprints(pubkey);
  forgetPersonNotes(pubkey);
  forgetMeetings(pubkey);
  forgetReminders(pubkey);
  forgetPlazaRead(pubkey);
  forgetBlockedRelays(pubkey);
  forgetMuteSync(pubkey);
  forgetPrivateTags(pubkey);
  forgetChannels(pubkey);
  forgetEventReminders(pubkey);
  forgetDraftSync(pubkey);
  // そのアカウントの投稿の下書き（前の版の owner のない下書きは、最後のアカウントのときに forgetDeviceData が消す）
  forgetDrafts(pubkey);
  // 投稿画面の @ の候補に先に出す「最近やりとりした人」（lib/mentionHistory.ts）
  forgetMentioned(pubkey);
  forgetNoteMemory();
  forgetFeedPositions();
  try {
    kv.removeItem(articleDraftKey(pubkey));
  } catch {}
  // 保存した鍵は、ログインの方式によらず消す（読み込めずに読み取り専用に見えているときも、鍵が残らないように）
  await NDKBiometricKeySigner.forget(pubkey);
  forgetRemoteSigner(pubkey);
}

/** 最後のアカウントがいなくなるとき：つないだウォレット・最近の検索・タグの候補・下書きも消す（次にこの端末を使う人に残さない） */
export async function forgetDeviceData(): Promise<void> {
  await disconnectWallet();
  clearSearchHistory();
  // 捕まえた例外の記録（重さの記録に出すもの）
  clearRecordedErrors();
  forgetHashtags();
  // 一覧で見かけた人の NIP-05 を確かめた結果（だれのプロフィールを見たかがわかる）
  forgetNip05Results();
  useDrafts.setState({ drafts: [] });
  try {
    kv.removeItem(DRAFTS_KEY);
  } catch {}
}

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
      await forgetAccountData(pubkey);
      logout(pubkey);
      const next = accounts.find((a) => a.pubkey !== pubkey)?.pubkey ?? null;
      if (!next) await forgetDeviceData();
      if (current || !next) switchAccount(next);
      return next;
    },
    [logout, switchAccount, accounts],
  );
}
