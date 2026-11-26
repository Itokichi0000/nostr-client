// Mac 版：アプリ本体から外へ送るとき（Blossom へのアップロード）に、行き先が家の中・このパソコンでないかを確かめる。
// 名前だけで見ると、公開の名前が家の中の番地（192.168.… など）を指すときに見逃すので、名前を引いて出てきた番地を全部見る
const dns = require("node:dns");
const netmod = require("node:net");

/** 家の中・このパソコンを指す名前（引くまでもなく断る） */
const PRIVATE_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa)$/i;

function v4Private(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p;
  return (
    a === 0 || // この網
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT（Tailscale など）
    (a === 169 && b === 254) || // リンクローカル（クラウドのメタデータ）
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 198 && (b === 18 || b === 19)) || // 機器の試験用
    a >= 224 // マルチキャスト・予約
  );
}

/** 家の中・このパソコン・特別な番地か（読めない番地も「家の中」とみなして断る） */
function isPrivateAddress(ip) {
  if (typeof ip !== "string") return true;
  const kind = netmod.isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true;
  const low = ip.toLowerCase();
  // IPv4 を包んだ番地（::ffff:192.168.0.1 など）は中の IPv4 で見る
  const mapped = low.match(/^(?:0*:)*(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/) ?? low.match(/^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  const hexMapped = low.match(/^(?:0*:)*ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return v4Private(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (low === "::" || low === "::1") return true;
  const first = parseInt(low.split(":")[0] || "0", 16);
  return (
    (first & 0xfe00) === 0xfc00 || // ユニークローカル fc00::/7
    (first & 0xffc0) === 0xfe80 || // リンクローカル fe80::/10
    (first & 0xffc0) === 0xfec0 || // 古いサイトローカル
    (first & 0xff00) === 0xff00 || // マルチキャスト
    first === 0 // ::/8 のほかの特別な番地
  );
}

/** 名前（または番地）が、家の中・このパソコンを指さない公開の場所か。引けない名前は断る */
async function isPublicHost(hostname, lookup = dns.promises.lookup) {
  if (typeof hostname !== "string" || !hostname) return false;
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (PRIVATE_NAME.test(host)) return false;
  if (netmod.isIP(host)) return !isPrivateAddress(host);
  let found;
  try {
    found = await lookup(host, { all: true, verbatim: true });
  } catch {
    return false;
  }
  return Array.isArray(found) && found.length > 0 && found.every((a) => !isPrivateAddress(a?.address));
}

module.exports = { isPrivateAddress, isPublicHost };
