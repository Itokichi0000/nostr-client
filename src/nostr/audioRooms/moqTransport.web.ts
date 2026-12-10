// 音声ルームの声を MoQ（Media over QUIC）で運ぶ部品。Web 版・Mac アプリだけ（2026-11-20、10-107 章）。
// 作りは Nostr Nests（NestsUI-v2/src/transport/moq-transport.ts）と同じ：
//  - 声のサーバーに <streaming>/<名前空間>?jwt=<札> でつなぐ（WebTransport。なければ WebSocket）
//  - 話す人は、自分の公開鍵の名前で声を出す（マイクは setMicOn(true) を押したときだけ使う）
//  - ほかの人は、サーバーが知らせる名前（公開鍵）ごとに声を受けて鳴らす
// 「いま声を出している人」は Nests にない。声の大きさ（AnalyserNode）を 0.25 秒ごとに見て決める（端末の中だけ）。
// MoQ の部品（moqLib.web.ts、1MB ほど）は、はじめて部屋に入るときに読み込む
import { t } from "@/i18n";

import type { AudioConnectOptions, AudioSession, AudioTransport } from "./transport";

type Lib = typeof import("./moqLib.web");
type Milli = import("@moq/lite").Time.Milli;
type Watching = {
  close(): void;
  /** 声の大きさを測る（声が届いてから作る） */
  meter?: Meter;
  root?: AudioNode;
};
type Meter = { node: AnalyserNode; buf: Uint8Array<ArrayBuffer>; close(): void };

const HEX64 = /^[0-9a-f]{64}$/;
/** これより大きい声（0〜1 の RMS）を「話している」とする */
const SPEAKING_LEVEL = 0.02;
/** 話し終えてから印を消すまで */
const SPEAKING_HOLD_MS = 700;
const CONNECT_TIMEOUT_MS = 15_000;
/** つながらないまま、これだけたったら切れたことにする（声のサーバーの札は 10 分なので、長く切れたら入り直してもらう） */
const DOWN_LIMIT_MS = 30_000;

let libPromise: Promise<Lib> | null = null;
// @moq/watch・@moq/publish に同梱された zod は、はじめに new Function("") を試す。CSP で止められて「script-src eval」の
// 知らせがコンソールに出るが、try で受けて JIT なしで動くので害はない（scripts/moq-check.mjs が確かめる）
const loadLib = () => (libPromise ??= import("./moqLib.web"));

/** このブラウザで声を扱えるか（WebCodecs の Opus と AudioWorklet が要る。WebTransport がなければ WebSocket でつなぐ） */
export function moqSupported(): boolean {
  const g = globalThis as Record<string, unknown>;
  return typeof g.AudioEncoder === "function" && typeof g.AudioDecoder === "function" && typeof g.AudioWorkletNode === "function" && typeof g.WebSocket === "function";
}

function meterFor(node: AudioNode): Meter | undefined {
  try {
    const node2 = node.context.createAnalyser();
    node2.fftSize = 512;
    node.connect(node2);
    return {
      node: node2,
      buf: new Uint8Array(new ArrayBuffer(node2.fftSize)),
      close: () => {
        try {
          node.disconnect(node2);
        } catch {
          // もう外れている
        }
      },
    };
  } catch {
    return undefined;
  }
}

