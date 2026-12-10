// Mac 版：アプリ本体から外へ送るとき（Blossom へのアップロード・LNURL の問い合わせ）に、行き先が家の中・このパソコンでないかを確かめる。
// 名前だけで見ると、公開の名前が家の中の番地（192.168.… など）を指すときに見逃すので、名前を引いて出てきた番地を全部見る。
//
// 確かめた番地にそのままつなぐ（pinnedRequest）。前は確かめたあと Electron の net.fetch に URL を渡していて、Chromium が
// 名前をもう一度引くので、そのあいだに名前の行き先を家の中の番地に変えられると（DNS リバインディング）確かめた先と違う所に
// つながった。いまは Node の https で、名前引き（lookup）を確かめた番地に固定してつなぐ（証明書の名前・SNI は元の名前のまま）
const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const netmod = require("node:net");
const tls = require("node:tls");

/** 家の中・このパソコンを指す名前（引くまでもなく断る） */
const PRIVATE_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

function v4Private(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return (
    a === 0 || // この網
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT（Tailscale など）
    (a === 169 && b === 254) || // リンクローカル（クラウドのメタデータ）
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) || // IETF の予約（192.0.0.0/24）
    (a === 198 && (b === 18 || b === 19)) || // 機器の試験用
    a >= 224 // マルチキャスト・予約
  );
}

/** IPv6 の番地を 16 ビットずつ 8 つに（読めなければ null）。末尾の IPv4 の書き方（::ffff:1.2.3.4）も読む */
function v6Words(ip) {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  let tail = [];
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const p = dotted[2].split(".").map(Number);
    if (p.some((n) => n > 255)) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = dotted[1].endsWith("::") ? dotted[1] : dotted[1].slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x) => (x === "" ? [] : x.split(":").map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)));
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - rest.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const words = [...head, ...new Array(halves.length === 2 ? fill : 0).fill(0), ...rest, ...tail];
  return words.length === 8 && words.every((w) => Number.isInteger(w) && w >= 0 && w <= 0xffff) ? words : null;
}

const v4Of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

function v6Private(ip) {
  const w = v6Words(ip);
  if (!w) return true;
  const zero = (from, to) => w.slice(from, to).every((x) => x === 0);
  // IPv4 を包んだ番地（::ffff:a.b.c.d）・IPv4 互換（::a.b.c.d）・::・::1 は中の IPv4 で見る（互換と ::・::1 は家の中とみなす）
  if (zero(0, 5) && w[5] === 0xffff) return v4Private(v4Of(w[6], w[7]));
  if (zero(0, 6)) return true;
  // NAT64（64:ff9b::/96）は中の IPv4 で見る。家の中用の NAT64（64:ff9b:1::/48）は断る
  if (w[0] === 0x64 && w[1] === 0xff9b) return zero(2, 6) ? v4Private(v4Of(w[6], w[7])) : true;
  // 6to4（2002::/16）は中の IPv4 で見る
  if (w[0] === 0x2002) return v4Private(v4Of(w[1], w[2]));
  // Teredo（2001:0::/32。中の IPv4 は隠してある）・捨てる番地（100::/64）は断る
  if (w[0] === 0x2001 && w[1] === 0) return true;
  if (w[0] === 0x100 && zero(1, 4)) return true;
  const first = w[0];
  return (
    (first & 0xfe00) === 0xfc00 || // ユニークローカル fc00::/7
    (first & 0xffc0) === 0xfe80 || // リンクローカル fe80::/10
    (first & 0xffc0) === 0xfec0 || // 古いサイトローカル
    (first & 0xff00) === 0xff00 || // マルチキャスト
    first === 0 // ::/8 のほかの特別な番地
  );
}

/** 家の中・このパソコン・特別な番地か（読めない番地も「家の中」とみなして断る） */
function isPrivateAddress(ip) {
  if (typeof ip !== "string") return true;
  const kind = netmod.isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true;
  return v6Private(ip);
}

