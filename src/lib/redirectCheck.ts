// 返事の URL（res.url）が、頼んだ URL と同じ場所か（safeFetch.ts の fetchNoRedirect が使う。画面・ネットにはふれない）。
// tests/unit/redirectCheck.test.ts が確かめる
//
// 比べるもの：プロトコル・ホスト名・ポート・パス・クエリ。末尾の「/」と %xx の書き方の違い、既定のポート（https の 443 など）の
// 書く・書かないは同じとみる。日本語などのドメインは punycode（xn--）にそろえてから比べる（前は日本語のドメインのときに
// ホスト名を比べず、クエリも見ていなかったので、同じパスの別のホストへの転送を通していた。2026-11-27）
import { parseUrl, stripTrailingSlashes } from "./urlParts";

const BASE = 36;
const TMIN = 1;
const TMAX = 26;
const SKEW = 38;
const DAMP = 700;

function adapt(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / DAMP) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  while (d > ((BASE - TMIN) * TMAX) >> 1) {
    d = Math.floor(d / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + SKEW));
}

const digit = (d: number) => String.fromCharCode(d + 22 + (d < 26 ? 75 : 0));

/** 1 つのラベルを punycode にする（RFC 3492） */
function punycodeLabel(label: string): string {
  const cps = Array.from(label).map((c) => c.codePointAt(0) ?? 0);
  let n = 128;
  let delta = 0;
  let bias = 72;
  let out = cps
    .filter((c) => c < 0x80)
    .map((c) => String.fromCharCode(c))
    .join("");
  const basic = out.length;
  let handled = basic;
  if (basic > 0) out += "-";
  while (handled < cps.length) {
    let m = Number.MAX_SAFE_INTEGER;
    for (const c of cps) if (c >= n && c < m) m = c;
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of cps) {
      if (c < n) delta++;
      if (c !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
        if (q < t) break;
        out += digit(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      out += digit(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return out;
}

/**
 * ホスト名を ASCII（punycode）にそろえる。全角の英数字・「。」などは NFKC で普通の文字に戻してから。
 * 長すぎる・おかしなものは null
 */
export function asciiHost(host: string): string | null {
  if (host.length > 1024) return null;
  let h = host;
  try {
    h = h.normalize("NFKC");
  } catch {
    // normalize がない環境では、そのまま
  }
  h = h.toLowerCase().replace(/[\u3002\uff0e\uff61]/g, ".");
  const labels = h.split(".").map((l) => (/[^\x00-\x7f]/.test(l) ? "xn--" + punycodeLabel(l) : l));
  if (labels.some((l) => l.length > 63)) return null;
  return labels.join(".");
}

const DEFAULT_PORT: Record<string, string> = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443" };

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 同じ場所を指しているか（プロトコル・ホスト名・ポート・パス・クエリ） */
export function sameTarget(a: string, b: string): boolean {
  const x = parseUrl(a);
  const y = parseUrl(b);
  if (!x || !y || x.protocol !== y.protocol) return false;
  const hx = asciiHost(x.hostname);
  const hy = asciiHost(y.hostname);
  if (!hx || hx !== hy) return false;
  const port = (p: string, proto: string) => (p && p !== DEFAULT_PORT[proto] ? p : "");
  if (port(x.port, x.protocol) !== port(y.port, y.protocol)) return false;
  const path = (p: string) => stripTrailingSlashes(safeDecode(p));
  return path(x.pathname) === path(y.pathname) && safeDecode(x.search) === safeDecode(y.search);
}
