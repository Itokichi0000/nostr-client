// 音声ルームの声を運ぶ部品（つなぐ口）。部屋・いる・チャット（Nostr の側）と分けておき、声の運び方をあとから差し替えられるようにする。
//
// Nests（nostrnests.com）は、2026 年に声の運び方を LiveKit から MoQ（Media over QUIC。ブラウザの WebTransport と WebCodecs）に替えた。
// iPhone・Android の React Native には WebTransport も WebCodecs もないので、ネイティブの部品（modules/moq-audio、moq-ffi）で運ぶ
// （2026-11-27 から聞くだけ。部品の入っていない古いビルドでは getAudioTransport は null を返し、画面は Nests で開く案内を出す）。
// 声の運び方を足すときは registerAudioTransport で登録する（くわしくは docs/notes/audio-rooms.md）。
//
// Web 版・Mac アプリは MoQ の部品（moqTransport.web.ts、2026-11-20、10-107 章）。iPhone・Android は moqTransport.ts（10-117 章）。
//
// 自動の確認（e2e）は、Web 版で window.__noroshiAudioTransport にまねを置く（置いたときだけ使う。本物の声は流れない）
import { builtinAudioTransport } from "./moqTransport";

/** 声のサーバーにつないだあいだ */
export type AudioSession = {
  /** マイクを入れる・切る（話す人だけ。押すまでマイクは使わない） */
  setMicOn(on: boolean): Promise<void>;
  /** いま声を出している人（公開鍵）が変わったら知らせる。戻り値で知らせをやめる */
  onSpeaking(cb: (pubkeys: string[]) => void): () => void;
  /** 切れたら知らせる（声のサーバーから切られた・回線が切れた） */
  onClosed?(cb: (reason?: string) => void): () => void;
  /** 出る */
  close(): void;
};

export type AudioConnectOptions = {
  /** 声のサーバー（部屋の streaming。model.ts の isAllowedAudioUrl を通ったもの） */
  server: string;
  /** MoQ の名前空間（nests/30312:<pubkey>:<d>） */
  namespace: string;
  /** moq-auth がくれた札（JWT） */
  token: string;
  /** 自分の公開鍵（声を出すときの名前） */
  identity: string;
  /** 話す人として入る（札も publish つきでもらう） */
  publish: boolean;
};

export type AudioTransport = {
  /** 記録に出す名前 */
  name: string;
  /** 声を出せるか（false：聞くだけ。iPhone・Android の聞く段）。書いていなければ出せる */
  canPublish?: boolean;
  connect(opts: AudioConnectOptions): Promise<AudioSession>;
};

let registered: AudioTransport | null = null;

/** 声を運ぶ部品を登録する（あとの版で、ネイティブの部品・WebTransport の部品を足したときに使う） */
export function registerAudioTransport(t: AudioTransport | null) {
  registered = t;
}

function isTransport(v: unknown): v is AudioTransport {
  return !!v && typeof v === "object" && typeof (v as AudioTransport).connect === "function";
}

/** いま使える声を運ぶ部品（なければ null：この版では声を聞けない） */
export function getAudioTransport(): AudioTransport | null {
  if (registered) return registered;
  // 自動の確認のまね（Web 版で、確認がページに置いたときだけ）
  const mock = (globalThis as { __noroshiAudioTransport?: unknown }).__noroshiAudioTransport;
  if (isTransport(mock)) return mock;
  return builtinAudioTransport;
}
