// Tor の決まり（画面・NDK・React Native を持たない。tests/unit/tor.test.ts が Node でそのまま読む）。
//
// - Tor をオンにしたら、Tor につながるまで、外への通信（リレーの WebSocket・fetch）を 1 つも通さない（閉じたほうに倒す）
// - つながったら、Tor を通る経路（routes）だけを通す。Tor を通らない経路が残っている部品（iPhone・Android の画像など）は止める
// - .onion は Tor を通るときだけ。Tor がオフのときに .onion へつなぐと、ふつうの名前の問い合わせ（DNS）に .onion の名前が漏れる
import { parseUrl } from "../../lib/urlParts";

export type TorPhase = "off" | "starting" | "connected" | "failed";

/**
 * Tor を通る経路。Mac アプリは画面の通信をまるごと Tor に通すので全部 true。iPhone・Android は部品ごとに決まる（第 2・3 段）。
 * images（expo-image）・video（expo-video）は iPhone・Android のネイティブの部品の道。書いていなければ fetch と同じ
 * （Mac アプリ・自動の確認のまねは書かない）。iPhone の動画（AVPlayer）は Tor に通せないので video は false
 */
export type TorRoutes = { websocket: boolean; fetch: boolean; images?: boolean; video?: boolean };

/** その道が Tor を通るか（images・video は書いていなければ fetch と同じ） */
export function routed(routes: TorRoutes, kind: keyof TorRoutes): boolean {
  if (kind === "images" || kind === "video") return routes[kind] ?? routes.fetch;
  return routes[kind] === true;
}

export type GateState = {
  /** 本人が Tor をオンにしているか（つながる前・失敗したあとも true） */
  enabled: boolean;
  phase: TorPhase;
  routes: TorRoutes;
};

export const GATE_OFF: GateState = { enabled: false, phase: "off", routes: { websocket: false, fetch: false } };

/** どの道を通ったか。local は外へ出ない（同じ画面のファイル・blob: など） */
export type Route = "local" | "direct" | "tor" | "onion";

export type BlockReason = "tor-not-ready" | "not-routed" | "onion-needs-tor" | "bad-url";

export type Decision = { allow: true; route: Route } | { allow: false; reason: BlockReason };

const NETWORK_SCHEMES = new Set(["http:", "https:", "ws:", "wss:"]);

/** v3 の .onion（base32 の 56 文字）。サブドメインがついていてもよい */
const ONION_V3 = /^(?:[a-z0-9-]{1,63}\.)*[a-z2-7]{56}\.onion$/;

/** .onion で終わる名前か（形が正しくなくても .onion なら true。ふつうの DNS に流さないため） */
export function isOnionHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === "onion" || h.endsWith(".onion");
}

/** 正しい v3 の .onion か（v2 の 16 文字は Tor がもう使えない） */
export function isValidOnionV3(host: string): boolean {
  return ONION_V3.test(host.toLowerCase().replace(/\.$/, ""));
}

/** URL のホスト名（読めなければ null）。相対の URL・ネットワークでない形は "" */
function networkHost(raw: string): { network: boolean; host: string | null } {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1]?.toLowerCase();
  // 「/a.png」「a.png」のような相対の URL は、同じ画面の中（外へは出ない）
  if (!scheme) return { network: false, host: "" };
  if (!NETWORK_SCHEMES.has(`${scheme}:`)) return { network: false, host: "" };
  const parsed = parseUrl(raw);
  return { network: true, host: parsed ? parsed.hostname : null };
}

/**
 * この通信を通してよいか。kind は WebSocket か fetch（XHR を含む）か。
 * origin を渡すと、同じ画面の場所（Web 版の自動の確認・同じサイトのファイル）は外への通信に数えない
 */
export function decide(raw: string, kind: keyof TorRoutes, st: GateState, origin?: string): Decision {
  if (typeof raw !== "string") return st.enabled ? { allow: false, reason: "bad-url" } : { allow: true, route: "direct" };
  const url = raw.trim();
  if (origin && origin !== "null" && (url === origin || url.startsWith(`${origin}/`))) return { allow: true, route: "local" };
  const { network, host } = networkHost(url);
  if (!network) return { allow: true, route: "local" };
  // 読めない URL：オフのときはいままでどおり（ブラウザに任せる）、オンのときは止める（閉じたほうに倒す）
  if (host === null) return st.enabled ? { allow: false, reason: "bad-url" } : { allow: true, route: "direct" };
  const onion = isOnionHost(host);
  if (!st.enabled) return onion ? { allow: false, reason: "onion-needs-tor" } : { allow: true, route: "direct" };
  if (st.phase !== "connected") return { allow: false, reason: "tor-not-ready" };
  if (!routed(st.routes, kind)) return { allow: false, reason: "not-routed" };
  return { allow: true, route: onion ? "onion" : "tor" };
}

