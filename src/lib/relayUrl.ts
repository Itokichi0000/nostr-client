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
    if (host === "::" || host === "::1") return true;
    const mapped = host.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (mapped) return isPrivateV4(mapped.slice(1).map(Number));
    // ::ffff:7f00:1 のような書き方の IPv4 も、家の中として扱う
    if (host.startsWith("::ffff:") || host.startsWith("::")) return true;
    const first = parseInt(host.split(":")[0] || "0", 16);
    // fc00::/7（家の中）・fe80::/10（同じ線の中）・ff00::/8（マルチキャスト）
    if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
    return false;
  }
  return false;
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

/**
 * 公開のリレーとしてつないでよいか。allowed は自分で設定したリレー（それは ws:// や家の中でもよい）
 */
export function isSafeRelayUrl(url: string, allowed: readonly string[] = []): boolean {
  if (typeof url !== "string" || url.length > 512) return false;
  const n = normalize(url);
  if (allowed.some((a) => normalize(a) === n)) return true;
  // new URL は使わない（iPhone・Android の URL は wss:// のホスト名を読めず、全部が「家の中」になっていた。urlParts.ts）
  const parsed = parseUrl(url);
  if (!parsed || parsed.protocol !== "wss:") return false;
  if (parsed.username || parsed.password) return false;
  return !isPrivateHost(parsed.hostname);
}