/**
 * 名前（または番地）を引いて、出てきた番地が全部公開のものなら、つなぐ番地（最初のもの）を返す。そうでなければ null。
 * 引けない名前も null
 */
async function resolvePublic(hostname, lookup = dns.promises.lookup) {
  if (typeof hostname !== "string" || !hostname) return null;
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (PRIVATE_NAME.test(host)) return null;
  const kind = netmod.isIP(host);
  if (kind) return isPrivateAddress(host) ? null : { address: host, family: kind };
  let found;
  try {
    found = await lookup(host, { all: true, verbatim: true });
  } catch {
    return null;
  }
  if (!Array.isArray(found) || found.length === 0 || !found.every((a) => !isPrivateAddress(a?.address))) return null;
  const first = found[0];
  return { address: first.address, family: first.family === 6 || netmod.isIP(first.address) === 6 ? 6 : 4 };
}

/** 名前（または番地）が、家の中・このパソコンを指さない公開の場所か。引けない名前は断る */
async function isPublicHost(hostname, lookup = dns.promises.lookup) {
  return (await resolvePublic(hostname, lookup)) !== null;
}

/** net.connect に渡す名前引き：いつも確かめた番地を返す（つなぐときに名前を引き直さない） */
function pinnedLookup(address, family) {
  return (_hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" && options !== null ? options : {};
    if (opts.all) cb(null, [{ address, family }]);
    else cb(null, address, family);
  };
}

/**
 * SOCKS5 のプロキシ（Tor）を通して、host:port につないだ生の接続を返す。名前はこのパソコンで引かず、そのまま Tor に渡す
 * （名前の問い合わせ（DNS）も Tor を通る）。認証なし（Tor の SocksPort）。
 * @param {{ host: string, port: number }} proxy
 * @param {string} host
 * @param {number} port
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<import("node:net").Socket>}
 */
function socksConnect(proxy, host, port, opts = {}) {
  const { timeoutMs = 30_000, signal } = opts;
  const name = Buffer.from(String(host), "utf8");
  if (name.length === 0 || name.length > 255) return Promise.reject(new Error("名前が長すぎます"));
  return new Promise((resolve, reject) => {
    const sock = netmod.connect({ host: proxy.host, port: proxy.port });
    let stage = 0;
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      sock.removeAllListeners("data");
      if (err) {
        sock.destroy();
        reject(err);
      } else {
        sock.setTimeout(0);
        resolve(sock);
      }
    };
    const timer = setTimeout(() => finish(new Error("timeout")), timeoutMs);
    const onAbort = () => finish(new Error("aborted"));
    signal?.addEventListener?.("abort", onAbort);
    sock.on("error", (e) => finish(e));
    sock.on("close", () => finish(new Error("socks closed")));
    sock.on("connect", () => sock.write(Buffer.from([5, 1, 0])));
    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[0] !== 5 || buf[1] !== 0) return finish(new Error("socks auth refused"));
        buf = buf.subarray(2);
        stage = 1;
        // CONNECT・名前で（ATYP 3）
        const req = Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([(port >> 8) & 255, port & 255])]);
        sock.write(req);
      }
      if (stage === 1) {
        if (buf.length < 5) return;
        if (buf[0] !== 5) return finish(new Error("socks bad reply"));
        if (buf[1] !== 0) return finish(new Error(`socks refused (${buf[1]})`));
        const atyp = buf[3];
        const len = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? 1 + buf[4] : -1;
        if (len < 0) return finish(new Error("socks bad reply"));
        if (buf.length < 4 + len + 2) return;
        const rest = buf.subarray(4 + len + 2);
        stage = 2;
        finish(null);
        if (rest.length > 0) sock.unshift(rest);
      }
    });
  });
}