/** Tor を通さないと届かない（Tor がつながっていなければ止まる）か。WebTransport・WebRTC のように Tor に通せないものは、オンのあいだ止める */
export function blocksUnproxyable(st: GateState): boolean {
  return st.enabled;
}

/** 窓口が知らせる Tor のようす */
export type TorStatus = {
  enabled: boolean;
  phase: TorPhase;
  /** 0〜100（つないでいるあいだの進み） */
  progress: number;
  /** 失敗のわけ（画面に出す文は、こちらで決めた言葉の鍵だけ。torReasonText） */
  reason: string | null;
  routes: TorRoutes;
  /** Mac アプリ：開いたときから名前の問い合わせ（DNS）も止めている */
  dnsLocked?: boolean;
  /** Mac アプリ：オフにしたが、開き直すまでふつうの接続に戻らない。iPhone・Android：オフにしたが、開き直すまで Tor のまま */
  needsRestart?: boolean;
  /** iPhone・Android：今回の起動で Tor の道を敷いたか（Tor の道は起動のいちばん初めにだけ敷く） */
  activeThisLaunch?: boolean;
  /** Tor をオンにしているのに、Tor を通らない通信の道が残っている（Mac アプリのプロキシが外れていたなど） */
  warning?: string | null;
};

export const STATUS_OFF: TorStatus = { enabled: false, phase: "off", progress: 0, reason: null, routes: { websocket: false, fetch: false } };

const PHASES = new Set<TorPhase>(["off", "starting", "connected", "failed"]);

/** 窓口から届いたようすを確かめる（知らない形は「オン・つながっていない」として扱う＝閉じたほうに倒す） */
export function cleanStatus(raw: unknown): TorStatus {
  if (!raw || typeof raw !== "object") return STATUS_OFF;
  const r = raw as Record<string, unknown>;
  const enabled = r.enabled === true;
  let phase: TorPhase = typeof r.phase === "string" && PHASES.has(r.phase as TorPhase) ? (r.phase as TorPhase) : enabled ? "failed" : "off";
  if (!enabled) phase = "off";
  if (enabled && phase === "off") phase = "starting";
  const routes = r.routes && typeof r.routes === "object" ? (r.routes as Record<string, unknown>) : {};
  const progress = typeof r.progress === "number" && Number.isFinite(r.progress) ? Math.max(0, Math.min(100, Math.round(r.progress))) : 0;
  return {
    enabled,
    phase,
    progress: phase === "connected" ? 100 : progress,
    reason: typeof r.reason === "string" ? r.reason.slice(0, 200) : null,
    routes: {
      websocket: routes.websocket === true,
      fetch: routes.fetch === true,
      ...(typeof routes.images === "boolean" ? { images: routes.images } : {}),
      ...(typeof routes.video === "boolean" ? { video: routes.video } : {}),
    },
    dnsLocked: r.dnsLocked === true,
    needsRestart: r.needsRestart === true,
    activeThisLaunch: r.activeThisLaunch === true,
    warning: typeof r.warning === "string" ? r.warning.slice(0, 200) : null,
  };
}

export function gateFromStatus(s: TorStatus): GateState {
  return { enabled: s.enabled, phase: s.enabled ? s.phase : "off", routes: s.routes };
}

/** リレーの札・一覧に出す道。blocked は Tor をオンにしたのにまだ通れない */
export type RelayVia = "onion" | "tor" | "direct" | "blocked";

/**
 * リレー 1 つの道（#115）。live は、いま開いている接続が実際に通った道（guard.ts が覚えたもの）。
 * Tor をオンにしているのに、ふつうの道で開いている接続が残っていれば direct（注意の色で出す）
 */
export function relayVia(url: string, st: GateState, live?: Route): RelayVia {
  if (live === "direct") return "direct";
  if (live === "onion" || live === "tor") return live;
  const d = decide(url, "websocket", st);
  if (!d.allow) return "blocked";
  return d.route === "onion" ? "onion" : d.route === "tor" ? "tor" : "direct";
}

/** ホームの札の色：オフ・Tor で守っている・Tor を待っている・Tor をオンにしたのにふつうの道が残っている */
export type ChipTone = "off" | "tor" | "waiting" | "leak";

export function chipTone(st: GateState, leak: boolean, warning?: string | null): ChipTone {
  if (!st.enabled) return "off";
  if (leak || warning) return "leak";
  return st.phase === "connected" ? "tor" : "waiting";
}
