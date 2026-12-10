// Mac アプリの Tor（第 1 段）。同梱の tor（Tor Project の tor expert bundle。desktop/fetch-tor.mjs が取ってきて確かめる）を動かし、
// 画面の通信（WebSocket・fetch・画像・nsite の枠）をまるごと Electron のプロキシで Tor に通す。
//
// 守っていること（閉じたほうに倒す）：
// - Tor をオンにしたら、つながるまでは「行き止まりのプロキシ」（このアプリの中の、つないだらすぐ切るだけの場所）に向けておく。
//   Tor が止まった・つながらないときもそこへ戻す。オンのあいだ、ふつうの道へ戻ることはない
// - プロキシは socks5（Chromium は相手の名前を自分で引かず、Tor に渡す＝名前の問い合わせ（DNS）も Tor を通る）。
//   <-loopback> で、このパソコン（localhost）宛ても Tor に回す（Tor は家の中・このパソコン宛てを断る）
// - Tor をオンにしたまま開いたときは、Chromium の名前の問い合わせそのものも止める（host-resolver-rules）。DNS の先読みなどの漏れ止め
// - WebRTC は、プロキシを通らない UDP を使わせない
// - アプリ本体から外へ送るもの（Blossom・LNURL）は、netguard.js の socks で同じ Tor に通す（名前はこのパソコンで引かない）
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

/** Tor がつながるのを待つ時間（はじめての起動は、Tor のネットワークの情報を取るのに時間がかかる） */
const BOOTSTRAP_TIMEOUT_MS = 180_000;
/** Chromium の名前の問い合わせを止める決まり（Tor をオンにしたまま開いたとき。このパソコンの番地だけは引かなくても使える） */
const DNS_LOCK_RULES = "MAP * ~NOTFOUND , EXCLUDE 127.0.0.1";

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/**
 * @param {{ app: import("electron").App, session: typeof import("electron").session, baseDir: string, testEnv: (n: string) => string | undefined, onStatus: (s: object) => void, eachWebContents: (fn: (wc: import("electron").WebContents) => void) => void }} deps
 */