/** Tor を通すときの行き先の確かめ：名前を引かずに、名前・番地の形だけで家の中・このパソコンを断る（Tor も家の中宛てを断る） */
function socksHostAllowed(host) {
  if (typeof host !== "string" || !host) return false;
  const h = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (PRIVATE_NAME.test(h)) return false;
  if (netmod.isIP(h)) return !isPrivateAddress(h);
  // 点のない名前は家の中の名前
  return h.includes(".");
}

/**
 * 確かめた番地に固定して送る（https の公開の場所だけ）。転送（3xx）は受けない（エラーにする）。
 * 返事の本文は maxBytes まで読む（truncate なら先頭だけを返し、でなければ超えたらエラー）。
 * allowLocalHttp は自動の確認のときだけ（同じパソコンの http の Blossom）
 * @param {string} raw
 * @param {{ method?: string, headers?: Record<string, string | number>, body?: Buffer | Uint8Array, timeoutMs?: number, maxBytes?: number, truncate?: boolean, signal?: AbortSignal, lookup?: Function, allowLocalHttp?: boolean }} [opts]
 * @returns {Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: Buffer }>}
 */
async function pinnedRequest(raw, opts = {}) {
  const { method = "GET", headers = {}, body, timeoutMs = 10_000, maxBytes = 65536, truncate = false, signal, lookup, allowLocalHttp = false, socks, tlsOptions } = opts;
  const url = new URL(raw);
  if (url.username || url.password) throw new Error("URL に名前・パスワードは入れられません");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // Tor を通すとき（socks）：このパソコンで名前を引かない（引くと、名前の問い合わせが Tor の外に漏れる）。https だけ
  let socksSocket = null;
  if (socks) {
    if (url.protocol !== "https:") throw new Error("https の公開のサーバーだけにつなぎます");
    if (!socksHostAllowed(host)) throw new Error("行き先が家の中・このパソコンを指しています");
    const raw = await socksConnect(socks, host, Number(url.port) || 443, { timeoutMs, signal });
    socksSocket = await new Promise((resolve, reject) => {
      const t = tls.connect({ socket: raw, servername: netmod.isIP(host) ? undefined : host, ALPNProtocols: ["http/1.1"], ...(tlsOptions ?? {}) });
      t.once("secureConnect", () => resolve(t));
      t.once("error", (e) => {
        raw.destroy();
        reject(e);
      });
    });
  }
  const local = !socks && allowLocalHttp && url.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(host);
  if (!local && url.protocol !== "https:") throw new Error("https の公開のサーバーだけにつなぎます");
  const target = local || socks ? null : await resolvePublic(host, lookup);
  if (!local && !socks && !target) throw new Error("行き先が家の中・このパソコンを指しているか、名前が引けません");
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      fn(v);
    };
    const req = mod.request({
      protocol: url.protocol,
      hostname: host,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method,
      headers,
      // 確かめた番地につなぐ。証明書は元の名前で確かめる（SNI も元の名前）
      ...(target ? { lookup: pinnedLookup(target.address, target.family), servername: netmod.isIP(host) ? undefined : host } : {}),
      // Tor を通すときは、Tor を通してつないだ TLS の接続をそのまま使う
      ...(socksSocket ? { createConnection: () => socksSocket } : {}),
      agent: false,
    });
    const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs);
    const onAbort = () => req.destroy(new Error("aborted"));
    signal?.addEventListener?.("abort", onAbort);
    req.on("error", (e) => finish(reject, e));
    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        req.destroy();
        return finish(reject, new Error("redirect"));
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        chunks.push(chunk);
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy();
          if (truncate) finish(resolve, { status, headers: res.headers, body: Buffer.concat(chunks).subarray(0, maxBytes) });
          else finish(reject, new Error("too large"));
        }
      });
      res.on("end", () => finish(resolve, { status, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", (e) => finish(reject, e));
    });
    req.end(body ? Buffer.from(body) : undefined);
  });
}

module.exports = { isPrivateAddress, isPublicHost, resolvePublic, pinnedLookup, pinnedRequest, socksConnect, socksHostAllowed };