function levelOf(m: Meter): number {
  m.node.getByteTimeDomainData(m.buf);
  let sum = 0;
  for (let i = 0; i < m.buf.length; i++) {
    const v = (m.buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / m.buf.length);
}

/** 声のサーバーの URL（<streaming>/<名前空間>?jwt=<札>）。名前空間は model.ts の形を通ったもの */
export function moqRelayUrl(server: string, namespace: string, token: string): string {
  let base = server;
  while (base.endsWith("/")) base = base.slice(0, -1);
  return `${base}/${namespace}?jwt=${encodeURIComponent(token)}`;
}

async function connect(opts: AudioConnectOptions): Promise<AudioSession> {
  if (!moqSupported()) throw new Error(t("このブラウザでは声を扱えません（Chrome・Edge・Mac アプリで開いてください）"));
  const { Moq, Publish, Watch } = await loadLib();

  const connection = new Moq.Connection.Reload({
    url: new URL(moqRelayUrl(opts.server, opts.namespace, opts.token)),
    enabled: true,
    delay: { initial: 1000, multiplier: 2, max: 30_000 },
    webtransport: {},
    websocket: {},
  });

  const watching = new Map<string, Watching>();
  const speakingCbs = new Set<(pubkeys: string[]) => void>();
  const closedCbs = new Set<(reason?: string) => void>();
  const lastLoud = new Map<string, number>();
  let lastSpeaking = "";
  let closed = false;
  /** はじめてつながったか（つながる前の切れ目は、つなぐ待ちのほうで扱う） */
  let ready = false;
  let downSince: number | null = null;

  // 自分の声（マイクを入れているあいだだけ）
  let mic: InstanceType<Lib["Publish"]["Source"]["Microphone"]> | null = null;
  let broadcast: InstanceType<Lib["Publish"]["Broadcast"]> | null = null;
  let micCtx: AudioContext | null = null;
  let micMeter: Meter | null = null;
  let micTrackOff: (() => void) | null = null;

  const closeMic = () => {
    micTrackOff?.();
    micTrackOff = null;
    micMeter?.close();
    micMeter = null;
    void micCtx?.close().catch(() => {});
    micCtx = null;
    broadcast?.close();
    broadcast = null;
    mic?.close();
    mic = null;
    lastLoud.delete(opts.identity);
  };

  const watch = (pubkey: string) => {
    const name = Moq.Path.from(pubkey);
    const b = new Watch.Broadcast({ connection: connection.established, enabled: true, name, reload: true });
    const sync = new Watch.Sync({ jitter: 150 as Milli });
    const source = new Watch.Audio.Source(sync, { broadcast: b });
    const decoder = new Watch.Audio.Decoder(source, { enabled: true });
    const emitter = new Watch.Audio.Emitter(decoder, { volume: 1, muted: false });
    const entry: Watching = {
      close: () => {
        entry.meter?.close();
        emitter.close();
        decoder.close();
        source.close();
        sync.close();
        b.close();
      },
    };
    // 声が届いて音の部品ができたら、大きさを測る
    const off = decoder.root.subscribe((node) => {
      if (!node || node === entry.root) return;
      entry.meter?.close();
      entry.root = node;
      entry.meter = meterFor(node);
    });
    const close = entry.close;
    entry.close = () => {
      off();
      close();
    };
    watching.set(pubkey, entry);
  };

  /** 同時に聞く声の上限 */
  const MAX_WATCHED = 30;
  const syncAnnounced = (announced: ReadonlySet<string>) => {
    if (closed) return;
    const now = new Set<string>();
    for (const path of announced) {
      const pk = String(path);
      if (pk === opts.identity || !HEX64.test(pk)) continue;
      // 聞く声は MAX_WATCHED まで（1 つごとに復号と再生の部品を作るので、名前を大量に知らされると CPU・メモリが埋まる）
      if (!watching.has(pk) && watching.size >= MAX_WATCHED) continue;
      now.add(pk);
      if (!watching.has(pk)) watch(pk);
    }
    for (const [pk, entry] of watching) {
      if (now.has(pk)) continue;
      entry.close();
      watching.delete(pk);
      lastLoud.delete(pk);
    }
  };

  let announceOff: (() => void) | null = null;
  const statusOff = connection.status.watch((status) => {
    if (closed) return;
    if (status === "connected") {
      downSince = null;
      announceOff?.();
      announceOff = connection.announced.subscribe((set) => syncAnnounced(set));
      syncAnnounced(connection.announced.peek());
    } else if (downSince === null) {
      downSince = Date.now();
    }
  });

  // 声の大きさと、つながりを 0.25 秒ごとに見る
  const tick = setInterval(() => {
    if (closed) return;
    const t = Date.now();
    if (downSince !== null && t - downSince > DOWN_LIMIT_MS && ready) {
      for (const cb of [...closedCbs]) cb("disconnected");
      return;
    }
    for (const [pk, entry] of watching) if (entry.meter && levelOf(entry.meter) > SPEAKING_LEVEL) lastLoud.set(pk, t);
    if (micMeter && levelOf(micMeter) > SPEAKING_LEVEL) lastLoud.set(opts.identity, t);
    const list = [...lastLoud].filter(([, at]) => t - at < SPEAKING_HOLD_MS).map(([pk]) => pk).sort();
    const key = list.join(",");
    if (key === lastSpeaking) return;
    lastSpeaking = key;
    for (const cb of [...speakingCbs]) cb(list);
  }, 250);

  const shutdown = () => {
    if (closed) return;
    closed = true;
    clearInterval(tick);
    statusOff();
    announceOff?.();
    closeMic();
    for (const entry of watching.values()) entry.close();
    watching.clear();
    try {
      connection.close();
    } catch {
      connection.enabled.set(false);
    }
  };

  // つながるまで待つ（つながらなければ、わけを出して閉じる）
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(t("声のサーバーにつながりませんでした")));
      }, CONNECT_TIMEOUT_MS);
      const off = connection.status.watch((s) => {
        if (s !== "connected") return;
        clearTimeout(timer);
        queueMicrotask(() => off());
        resolve();
      });
    });
    ready = true;
  } catch (e) {
    shutdown();
    throw e;
  }

  return {
    async setMicOn(on: boolean) {
      if (closed) return;
      if (!on) {
        closeMic();
        return;
      }
      if (!opts.publish) throw new Error(t("話す人の札がありません"));
      if (broadcast) {
        broadcast.audio.muted.set(false);
        return;
      }
      mic = new Publish.Source.Microphone({ enabled: true });
      broadcast = new Publish.Broadcast({
        connection: connection.established,
        enabled: true,
        name: Moq.Path.from(opts.identity),
        audio: { source: mic.source, enabled: true },
      });
      // マイクの許可が取れたら、自分の声の大きさも測る
      micTrackOff = mic.source.subscribe((track) => {
        micMeter?.close();
        micMeter = null;
        void micCtx?.close().catch(() => {});
        micCtx = null;
        if (!track) return;
        try {
          micCtx = new AudioContext();
          const src = micCtx.createMediaStreamSource(new MediaStream([track as MediaStreamTrack]));
          micMeter = meterFor(src) ?? null;
        } catch {
          micMeter = null;
        }
      });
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

export const builtinAudioTransport: AudioTransport | null = moqSupported() ? { name: "moq", connect } : null;
