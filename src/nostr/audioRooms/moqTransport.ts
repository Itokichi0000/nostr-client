// 音声ルームの声を MoQ で運ぶ部品（iPhone・Android）。2026-11-27 に聞く、同じ日に話す（setMic）を足した。
// iPhone・Android の React Native には WebTransport も WebCodecs もないので、ネイティブの部品（modules/moq-audio）が
// moq-ffi で声のサーバーにつなぎ、声を鳴らし、声の大きさを 0.25 秒ごとに知らせる。
// マイクを入れると、自分の公開鍵の名前で Opus の声を出す（許可はマイクを入れたときにネイティブの側が聞く）。
// 「話している」の決め方・切れたことにするまでの長さは Web 版（moqTransport.web.ts）と同じ（moqRelay.ts）。
// 部品が入っていない古いビルド（EAS Update で JavaScript だけ届いたもの）では null を返し、画面は「まだ聞けません」の案内を出す
import { requireOptionalNativeModule } from "expo";

import { t } from "@/i18n";

import { CONNECT_TIMEOUT_MS, DOWN_LIMIT_MS, moqRelayUrl, SPEAKING_HOLD_MS, SPEAKING_LEVEL } from "./moqRelay";
import type { AudioConnectOptions, AudioSession, AudioTransport } from "./transport";

type EventSubscription = { remove(): void };
type LevelsEvent = { session: number; levels: Record<string, number> };
type StatusEvent = { session: number; status: "connected" | "disconnected" };
type ClosedEvent = { session: number; reason?: string };

type NativeMoqAudio = {
  connect(url: string, identity: string, session: number): Promise<void>;
  disconnect(session: number): void;
  /** 話す部品のない版（聞くだけのビルド）にはない */
  setMic?(session: number, on: boolean): Promise<void>;
  addListener(event: "onLevels", cb: (e: LevelsEvent) => void): EventSubscription;
  addListener(event: "onStatus", cb: (e: StatusEvent) => void): EventSubscription;
  addListener(event: "onClosed", cb: (e: ClosedEvent) => void): EventSubscription;
};

const native = requireOptionalNativeModule<NativeMoqAudio>("MoqAudio");
const HEX64 = /^[0-9a-f]{64}$/;
let nextSession = 1;

async function connect(opts: AudioConnectOptions): Promise<AudioSession> {
  const mod = native;
  if (!mod) throw new Error(t("この版では声を聞けません"));
  const session = nextSession++;
  const speakingCbs = new Set<(pubkeys: string[]) => void>();
  const closedCbs = new Set<(reason?: string) => void>();
  const lastLoud = new Map<string, number>();
  let lastSpeaking = "";
  let closed = false;
  let ready = false;
  let downSince: number | null = null;

  const notifySpeaking = () => {
    const now = Date.now();
    const list = [...lastLoud].filter(([, at]) => now - at < SPEAKING_HOLD_MS).map(([pk]) => pk).sort();
    const key = list.join(",");
    if (key === lastSpeaking) return;
    lastSpeaking = key;
    for (const cb of [...speakingCbs]) cb(list);
  };
  const fireClosed = (reason?: string) => {
    if (closed) return;
    for (const cb of [...closedCbs]) cb(reason);
  };

  const subs = [
    mod.addListener("onLevels", (e) => {
      if (closed || e.session !== session) return;
      const now = Date.now();
      for (const [pk, level] of Object.entries(e.levels ?? {})) {
        // 自分の大きさは、マイクを入れているあいだだけ届く（自分にも「話している」の印を付ける。Web 版と同じ）
        if (HEX64.test(pk) && typeof level === "number" && level > SPEAKING_LEVEL) lastLoud.set(pk, now);
      }
      notifySpeaking();
    }),
    mod.addListener("onStatus", (e) => {
      if (closed || e.session !== session) return;
      if (e.status === "connected") downSince = null;
      else downSince ??= Date.now();
    }),
    mod.addListener("onClosed", (e) => {
      if (e.session !== session || !ready) return;
      fireClosed(e.reason || "disconnected");
    }),
  ];

  // 声の大きさの知らせは、声が止むと来なくなる。印を消すのと、長く切れたままかを 0.25 秒ごとに見る
  const tick = setInterval(() => {
    if (closed) return;
    if (ready && downSince !== null && Date.now() - downSince > DOWN_LIMIT_MS) {
      fireClosed("disconnected");
      return;
    }
    notifySpeaking();
  }, 250);

  const shutdown = () => {
    if (closed) return;
    closed = true;
    clearInterval(tick);
    for (const s of subs) s.remove();
    speakingCbs.clear();
    closedCbs.clear();
    try {
      mod.disconnect(session);
    } catch {
      // もう出ている
    }
  };

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      mod.connect(moqRelayUrl(opts.server, opts.namespace, opts.token), opts.identity, session),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(t("声のサーバーにつながりませんでした"))), CONNECT_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    ready = true;
  } catch (e) {
    shutdown();
    // ネイティブのエラーの文には、札（JWT）入りの URL が入ることがあるので出さない
    void e;
    throw new Error(t("声のサーバーにつながりませんでした"));
  }

  return {
    async setMicOn(on: boolean) {
      if (closed) return;
      if (!mod.setMic) {
        if (on) throw new Error(t("iPhone・Android の Noroshi では、まだ話せません（聞くだけ）"));
        return;
      }
      if (on && !opts.publish) throw new Error(t("話す人の札がありません"));
      try {
        await mod.setMic(session, on);
      } catch (e) {
        if (!on) return;
        const code = String((e as { code?: unknown })?.code ?? "");
        if (code.includes("MIC_DENIED")) throw new Error(t("マイクの使用が許可されていません。設定アプリで Noroshi のマイクをオンにしてください"));
        throw new Error(t("マイクを使えませんでした（ほかのアプリが使っていないか確かめてください）"));
      }
      if (!on) {
        lastLoud.delete(opts.identity);
        notifySpeaking();
      }
    },
    onSpeaking(cb) {
      speakingCbs.add(cb);
      return () => speakingCbs.delete(cb);
    },
    onClosed(cb) {
      closedCbs.add(cb);
      return () => closedCbs.delete(cb);
    },
    close: shutdown,
  };
}

// 話す部品（setMic）のない版は聞くだけ。画面は話す人にも「この版では聞くだけです」を出す
export const builtinAudioTransport: AudioTransport | null = native ? { name: "moq-native", canPublish: typeof native.setMic === "function", connect } : null;
