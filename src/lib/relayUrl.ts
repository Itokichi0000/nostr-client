// つないでよいリレーの URL か。人のリレー一覧（kind 10002）・DM 用リレー（kind 10050）・リレーの手がかり（タグ）は
// だれでも書けるので、そこに家の中のネットワーク（ws://192.168.1.1 やこのパソコンの ws://localhost:8787 など）を
// 書かれると、アプリがその機械に勝手につないで中身を送ってしまう（つないだ先の機械を調べる・操作する足がかりになる）。
// 公開のリレーとしては wss:// で、家の中・このパソコンを指さないものだけを使う。
// 自分で設定画面に入れたリレー（allowed）だけは、ws:// や家の中のリレーでもつなぐ
import { parseUrl, stripTrailingSlashes } from "./urlParts";

/** 家の中・このパソコン・特別な用途のアドレスか（IPv4 / IPv6 / 名前） */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || /\.(localhost|local|lan|home|internal|intranet|corp|home\.arpa)$/.test(host)) return true;
  // 点のない名前（http://router/ など）は家の中の名前
  if (!host.includes(".") && !host.includes(":")) return true;

  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return isPrivateV4(v4.slice(1).map(Number));
  // 10 進数・16 進数だけの書き方（http://2130706433/ = 127.0.0.1）は使わない
  if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/.test(host)) return true;

  if (host.includes(":")) {
    // 書き方はいろいろある（[::1]・[0:0:0:0:0:0:0:1]・[0::1]・[::ffff:127.0.0.1]・[::ffff:7f00:1]）ので、8 つの組に直してから決める。
    // 読めない書き方は、家の中として扱う
    const groups = expandV6(host);
    return !groups || isPrivateV6(groups);
  }
  return false;
}

/** IPv6 のアドレスを 8 つの組（0〜0xffff）に直す。読めなければ null */
function expandV6(host: string): number[] | null {
  let s = host;
  // 終わりに IPv4 の書き方があれば（::ffff:127.0.0.1 など）、2 つの組に直す
  const v4 = s.match(/^([0-9a-f:]*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const b = v4.slice(2).map(Number);
    if (b.some((x) => x > 255)) return null;
    s = `${v4[1]}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x: string) => (x === "" ? [] : x.split(":"));
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  let groups: string[];
  if (halves.length === 2) {
    // 「::」は 1 つ以上の 0 の組
    if (head.length + tail.length > 7) return null;
    groups = [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

/** 家の中・このパソコン・特別な用途の IPv6 か。ふつうのインターネットのアドレス（2000::/3）のほかは、どれも家の中として扱う */
function isPrivateV6(g: number[]): boolean {
  const v4Of = (hi: number, lo: number) => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  // ::ffff:a.b.c.d（IPv4 の写し）・64:ff9b::a.b.c.d（NAT64）は、中の IPv4 で決める
  if (zero(0, 5) && g[5] === 0xffff) return isPrivateV4(v4Of(g[6], g[7]));
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return isPrivateV4(v4Of(g[6], g[7]));
  // 6to4（2002::/16）も中の IPv4 で決める
  if (g[0] === 0x2002) return isPrivateV4(v4Of(g[1], g[2]));
  // 説明用（2001:db8::/32）
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // ::・::1・::a.b.c.d（古い書き方）・64:ff9b:1::/48（家の中の NAT64）・fc00::/7・fe80::/10・ff00::/8 などは、2000::/3 の外
  return (g[0] & 0xe000) !== 0x2000;
}

function isPrivateV4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

const normalize = (url: string) => stripTrailingSlashes(url.trim()).toLowerCase();

/** .onion で終わる名前か（src/nostr/tor/torMath.ts の isOnionHost と同じ） */
const isOnion = (host: string) => {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === "onion" || h.endsWith(".onion");
};
/** 正しい v3 の .onion（base32 の 56 文字。サブドメインがついていてもよい） */
const ONION_V3 = /^(?:[a-z0-9-]{1,63}\.)*[a-z2-7]{56}\.onion$/;

export type RelayUrlOptions = {
  /**
   * Tor をオンにしているか。.onion のリレーは、Tor をオンにしているときだけつなぐ（ws:// でもよい。Tor が中身を暗号化する）。
   * オフのときは、自分で設定したリレーでもつながない（ふつうの名前の問い合わせ（DNS）に .onion の名前が漏れる）。
   * Tor につながるまで実際につながないのは、src/nostr/tor/guard.ts の役目
   */
  onion?: boolean;
};

/** .onion のリレーとしてつないでよいか（Tor をオンにしているとき。ws:// でも wss:// でも、正しい v3 の名前だけ） */
export function isOnionRelayUrl(url: string): boolean {
  const parsed = typeof url === "string" && url.length <= 512 ? parseUrl(url) : null;
  if (!parsed || (parsed.protocol !== "wss:" && parsed.protocol !== "ws:")) return false;
  if (parsed.username || parsed.password) return false;
  return ONION_V3.test(parsed.hostname.replace(/\.$/, ""));
}

/**
 * 公開のリレーとしてつないでよいか。allowed は自分で設定したリレー（それは ws:// や家の中でもよい）
 */
export function isSafeRelayUrl(url: string, allowed: readonly string[] = [], opts: RelayUrlOptions = {}): boolean {
  if (typeof url !== "string" || url.length > 512) return false;
  // new URL は使わない（iPhone・Android の URL は wss:// のホスト名を読めず、全部が「家の中」になっていた。urlParts.ts）
  const parsed = parseUrl(url);
  // .onion は、自分で設定したものでも Tor をオンにしているときだけ（先に決める）
  if (parsed && isOnion(parsed.hostname)) return opts.onion === true && isOnionRelayUrl(url);
  const n = normalize(url);
  if (allowed.some((a) => normalize(a) === n)) return true;
  if (!parsed || parsed.protocol !== "wss:") return false;
  if (parsed.username || parsed.password) return false;
  return !isPrivateHost(parsed.hostname);
}
