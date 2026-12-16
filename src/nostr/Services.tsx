// ログイン中に裏で動かすもの：通知の購読、DM の受信、プッシュ通知の登録、通知タップの受け取り
// セッション（自分のフォロー一覧・ミュート一覧など）には、署名を確かめたものだけを入れる。セッションが始まる前に読み込む
import "./sessionGuard";
import { NDKKind, NDKRelayList, type NDKEvent } from "@nostr-dev-kit/ndk";
import { useFollows, useNDKSessionEvent, useNDKSessionSigners } from "@nostr-dev-kit/react";
import { useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";

import { DEV_RELAY_URL } from "@/config/relays";
import { toast } from "@/components/overlay/Toast";
import { openUrl } from "@/lib/openUrl";
import { usePrefs } from "@/lib/prefs";
import { startDiagnostics } from "./diagnostics";
import { startScheduler } from "./schedule";
import { useAccount, useAccounts, useCanSign } from "./account";
import { catchUpAlerts, refreshAlerts, setAlertFollows, useAlertsStore, startAlerts, startKeywordAlerts, startPostAlerts, stopAlerts } from "./alerts";
import { usePreloadProfiles } from "./directory";
import { catchUpDms, signerReadyForDms, startDmSync, stopDmSync } from "./dm/store";
import { retryKeyPackageIfFailed, startMarmot, stopMarmot } from "./marmot/engine";
import { isMarmotOn } from "./marmot/flags";
import { catchUpMarmotSubs } from "./marmot/network";
import { marmotPushGroups, useMarmot } from "./marmot/state";
import { scheduleCachePrune } from "./cachePrune";
import { startLists, stopLists } from "./lists";
import { signerReadyForStories, startStories, stopStories } from "./stories";
import { setMuteList, sweepExpiredMutes } from "./mute";
import { loadBorrowedMutes } from "./borrowedMutes";
import { fortressLeft, setShieldSelf, stopFortress, useShieldPrefs, watchReports } from "./shield";
import { sweepReminders } from "./reminders";
import { loadLocalStats } from "@/lib/localStats";
import { sweepExpiredConvMutes } from "./dm/convPrefs";
import { listenForTaps, registerPush } from "./push";
import { markResumed, onReconnect } from "./reconnect";
import { loadWallet } from "./wallet";
import { holdRelayOnce, onRelayQuarantined } from "./relayUse";
import { keepLiveFresh } from "./live";
import { useOnlineHeartbeat } from "./presence";
import { stopStatuses, watchStatuses } from "./status";
import { verified } from "./sigQueue";
import { startWatchSync } from "./watch/watchSync";
import { applyRelays } from "./userRelays";
import { useTorStore } from "./tor";
import { startTorRelayWatch } from "./tor/relays";
import { onSignerAuthUrl } from "./nip46";
// Amethyst・リスト：ミュート一覧（kind 10000）をそろえる・一覧の非公開の項目・人のリスト（kind 30000）
import { startMuteSync } from "./muteSync";
import { signerReadyForPrivateTags } from "./privateTags";
import { startPeopleLists, stopPeopleLists } from "./peopleLists";
import { startBookmarkFolders, stopBookmarkFolders } from "./bookmarkFolders";
import { syncDailyFireNotice } from "@/lib/play/dailyFire";
import { syncBigBangNotices } from "@/components/live/bigBangNotice";
import { usePlay } from "@/lib/play/flags";
import { startCollectWatch } from "@/components/collect/collectWatch";
// Amethyst・細かい動き（書く）：投稿のメニューからフォローするとき、いまのフォローとフォロー一覧を読めるように
import { setMyFollows } from "./myFollows";
import { t } from "@/i18n";

export function Services() {
  // 重さの記録（設定 →「重さの記録」）。数えるだけなので、いつも動かしておく
  useEffect(() => startDiagnostics(), []);
  // 予約送信：時刻の来たものを送る（開いているあいだ。Mac アプリは閉じても裏で）
  useEffect(() => startScheduler(), []);
  // Tor のようすが変わったら、リレーを切る・つなぎ直す（src/nostr/tor/relays.ts）
  useEffect(() => startTorRelayWatch(), []);
  const me = useAccount((s) => s.pubkey);
  const canSign = useCanSign();
  const relayList = useNDKSessionEvent(NDKKind.RelayList);
  const dmRelayList = useNDKSessionEvent(NDKKind.DirectMessageReceiveRelayList);
  const muteList = useNDKSessionEvent(NDKKind.MuteList);
  const relayMode = usePrefs((s) => s.relayMode);
  const appRelays = usePrefs((s) => s.relays);
  const notify = usePrefs((s) => s.notify);
  const useNip65 = usePrefs((s) => s.useNip65Relays);
  // .onion のリレーは Tor をオンにしているときだけ使うので、オン・オフで一覧を作り直す（userRelays.ts）
  const torOn = useTorStore((s) => s.status.enabled);
  /** 前に確かめた自分のリレー一覧（あとから偽の新しい一覧が届いても、こちらを使う） */
  const goodRelayList = useRef<{ owner: string; list: NDKEvent } | null>(null);
  // 切り替えメニュー・投稿するアカウントの選択で名前とアイコンを出せるよう、ほかのアカウントのプロフィールも読んでおく
  const accounts = useAccounts();
  usePreloadProfiles(useMemo(() => accounts.map((a) => a.pubkey), [accounts]));

  // アプリのリレーはいつも使い、自分のリレー一覧（NIP-65）があればそれも足す。
  // 開発モードはテスト用リレーだけなので触らない
  useEffect(() => {
    if (relayMode === "dev") {
      // テスト用リレーもアプリのリレーとして数える（フィードを切り替えたときに切れないように）
      holdRelayOnce(DEV_RELAY_URL, "app");
      return;
    }
    // NDK は署名を確かめる前に一覧を渡してくるので、確かめてから使う（偽の一覧で知らないリレーにつながせない）。
    // 偽物なら、前に確かめた本物を使う（一覧を外して、アプリのリレーだけに戻さない）
    let live = true;
    const list = me ? relayList : null;
    void (list ? verified(list) : Promise.resolve(true)).then((ok) => {
      if (!live) return;
      if (ok && list && me) goodRelayList.current = { owner: me, list };
      const good = goodRelayList.current;
      applyRelays(appRelays, ok ? list : good && good.owner === me ? good.list : null, useNip65);
    });
    return () => {
      live = false;
    };
  }, [relayMode, appRelays, relayList, useNip65, me, torOn]);

  // ミュート一覧（kind 10000）の持ち主（そろえる設定・前に見た一覧はアカウントごと。muteSync.ts）。届いた一覧を入れるより先に
  useEffect(() => startMuteSync(me ?? null), [me]);

  // ミュート一覧（kind 10000）を、通知・DM の判断にも使えるようにする（署名を確かめてから）。
  // 偽物なら何もしない（前に入れた本物のまま。偽の一覧のせいでミュートを外さない）
  useEffect(() => {
    let live = true;
    const list = me ? muteList : null;
    void (list ? verified(list) : Promise.resolve(true)).then((ok) => {
      if (live && ok) setMuteList(list);
    });
    return () => {
      live = false;
    };
  }, [muteList, me]);

  useEffect(() => {
    if (!me) return;
    startAlerts(me);
    return () => stopAlerts();
  }, [me]);

  // Apple Watch に通知の一覧を渡し、ウォッチからの返信・リアクションを済ませる（iPhone だけ。docs/watch-app.md）
  useEffect(() => (me ? startWatchSync(me) : undefined), [me]);

  // キーワード通知：言葉が変わったら購読し直す（startAlerts の中でも始まる）
  const alertWords = usePrefs((s) => s.alertWords);
  useEffect(() => {
    if (me) startKeywordAlerts(me, alertWords);
  }, [me, alertWords]);
  // 投稿したら知らせる人（ベル）が変わったら購読し直す
  const postAlerts = usePrefs((s) => s.postAlerts);
  useEffect(() => {
    if (me) startPostAlerts(me, postAlerts);
  }, [me, postAlerts]);
  // 期限つきのミュートは、期限が来たら外す（開いたとき・1 分ごと）
  useEffect(() => {
    const sweep = () => {
      sweepExpiredMutes();
      sweepExpiredConvMutes();
      // 時刻の来た「あとで知らせる」を通知に出す
      sweepReminders();
    };
    sweep();
    const t = setInterval(sweep, 60_000);
    return () => clearInterval(t);
  }, []);
  // 端末内の統計（lib/localStats.ts）：記録を始める時刻を、ログインしたときに決めておく（あとで届く通知を「始めたあと」のものとして数える）
  useEffect(() => loadLocalStats(me), [me]);
  // 通知を読み込み直したら（アカウントの切り替えなど）、知らせたリマインダーをすぐ戻す
  const alertsOwner = useAlertsStore((s) => s.owner);
  useEffect(() => {
    if (alertsOwner) sweepReminders();
  }, [alertsOwner]);

  // 空の合図（NIP-38）：フォローしている人と自分のいまの様子
  const follows = useFollows();
  // 通知を「フォローしている人だけ」にしたとき、音を鳴らすかを決めるのに使う
  useEffect(() => setAlertFollows(follows), [follows]);
  // 投稿の「⋯」→「そのほか…」のフォローする・外す（フックを使えないところから読む。myFollows.ts）
  const myContactsEvent = useNDKSessionEvent(NDKKind.Contacts);
  useEffect(() => setMyFollows(follows, me ? myContactsEvent : undefined), [follows, myContactsEvent, me]);
  useEffect(() => {
    if (!me) return stopStatuses();
    watchStatuses([me, ...follows]);
  }, [me, follows]);
  // オンラインを出す（設定でオンにした人だけ。nostr/presence.ts）
  useOnlineHeartbeat(me ?? undefined);

  // 安全の設定：知らない人の見分け・フォローしている人の通報・借りたミュート一覧・籠城モードの期限
  useEffect(() => setShieldSelf(me ?? null, follows), [me, follows]);
  // 通報はフォローの数が大きく変わったときだけ読み直す（1 人ずつ読み直さない）。30 分ごとにも
  const followBucket = Math.ceil(follows.size / 25);
  const reportsFrom = useShieldPrefs((s) => s.reportsFrom);
  useEffect(() => {
    if (!me || reportsFrom === 0) return;
    let stop = () => {};
    const run = () => {
      stop();
      stop = watchReports();
    };
    // 開いた直後（タイムライン・通知を読み込む 10 秒ほど）を避けて読む。通報の署名の確かめは iPhone で 1 件 15ms ほどかかり、
    // 開いた直後に百件ほど重なると、画面に出す投稿の確かめと JS を取り合っていた（2026-11-26）
    const t = setTimeout(run, 8000);
    const again = setInterval(run, 30 * 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(again);
      stop();
    };
  }, [me, followBucket, reportsFrom]);
  const borrow = useShieldPrefs((s) => s.borrow);
  useEffect(() => {
    void loadBorrowedMutes(borrow);
    const t = setInterval(() => void loadBorrowedMutes(useShieldPrefs.getState().borrow), 30 * 60_000);
    return () => clearInterval(t);
  }, [borrow]);
  useEffect(() => {
    const t = setInterval(() => {
      const { fortressUntil } = useShieldPrefs.getState();
      if (fortressUntil > 0 && fortressLeft(fortressUntil) === 0) stopFortress();
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  // ライブ配信のお知らせ（NIP-53）：ライブ中の自分の配信を、1 時間で終わったことにならないよう出し直す
  useEffect(() => {
    if (!me || !canSign) return;
    return keepLiveFresh(me);
  }, [me, canSign]);

  // ピン留め・ブックマーク・絵文字のリスト
  useEffect(() => {
    if (!me) return;
    startLists(me);
    return () => stopLists();
  }, [me]);

  // 人のリスト（NIP-51 kind 30000）：作る・名前を変える・人を足す（peopleLists.ts）
  useEffect(() => {
    if (!me) return;
    startPeopleLists(me);
    return () => stopPeopleLists();
  }, [me]);

  // ブックマークのフォルダ（NIP-51 kind 30003。遊び機能がオンのときだけ聞く）
  const foldersOn = usePlay("bookmarkFolders");
  useEffect(() => {
    if (!me || !foldersOn) return;
    startBookmarkFolders(me);
    return () => stopBookmarkFolders();
  }, [me, foldersOn]);

  // 実績バッジ（遊び機能 achievements。端末内の統計を見て祝う。components/collect/collectWatch.ts）
  const achOn = usePlay("achievements");
  useEffect(() => (me && achOn ? startCollectWatch(me) : undefined), [me, achOn]);
  // 今日の焚き火の夜の知らせ（遊び機能 dailyFire。iPhone・Android。許可はここでは聞かず、許されているときだけ次の分を頼む）
  const dailyFireOn = usePlay("dailyFire");
  useEffect(() => {
    if (me) void syncDailyFireNotice(false);
  }, [me, dailyFireOn]);
  // 一斉投稿モード（遊び機能 bigBang）：これからの時刻に端末の通知を頼む（iPhone・Android）。オフにしたら取り消す
  const bigBangOn = usePlay("bigBang");
  useEffect(() => {
    void syncBigBangNotices(bigBangOn);
  }, [bigBangOn]);

  // けむり（ストーリー）：親しい友達の一覧と、届いている親しい友達だけのけむり
  useEffect(() => {
    if (!me) return;
    startStories(me);
    return () => stopStories();
  }, [me]);

  useEffect(() => {
    if (!me || !canSign) return;
    startDmSync(me);
    return () => stopDmSync();
  }, [me, canSign]);

  // Marmot（MLS のグループチャット）：使うことにしているアカウントだけ、少し遅らせて読み込む
  // （ライブラリが大きいので、使わない人には読み込まず、使う人でも起動の邪魔にしない）
  useEffect(() => {
    if (!me) return;
    const timer = isMarmotOn(me) ? setTimeout(() => void startMarmot(me), 2500) : null;
    return () => {
      if (timer) clearTimeout(timer);
      stopMarmot();
    };
  }, [me]);

  // 署名者ができる前に届いた DM（起動直後・アカウントの切り替え中）は待たせてあるので、できたら続けて読む
  const signers = useNDKSessionSigners();
  useEffect(() => {
    signerReadyForDms();
    signerReadyForStories();
    signerReadyForPrivateTags();
  }, [signers, me]);

  useEffect(() => listenForTaps(), []);

  // iPhone 版の SQLite キャッシュは消さないと増え続けて遅くなるので、1 日に 1 回古いものを消す
  useEffect(() => {
    if (me) scheduleCachePrune(me);
  }, [me]);

  // 偽の署名のイベントを何度も送ってきたリレーを切ったら、そのことを知らせる
  useEffect(
    () =>
      onRelayQuarantined((url) =>
        toast(t("{relay} が偽の署名のイベントを送ってきたので、このセッションでは切りました", { relay: url.replace(/^wss?:\/\//, "").replace(/\/$/, "") }), "error"),
      ),
    [],
  );

  // 署名アプリ（nsec.app など）が「ブラウザで承認して」と言ってきたら、開くボタンつきで知らせる
  // （起動時に作り直したリモート署名でも。前はログイン画面のあいだだけで、ほかは黙って時間切れになっていた）
  useEffect(() => {
    onSignerAuthUrl((url) =>
      toast(t("署名アプリが、ブラウザでの承認を求めています"), "ok", { action: { label: t("承認のページを開く"), onPress: () => void openUrl(url) }, ms: 20_000 }),
    );
    return () => onSignerAuthUrl(null);
  }, []);

  // NWC のウォレットがあれば、起動したときにつないでおく（⚡ を押してからつなぐと数秒待っていた）
  useEffect(() => {
    if (me && canSign) void loadWallet();
  }, [me, canSign]);

  // 裏から戻ったら、通知と DM を新しい分だけ聞き直す（iPhone は裏にいる間に接続が切れることがある。
  // 切れたリレーは、つながったときに reconnect.ts がそのリレーにだけ送り直す。ここでは切れずに残った接続の分を追いつく）
  useEffect(() => {
    let hiddenAt = 0;
    const RESUME_DM_DELAY_MS = 900;
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") {
        if (!hiddenAt) hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && Date.now() - hiddenAt > 20_000) {
        markResumed();
        catchUpAlerts();
        // DM は少しあとで（戻った直後はタイムラインの読み直しと重なる。DM の封筒の復号・署名の確かめは重く、
        // iPhone・Android では画面が引っかかっていた）
        setTimeout(catchUpDms, RESUME_DM_DELAY_MS);
        setTimeout(catchUpMarmotSubs, RESUME_DM_DELAY_MS + 400);
      }
      // グループチャットの鍵パッケージを出せていなければ、戻ったときにもう一度（署名アプリから戻ったときなど）
      setTimeout(retryKeyPackageIfFailed, 1500);
      hiddenAt = 0;
    });
    return () => sub.remove();
  }, []);

  // アプリを開いたままリレーの接続が切れて戻ったときも、通知の購読を作り直す（DM は store が自分で受ける）
  useEffect(() => onReconnect(refreshAlerts), []);

  // 通知サーバーが見張るリレー：自分の読み込みリレー（NIP-65）＋ DM 用リレー（kind 10050）
  const watchRelays = useMemo(() => {
    if (relayMode === "dev") return [DEV_RELAY_URL];
    const set = new Set<string>(appRelays);
    if (relayList) NDKRelayList.from(relayList).readRelayUrls.forEach((u) => set.add(u));
    dmRelayList?.tags.filter((t) => t[0] === "relay" && t[1]).forEach((t) => set.add(t[1]));
    return [...set];
  }, [relayMode, appRelays, relayList, dmRelayList]);

  // グループチャット（Marmot）の新着も知らせてもらう（グループの番号とリレーだけ。並びが同じなら同じ文字列）
  const marmotKey = useMarmot((s) => (s.owner === me ? JSON.stringify(marmotPushGroups(s)) : "[]"));
  useEffect(() => {
    if (!me) return;
    registerPush(me, watchRelays, JSON.parse(marmotKey) as { h: string; relays: string[] }[]).catch(() => {});
  }, [me, watchRelays, notify, marmotKey]);

  return null;
}
