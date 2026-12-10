// 英語の辞書：Tor（設定 → リレー → Tor・ホームのリレーの札・リレーの一覧。10-120 章）
import type { Dict } from "../index";

const tor: Dict = {
  // ── 設定の一覧
  "リレー・サーバーに IP アドレスを伝えない・.onion のリレー": "Hide your IP address from relays and servers, .onion relays",
  "つながりません": "Can't connect",
  ".onion のリレーの URL が正しくありません": "This .onion relay URL isn't valid",
  ".onion のリレーは、Tor をオンにするとつなぎます": ".onion relays connect once you turn on Tor",
  // ── ホームの札
  "Tor でつながっています。{base}": "Connected over Tor. {base}",
  "Tor につながるのを待っています。リレーにはまだつないでいません。{base}": "Waiting for Tor. Not connected to any relay yet. {base}",
  "Tor を通らない接続があります。{base}": "Some connections aren't going through Tor. {base}",
  "Tor を待っています": "Waiting for Tor",
  // ── リレーの一覧
  "Tor でつながっています": "Connected over Tor",
  "Tor につながりません": "Can't connect to Tor",
  "Tor につないでいます…（{n}%）": "Connecting to Tor… ({n}%)",
  "リレーとの通信は、すべて Tor を通っています": "All relay traffic is going through Tor",
  "Tor につながるまで、リレーにはつなぎません": "Relays stay disconnected until Tor is connected",
  ".onion（Tor の中）": ".onion (inside Tor)",
  "Tor 経由": "via Tor",
  "ふつうの接続": "Direct connection",
  // ── 設定 → Tor
  "この版のアプリには、まだ Tor の部品が入っていません。アプリを新しくすると使えます。": "This version of the app doesn't include Tor yet. Update the app to use it.",
  "Tor を使っているあいだは、動画を読み込みません": "Videos aren't loaded while Tor is on",
  "オンにすると、アプリを開き直して Tor につなぎます。つながるまで、リレーには一切つなぎません。つながったあとは、アプリの通信がまるごと Tor を通ります（遅くなります）。":
    "Turning this on restarts the app and connects to Tor. Nothing connects to relays until Tor is ready. After that, all of the app's traffic goes through Tor (it's slower).",
  "オンにしたあと、アプリを一度閉じて開き直すと Tor につなぎます。それまで・つながるまでは、外への通信を一切しません。Tor のあいだは動画を再生しません（Tor に通せないため）。":
    "After turning this on, close the app and open it again to connect to Tor. Until then, and until Tor is ready, nothing goes out to the network. Videos don't play while Tor is on (they can't go through Tor).",
  "アプリの中の通信（リレー・画像・動画・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・アプリの更新）は、すべて同梱の Tor を通ります。外のブラウザで開いたリンク・ウォレットのアプリ・プッシュ通知は Tor を通りません。":
    "All of the app's traffic (relays, images, videos, link previews, photo uploads, Zap lookups and app updates) goes through the bundled Tor. Links opened in an outside browser, wallet apps and push notifications don't go through Tor.",
  "アプリの中の通信（リレー・画像・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・アプリの更新）は、すべて同梱の Tor を通ります。動画は Tor に通せないので、Tor のあいだは再生しません。外のブラウザで開いたリンク・ウォレットのアプリ・プッシュ通知は Tor を通りません。":
    "All of the app's traffic (relays, images, link previews, photo uploads, Zap lookups and app updates) goes through the bundled Tor. Videos can't go through Tor, so they don't play while Tor is on. Links opened in an outside browser, wallet apps and push notifications don't go through Tor.",
  "Tor をオフにしました。ふつうの接続に戻るのは、アプリを開き直したあとです（それまでは Tor を通ります）。": "Tor is turned off. The app goes back to a normal connection after you reopen it (until then it still uses Tor).",
  "Tor を使うには、アプリを一度閉じて（アプリの切り替え画面で上へはらう）、開き直してください。それまでは外への通信を止めています":
    "To use Tor, close the app (swipe it up in the app switcher) and open it again. Until then, nothing goes out to the network",
  "Tor を使うには、アプリを開き直します。それまでは外への通信を止めています": "To use Tor, the app restarts. Until then, nothing goes out to the network",
  "この Mac アプリは古い版です。Mac アプリを新しくすると Tor を使えます。": "This Mac app is out of date. Update the Mac app to use Tor.",
  "ブラウザの Web 版では、アプリの中から Tor にはつなげません。Tor Browser で Noroshi を開くと、通信がまるごと Tor を通ります。":
    "The web version can't connect to Tor from inside the browser. Open Noroshi in Tor Browser and all of its traffic goes through Tor.",
  "Tor を使いますか？": "Use Tor?",
  "Tor につながるまで、リレーには一切つなぎません。つながったあとは、アプリの通信がまるごと Tor を通ります（遅くなります）。":
    "Noroshi won't connect to any relay until Tor is connected. After that, all of the app's traffic goes through Tor (it's slower).",
  "Tor を使う": "Use Tor",
  "Tor につながりませんでした": "Couldn't connect to Tor",
  "使っていません": "Off",
  "Tor につながるまで、リレー・画像・Zap などの通信は一切しません。": "Until Tor is connected, nothing goes out: no relays, images, Zaps or anything else.",
  "オンにすると、リレーやサーバーに、あなたの IP アドレスが伝わりません。.onion のリレーにもつなげます。":
    "When it's on, relays and servers can't see your IP address. You can also connect to .onion relays.",
  "Mac アプリの中の通信（リレー・画像・リンクのプレビュー・写真のアップロード・Zap の問い合わせ・nsite）は、すべて同梱の Tor を通ります。外のブラウザで開いたリンク・ウォレットのアプリは Tor を通りません。Tor をオンにしたまま開き直すと、名前の問い合わせ（DNS）も Tor の外では一切しません。":
    "Everything inside the Mac app (relays, images, link previews, photo uploads, Zap lookups, nsites) goes through the bundled Tor. Links you open in your browser and wallet apps don't. If you reopen the app with Tor on, no name lookups (DNS) happen outside Tor either.",
  "Tor を通らない接続が残っています。リレーの札が注意の色のあいだは、Tor をオフにしてからオンにし直してください。":
    "Some connections aren't going through Tor. While the relay badge shows the warning color, turn Tor off and on again.",
  "Tor をオフにしました。ふつうの接続に戻すには、Mac アプリを開き直してください（それまでは外への通信を止めています）。":
    "Tor is off. Reopen the Mac app to go back to normal connections (until then, outgoing traffic stays blocked).",
  "開き直す": "Reopen",
  // ── わけ（index.ts の torReasonText）
  ".onion には Tor をオンにしたときだけつなぎます": ".onion addresses are only reachable with Tor on",
  "Tor につながるまで、外への通信を止めています": "Outgoing traffic is blocked until Tor connects",
  "この端末では、まだ Tor を使えません": "Tor isn't available on this device yet",
  "Tor の本体が見つかりません。Mac アプリを入れ直してください": "The Tor program is missing. Reinstall the Mac app",
  "Tor を起動できませんでした": "Couldn't start Tor",
  "Tor が止まりました": "Tor stopped",
  "Tor につながりませんでした（時間切れ）。回線で Tor が止められているのかもしれません": "Couldn't connect to Tor (timed out). Your network may be blocking Tor",
  "Tor が Tor のネットワークにつながりませんでした": "Tor couldn't reach the Tor network",
  "Tor のようすを読めませんでした": "Couldn't read Tor's status",
  "Tor の道を設定できませんでした": "Couldn't route traffic through Tor",
};

export default tor;
