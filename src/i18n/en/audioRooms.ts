// 英語の辞書：音声ルーム（声で話す部屋。Nostr Nests と同じ形の kind 30312）
import type { Dict } from "../index";

const audioRooms: Dict = {
  // ── 一覧・メニュー
  "音声ルーム": "Audio rooms",
  "声で話す部屋": "Talk by voice",
  "声で話す部屋（Nostr Nests も）": "Voice rooms (Nostr Nests too)",
  "声で話す部屋です。開いただけでは入りません。「入って聞く」を押すと入り、マイクは自分で入れるまで使いません。Nostr Nests の部屋も並びます":
    "Rooms where people talk by voice. Opening a room doesn't join it. Tap “Join and listen” to enter; your mic stays off until you turn it on. Nostr Nests rooms are listed too",
  "声で話す部屋です（Nostr Nests と同じ形）。この版では、部屋のチャットと、だれがいるかを見られます。声は Nests で聞けます":
    "Rooms where people talk by voice (the same format as Nostr Nests). In this version you can see the room chat and who's there. Listen to the voices on Nests",
  "いまライブの部屋はありません": "No rooms are live right now",
  "部屋を作ると、ここに出ます": "Rooms you create show up here",
  "音声ルーム：{title}（{n} 人）": (v) => `Audio room: ${v.title} (${v.n})`,
  // ── 作る
  "部屋を作る": "Create a room",
  "部屋を作りました": "Room created",
  "声で話す部屋を作ります。部屋の名前と説明は公開され、だれでも見られます。声は Nostr Nests のサーバーが運びます（Nests のアプリ・サイトからも入れます）":
    "Create a room to talk by voice. The room name and description are public. Voices are carried by the Nostr Nests server (people can join from the Nests app and site too)",
  "例：夜のビットコイン雑談": "e.g. Late-night Bitcoin chat",
  "どんな話をするか": "What you'll talk about",
  "部屋の名前は {n} 文字までです": (v) => `Room names can be up to ${v.n} characters`,
  "説明は {n} 文字までです": (v) => `Descriptions can be up to ${v.n} characters`,
  "署名したアカウントが違います": "It was signed by a different account",
  // ── 部屋の中
  "ホスト：{name}": (v) => `Host: ${v.name}`,
  "名前のない部屋": "Untitled room",
  "部屋を読み込んでいます…": "Loading the room…",
  "話す人（{n}）": (v) => `Speakers (${v.n})`,
  "聞いている人（{n}）": (v) => `Listeners (${v.n})`,
  "聞いている人（{n}）· 手を挙げている人 {h}": (v) => `Listeners (${v.n}) · ${v.h} raised hand${v.h === 1 ? "" : "s"}`,
  "まだだれもいません": "No one is here yet",
  "入って聞く": "Join and listen",
  "マイクを入れる": "Turn mic on",
  "このビルドの Noroshi には、声を聞く部品が入っていません（新しいビルドを入れると聞けます）。声は Web 版・Mac アプリか Nests でも聞けます。部屋のチャットと、だれがいるかは見られます":
    "This build of Noroshi doesn't include the voice component (install a newer build to listen). You can also listen on the web, the Mac app or Nests. You can still read the room chat and see who's here.",
  "この版では聞くだけです（話すのは Web 版・Mac アプリか Nests で）": "Listen-only in this version (to speak, use the web, the Mac app or Nests)",
  "iPhone・Android の Noroshi では、まだ話せません（聞くだけ）": "Noroshi on iPhone and Android can't speak yet (listen-only)",
  "マイクの使用が許可されていません。設定アプリで Noroshi のマイクをオンにしてください": "Microphone access isn't allowed. Turn on the microphone for Noroshi in the Settings app",
  "マイクを使えませんでした（ほかのアプリが使っていないか確かめてください）": "Couldn't use the microphone (check that another app isn't using it)",
  "マイクを切る": "Turn mic off",
  "手を挙げる": "Raise hand",
  "手を下ろす": "Lower hand",
  "部屋のチャットに書く": "Write in the room chat",
  "話す人にする": "Make a speaker",
  "話す人から外す": "Remove as speaker",
  "部屋を終える": "End the room",
  "部屋を終えますか？": "End this room?",
  "部屋は「終了」になり、一覧から消えます。入っている人の声も止まります": "The room will be marked as ended and leave the list. Everyone's audio stops too",
  "終える": "End",
  "部屋を終えました": "Room ended",
  "この版では声を聞けません": "This version can't play voices",
  "声のサーバーから切れました": "Disconnected from the voice server",
  // ── 人
  "ホスト": "Host",
  "管理": "Moderator",
  "話す人": "Speaker",
  "聞いている人": "Listener",
  "話しています": "speaking",
  "手を挙げています": "hand raised",
  "マイクを切っています": "mic off",
  "{name}（{state}）": (v) => `${v.name} (${v.state})`,
  // ── 声が使えないとき
  "この部屋の声のサーバーは、Noroshi では使えません。チャットと、だれがいるかだけ見られます": "Noroshi can't use this room's voice server. You can only see the chat and who's here",
  "Nests で開く": "Open in Nests",
  // ── 声のサーバー（札）
  "この部屋の声のサーバーは使えません": "This room's voice server can't be used",
  "声のサーバーにつながりませんでした": "Couldn't reach the voice server",
  "声のサーバーが {status} を返しました": (v) => `The voice server returned ${v.status}`,
  "声のサーバーの返事が読めませんでした": "Couldn't read the voice server's reply",
  "このブラウザでは声を扱えません（Chrome・Edge・Mac アプリで開いてください）": "This browser can't handle voice (open it in Chrome, Edge or the Mac app)",
  "話す人の札がありません": "You don't have a speaker pass",
  "このブラウザでは声を聞けません（WebCodecs がありません）。Chrome・Edge・Mac アプリで開くか、Nests で聞けます。部屋のチャットと、だれがいるかは見られます":
    "This browser can't play voices (no WebCodecs). Open it in Chrome, Edge or the Mac app, or listen on Nests. You can still see the chat and who's here",
};

export default audioRooms;
