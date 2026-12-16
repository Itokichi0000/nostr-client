// アカウントを、この端末から消してログアウトする（設定の「ログアウト」と同じものを消す）。
// アカウントを消す（NIP-62）のあとに使う。ほかのアカウントがあればそちらへ、なければログイン画面へ
import { forgetGenuineRecords } from "./sigQueue";
import { useNDKSessionLogout } from "@nostr-dev-kit/react";
import { useCallback } from "react";

import { clearRecordedErrors } from "@/lib/crashGuard";
import { forgetDrafts, useDrafts } from "@/lib/drafts";
import { forgetHashtags } from "@/lib/hashtagHistory";
import { kv } from "@/lib/kv";
import { forgetBeginnerTips } from "@/lib/beginnerTips";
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
import { forgetCollab } from "./collab";
import { forgetDms } from "./dm/store";
import { forgetReceipts } from "./dm/receipts";
import { forgetDraftSync } from "./draftSync";
import { forgetFootprints } from "./footprints";
import { forgetForYou } from "./forYouSignals";
import { forgetMarmot } from "./marmot/engine";
import { forgetMuteSync } from "./muteSync";
import { forgetRemoteSigner } from "./nip46";
import { forgetNip05Results } from "./nip05";
import { unregisterPush } from "./push";
import { forgetPrivateTags } from "./privateTags";
import { forgetReminders } from "./reminders";
import { forgetScheduled } from "./schedule";
import { forgetStories } from "./stories";
import { forgetHighlightItems, forgetHighlightSeen } from "./storyHighlights";
import { disconnectWallet, forgetLegacyWallet } from "./wallet";
// 細かい動き：開いた投稿・フィードごとの読んでいた位置（このあいだだけ覚えているもの）
import { forgetFeedPositions } from "@/lib/feedPositions";
import { forgetNoteMemory } from "@/lib/noteMemory";
import { forgetPlazaRead } from "@/components/plaza/plazaRead";
import { forgetLocalStats } from "@/lib/localStats";
import { forgetMutuals } from "@/components/modes/modes2Feed";
import { forgetDoodleDrafts } from "@/components/draw/doodleDraft";
import { forgetChallenge21 } from "@/lib/play/challenge21Store";
import { forgetJanken } from "@/lib/play/jankenStore";
import { forgetPostPlayMemory } from "@/lib/play/postPlayMemory";
import { forgetPixelDraft } from "@/components/draw/pixel/pixelDraft";
import { forgetSignature } from "@/lib/signature";
import { forgetCollect } from "@/lib/play/collectStore";
import { forgetEmojiDex } from "@/lib/play/emojiDexStore";
import { forgetOnThisDay } from "@/components/scene2/onThisDay";
import { cancelDailyFireNotice } from "@/lib/play/dailyFire";
import { cancelBackgroundPosts } from "@/components/compose/undoSend";
import { forgetTranslateSettings } from "@/lib/translateKeys";
import { forgetFeedSnapshots } from "@/nostr/useNoteFeed";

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
  forgetHighlightItems(pubkey);
  // ハイライトの「NEW」の印（この端末で開いた版）
  forgetHighlightSeen(pubkey);
  forgetBadges(pubkey);
  forgetFootprints(pubkey);
  forgetReceipts(pubkey);
  forgetPersonNotes(pubkey);
  // 共同投稿の返事（断った・承認したもの。nostr/collab.ts）
  forgetCollab(pubkey);
  forgetMeetings(pubkey);
  // はじめての人への案内（閉じた・済ませた印。lib/beginnerTips.ts）
  forgetBeginnerTips(pubkey);
  forgetReminders(pubkey);
  forgetPlazaRead(pubkey);
  // 端末内の統計（投稿数・もらった反応・連続投稿日数。lib/localStats.ts）
  forgetLocalStats(pubkey);
  // 表示モード（mixi）：調べたマイミク（相互フォロー）の一覧
  forgetMutuals(pubkey);
  forgetDoodleDrafts(pubkey);
  // 投稿の遊び：21 文字チャレンジの達成の数と、めくったスクラッチ・開けた手紙（lib/play/challenge21Store.ts・postPlayMemory.ts）
  forgetChallenge21(pubkey);
  forgetPostPlayMemory();
  // じゃんけんで出した手と乱数（遊び機能 janken。lib/play/jankenStore.ts）
  forgetJanken(pubkey);
  // 描きかけのドット絵と、置いた署名の絵の URL（遊び機能 pixelArt・signature）
  forgetPixelDraft(pubkey);
  forgetSignature(pubkey);
  // 集める・育てる：解いた実績・あいさつした人（lib/play/collectStore.ts）
  forgetCollect(pubkey);
  forgetOnThisDay(pubkey);
  // ホームの「おすすめ」の手がかり（フォローのフォローの数を端末に置いている）
  forgetForYou(pubkey);
  // ホームのタブを切り替えたときに覚えた、離れたフィードの投稿（メモリの中だけ。nostr/useNoteFeed.ts）
  forgetFeedSnapshots();
  forgetBlockedRelays(pubkey);
  forgetMuteSync(pubkey);
  forgetPrivateTags(pubkey);
  forgetChannels(pubkey);
  forgetEventReminders(pubkey);
  forgetDraftSync(pubkey);
  // そのアカウントの投稿の下書き（前の版の owner のない下書きは、最後のアカウントのときに forgetDeviceData が消す）
  forgetDrafts(pubkey);
  // Marmot（MLS のグループ）：グループの鍵・鍵パッケージの秘密・読めたひとこと・届いた招待
  await forgetMarmot(pubkey).catch(() => {});
  // 投稿画面の @ の候補に先に出す「最近やりとりした人」（lib/mentionHistory.ts）
  forgetMentioned(pubkey);
  forgetNoteMemory();
  forgetFeedPositions();
  try {
    kv.removeItem(articleDraftKey(pubkey));
  } catch {}
  // そのアカウントでつないだウォレット（NWC の接続文字列。アカウントごとに置いている）
  await disconnectWallet(pubkey).catch(() => {});
  // 保存した鍵は、ログインの方式によらず消す（読み込めずに読み取り専用に見えているときも、鍵が残らないように）
  await NDKBiometricKeySigner.forget(pubkey);
  forgetRemoteSigner(pubkey);
}

/** 最後のアカウントがいなくなるとき：前の版のウォレットの接続・最近の検索・タグの候補・下書きも消す（次にこの端末を使う人に残さない） */
export async function forgetDeviceData(): Promise<void> {
  await disconnectWallet();
  // 前の版の、端末に 1 つだけの接続文字列（まだどのアカウントにも移していないもの）
  await forgetLegacyWallet();
  clearSearchHistory();
  // 本物と確かめたイベントの記録（sigQueue.ts。見ていた投稿がわかる）
  forgetGenuineRecords();
  // 捕まえた例外の記録（重さの記録に出すもの）
  clearRecordedErrors();
  forgetHashtags();
  // 翻訳サーバーの API キー（Keychain）と、選んだ翻訳サーバーの URL（lib/translateKeys.ts）
  await forgetTranslateSettings();
  // 一覧で見かけた人の NIP-05 を確かめた結果（だれのプロフィールを見たかがわかる）
  forgetNip05Results();
  // 絵文字図鑑（端末ごと。見かけた絵文字から、見ていた投稿がわかる。lib/play/emojiDexStore.ts）
  forgetEmojiDex();
  // 今日の焚き火の夜の知らせ（lib/play/dailyFire.ts。次にこの端末を使う人に鳴らさない）
  cancelDailyFireNotice();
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
