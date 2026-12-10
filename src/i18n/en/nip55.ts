// 英語の辞書：この端末の署名アプリ（NIP-55。Amber など）のログインと署名
import type { Dict } from "../index";

const nip55: Dict = {
  // ── ログイン画面
  "この端末の署名アプリ": "Signer app on this device",
  "Amber などの署名アプリでログイン（NIP-55）": "Log in with a signer app such as Amber (NIP-55)",
  "この Android に入っている署名アプリ（Amber など）に署名を頼みます。このアプリは秘密鍵を持ちません。署名アプリで「いつも許可」にすると、そのたびに画面が出なくなります。":
    "Noroshi asks a signer app on this Android device (such as Amber) to sign for you. This app never holds your private key. If you choose “always allow” in the signer app, it won't pop up every time.",
  "この端末には署名アプリが見つかりません。Amber などを入れてから、この画面を開き直してください。入れない場合は、下のリモート署名か秘密鍵でログインできます。":
    "No signer app was found on this device. Install one such as Amber and reopen this screen, or log in below with a remote signer or a private key.",
  "見つかった署名アプリ：{names}": "Signer apps found: {names}",
  "署名アプリでログイン": "Log in with signer app",
  // ── 設定のアプリの情報
  "開発者に連絡する（Nostr）": "Contact the developer (Nostr)",
  "開発者に連絡する（メール）": "Contact the developer (email)",
  // ── 署名・暗号化
  "署名アプリで拒否されました": "Rejected in the signer app",
  "署名アプリがエラーを返しました：{msg}": "The signer app returned an error: {msg}",
  "署名アプリがエラーを返しました": "The signer app returned an error",
  "この端末では署名アプリ（NIP-55）を使えません": "Signer apps (NIP-55) aren't available on this device",
  "Noroshi を開いているときに、署名アプリで承認してください": "Please approve in the signer app while Noroshi is open",
  "署名アプリを開けませんでした。Amber などの署名アプリが入っているか確かめてください":
    "Couldn't open the signer app. Check that a signer app such as Amber is installed",
  "署名アプリ（Amber など）が見つかりませんでした。Amber を入れるか、下のリモート署名・秘密鍵でログインしてください":
    "No signer app (such as Amber) was found. Install Amber, or log in below with a remote signer or a private key",
  "どの署名アプリが答えたのかわかりませんでした。もう一度お試しください": "Couldn't tell which signer app answered. Please try again",
  "署名アプリから暗号文を受け取れませんでした": "Didn't receive the encrypted text from the signer app",
  "署名アプリから復号した文を受け取れませんでした": "Didn't receive the decrypted text from the signer app",
  "ログインに使った署名アプリが見つかりません。入れ直すか、ログインし直してください":
    "The signer app you logged in with wasn't found. Reinstall it or log in again",
};

export default nip55;