function createTorManager(deps) {
  const { app, session, baseDir, testEnv, onStatus, eachWebContents } = deps;
  const userData = () => app.getPath("userData");
  const FLAG = () => path.join(userData(), "tor.json");

  const state = {
    enabled: false,
    phase: "off",
    progress: 0,
    reason: null,
    dnsLocked: false,
    needsRestart: false,
    warning: null,
  };
  let child = null;
  let socksPort = null;
  let blackhole = null;
  let blackholePort = null;
  let bootTimer = null;
  /** start を何度押されても、同じ起動を待つ */
  let starting = null;
  /** stop・新しい start のたびに増やす（前の起動の知らせを、いまの状態に混ぜない） */
  let generation = 0;

  const snapshot = () => ({
    enabled: state.enabled,
    phase: state.phase,
    progress: state.progress,
    reason: state.reason,
    // 画面の通信は、Tor につながっていればまるごと Tor を通る
    routes: { websocket: state.phase === "connected", fetch: state.phase === "connected" },
    dnsLocked: state.dnsLocked,
    needsRestart: state.needsRestart,
    warning: state.warning,
  });

  const emit = () => {
    try {
      onStatus(snapshot());
    } catch {
      // 画面がなくても続ける
    }
  };

  const set = (patch) => {
    Object.assign(state, patch);
    emit();
  };

  function readFlag() {
    try {
      return JSON.parse(fs.readFileSync(FLAG(), "utf8"))?.enabled === true;
    } catch {
      return false;
    }
  }

  function writeFlag(enabled) {
    fs.mkdirSync(userData(), { recursive: true, mode: 0o700 });
    fs.writeFileSync(FLAG(), JSON.stringify({ enabled }), { mode: 0o600 });
  }

  /** app の ready より前に呼ぶ（Chromium の名前の問い合わせを止めるのは、起動のときにしか決められない） */
  function prepare() {
    state.enabled = readFlag();
    if (state.enabled) {
      state.phase = "starting";
      state.dnsLocked = true;
      app.commandLine.appendSwitch("host-resolver-rules", DNS_LOCK_RULES);
    }
  }

  /** 行き止まりのプロキシ：つないだらすぐ切るだけ（ほかのアプリが同じ番号で待っていても、そこへ流れないよう、自分で持つ） */
  async function ensureBlackhole() {
    if (blackhole) return blackholePort;
    blackhole = net.createServer((sock) => sock.destroy());
    blackhole.unref();
    await new Promise((resolve, reject) => {
      blackhole.once("error", reject);
      blackhole.listen(0, "127.0.0.1", resolve);
    });
    blackholePort = blackhole.address().port;
    return blackholePort;
  }

  const ses = () => session.defaultSession;

  /** プロキシを決めて、それまでの接続を全部閉じる。決めたとおりになったかを確かめる */
  async function applyProxy(kind) {
    if (kind === "direct") {
      await ses().setProxy({ mode: "direct" });
    } else {
      const port = kind === "tor" ? socksPort : await ensureBlackhole();
      await ses().setProxy({ proxyRules: `socks5://127.0.0.1:${port}`, proxyBypassRules: "<-loopback>" });
    }
    await ses().closeAllConnections?.();
    // 決めたとおりになったか（Chromium は「SOCKS5 127.0.0.1:番号」と答える）
    if (kind !== "direct") {
      const want = `SOCKS5 127.0.0.1:${kind === "tor" ? socksPort : blackholePort}`;
      const got = await ses().resolveProxy("https://example.com/").catch(() => "");
      if (!String(got).includes(want)) throw new Error("proxy-not-applied");
    }
    eachWebContents((wc) => applyWebRtc(wc));
  }

  function applyWebRtc(wc) {
    try {
      wc.setWebRTCIPHandlingPolicy(state.enabled ? "disable_non_proxied_udp" : "default");
    } catch {
      // 古い画面・閉じた画面
    }
  }

  function torBinary() {
    const override = testEnv("NOROSHI_TOR_BIN");
    if (override) return override;
    const root = app.isPackaged ? process.resourcesPath : baseDir;
    return path.join(root, "tor", `${process.platform}-${process.arch}`, "tor");
  }

  /** tor に渡す環境変数（最小限。自動の確認のときだけ、tor のまねの設定 FAKE_TOR_* も渡す。作ったアプリでは渡さない） */
  function torEnv() {
    const env = { HOME: process.env.HOME ?? userData(), PATH: process.env.PATH ?? "" };
    if (!app.isPackaged) for (const [k, v] of Object.entries(process.env)) if (k.startsWith("FAKE_TOR_") && typeof v === "string") env[k] = v;
    return env;
  }

  function writeTorrc(port) {
    const dir = path.join(userData(), "tor");
    const data = path.join(dir, "data");
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
    fs.chmodSync(data, 0o700);
    const bin = torBinary();
    // geoip は tor と同じ場所（fetch-tor.mjs が置く）
    const geo = path.dirname(bin);
    const lines = [
      `SocksPort 127.0.0.1:${port}`,
      // このパソコンからだけ受け付ける
      "SocksPolicy accept 127.0.0.1",
      "SocksPolicy reject *",
      `DataDirectory ${data}`,
      "ClientOnly 1",
      "AvoidDiskWrites 1",
      "Log notice stdout",
      // このアプリが終わったら、tor も止まる（残らない）
      `__OwningControllerProcess ${process.pid}`,
    ];
    if (fs.existsSync(path.join(geo, "geoip"))) lines.push(`GeoIPFile ${path.join(geo, "geoip")}`, `GeoIPv6File ${path.join(geo, "geoip6")}`);
    const file = path.join(dir, "torrc");
    fs.writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
    return file;
  }

  function killChild() {
    clearTimeout(bootTimer);
    bootTimer = null;
    const c = child;
    child = null;
    if (c && c.exitCode === null) {
      try {
        c.kill("SIGTERM");
      } catch {
        // もう止まっている
      }
      setTimeout(() => {
        if (c.exitCode === null) c.kill("SIGKILL");
      }, 3000).unref();
    }
  }

  /** つながらなかった・止まった：行き止まりのプロキシに戻して、わけを出す（オンのまま） */
  async function fail(reason, gen) {
    if (gen !== generation) return;
    killChild();
    socksPort = null;
    try {
      await applyProxy("blackhole");
    } catch {
      // 行き止まりにできなくても、画面の関所が止める
    }
    if (gen !== generation) return;
    set({ phase: "failed", reason, progress: 0 });
  }

  async function launch(gen) {
    const bin = torBinary();
    if (!fs.existsSync(bin)) return fail("binary-missing", gen);
    socksPort = await freePort();
    const torrc = writeTorrc(socksPort);
    let proc;
    try {
      proc = spawn(bin, ["-f", torrc], { cwd: path.dirname(bin), stdio: ["ignore", "pipe", "pipe"], env: torEnv() });
    } catch {
      return fail("spawn-failed", gen);
    }
    child = proc;
    let buf = "";
    const onLine = (line) => {
      if (gen !== generation) return;
      const m = /Bootstrapped (\d{1,3})%/.exec(line);
      if (m) {
        const pct = Math.min(100, Number(m[1]));
        if (pct >= 100) void connected(gen);
        else set({ progress: pct });
      }
    };
    proc.stdout.on("data", (d) => {
      buf += String(d);
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        onLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
      if (buf.length > 8192) buf = buf.slice(-4096);
    });
    proc.stderr.on("data", () => {});
    proc.on("error", () => void fail("spawn-failed", gen));
    proc.on("exit", () => {
      if (child === proc) void fail(state.phase === "connected" ? "exited" : "bootstrap-error", gen);
    });
    bootTimer = setTimeout(() => void fail("timeout", gen), Number(testEnv("NOROSHI_TOR_TIMEOUT_MS")) || BOOTSTRAP_TIMEOUT_MS);
  }

  async function connected(gen) {
    if (gen !== generation || state.phase === "connected") return;
    clearTimeout(bootTimer);
    bootTimer = null;
    try {
      await applyProxy("tor");
    } catch (e) {
      return fail(String(e?.message) === "proxy-not-applied" ? "proxy-not-applied" : "bootstrap-error", gen);
    }
    if (gen !== generation) return;
    set({ phase: "connected", progress: 100, reason: null, warning: null });
  }

  async function start() {
    if (state.enabled && (state.phase === "connected" || starting)) return starting ?? snapshot();
    const gen = ++generation;
    starting = (async () => {
      writeFlag(true);
      killChild();
      set({ enabled: true, phase: "starting", progress: 0, reason: null, needsRestart: false, warning: null });
      // まず行き止まりにして、それまでのふつうの接続を全部閉じる（Tor につながるまで外へ出さない）
      try {
        await applyProxy("blackhole");
      } catch {
        set({ warning: "proxy-not-applied" });
      }
      await launch(gen);
      return snapshot();
    })().finally(() => {
      starting = null;
    });
    return starting;
  }

  async function stop() {
    ++generation;
    starting = null;
    writeFlag(false);
    killChild();
    socksPort = null;
    state.enabled = false;
    // 開いたときから名前の問い合わせを止めている（dnsLocked）ときは、開き直すまでふつうの接続に戻せない（行き止まりのまま）
    if (state.dnsLocked) {
      await applyProxy("blackhole").catch(() => {});
      set({ phase: "off", progress: 0, reason: null, needsRestart: true, warning: null });
    } else {
      await applyProxy("direct").catch(() => {});
      set({ phase: "off", progress: 0, reason: null, needsRestart: false, warning: null });
    }
    return snapshot();
  }

  /** app の ready のあと、画面を開く前に呼ぶ（オンのまま開いたら、まず行き止まりにしてから tor を起動する） */
  async function boot() {
    if (!state.enabled) return;
    const gen = ++generation;
    try {
      await applyProxy("blackhole");
    } catch {
      state.warning = "proxy-not-applied";
    }
    void launch(gen);
  }

  /**
   * アプリ本体から外へ送るときの道：direct（ふつう）・tor（この番号の socks で）・blocked（Tor をオンにしたのにつながっていない）
   */
  function netMode() {
    if (!state.enabled) return state.needsRestart ? { kind: "blocked" } : { kind: "direct" };
    if (state.phase === "connected" && socksPort) return { kind: "tor", socks: { host: "127.0.0.1", port: socksPort } };
    return { kind: "blocked" };
  }

  function shutdown() {
    ++generation;
    killChild();
    blackhole?.close();
  }

  return { prepare, boot, start, stop, status: snapshot, netMode, shutdown, applyWebRtc };
}

module.exports = { createTorManager, DNS_LOCK_RULES };
